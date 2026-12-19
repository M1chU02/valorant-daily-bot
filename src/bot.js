import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
} from "discord.js";
import { randomUUID } from "node:crypto";
import { config, validateConfig } from "./config.js";
import { openDb } from "./db.js";
import { createProvider, ProviderError } from "./provider.js";
import { localDate, previousDate, normalizeRiotId } from "./stats.js";
import {
  REPORT_COMMANDS,
  PERIOD_COMMANDS,
  renderPlayerReport,
  periodOptions,
} from "./report-service.js";
import { collectLeaderboard, sortLeaderboard } from "./analysis.js";
import { leaderboardEmbed } from "./report-embeds.js";
import { statEmbed, statusEmbed, safeText } from "./embeds.js";

validateConfig();
const db = openDb(config.dbPath);
const provider = createProvider(config);
const client = new Client({
  intents: [GatewayIntentBits.Guilds],
  allowedMentions: { parse: [] },
});
const pending = new Map();
const lastRequest = new Map();
const busy = new Set();
const hidden = MessageFlags.Ephemeral;
let leaderboardBusy = false;

function reportOptions(periodLabel) {
  return { periodLabel, avatarUrl: client.user?.displayAvatarURL() };
}

function notice(title, description, tone = "brand") {
  return {
    embeds: [
      statusEmbed({
        title,
        description,
        tone,
        avatarUrl: client.user?.displayAvatarURL(),
      }),
    ],
  };
}

function publicError(error) {
  if (error instanceof ProviderError) return error.message;
  console.error("Operation failed:", error.name);
  return "Something went wrong. Please try again later.";
}

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.inGuild() || interaction.guildId !== config.guildId) return;
  const user = interaction.user.id;
  try {
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === "register") {
        let riot;
        try {
          riot = normalizeRiotId(
            interaction.options.getString("nickname", true),
            interaction.options.getString("tag", true),
          );
        } catch (e) {
          await interaction.reply({
            ...notice("Invalid Riot ID", e.message, "warning"),
            flags: hidden,
          });
          return;
        }
        // Obtain consent before fetching any player data.
        for (const [id, request] of pending)
          if (request.user === user) pending.delete(id);
        const id = randomUUID();
        pending.set(id, { user, riot, expires: Date.now() + 300000 });
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("consent:" + id)
            .setLabel("Link account")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId("consent-board:" + id)
            .setLabel("Link + join leaderboard")
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId("cancel:" + id)
            .setLabel("Cancel")
            .setStyle(ButtonStyle.Secondary),
        );
        await interaction.reply({
          flags: hidden,
          components: [row],
          ...notice(
            "Link your Riot account",
            "**" +
              safeText(riot.name) +
              "#" +
              safeText(riot.tag) +
              "**\n\nConfirm that this is your own account and that you consent to retrieving and publishing your match results, performance, account summary and current rank/RR on this Discord server. " +
              "\n\nLeaderboard participation is optional. Choose Link + join leaderboard to let other members request comparisons with your results. Choose Link account to stay out of rankings. You can change this by registering again, or withdraw using /unregister. " +
              (config.source === "demo"
                ? "Demo mode: no data is retrieved from Riot."
                : "Private testing: data comes from the unofficial HenrikDev API; entering a nickname does not verify your Riot identity."),
            "brand",
          ),
        });
        return;
      }
      if (interaction.commandName === "unregister") {
        if (busy.has(user)) {
          await interaction.reply({
            ...notice(
              "Please wait",
              "Wait for the current operation to finish and try again.",
              "warning",
            ),
            flags: hidden,
          });
          return;
        }
        for (const [id, request] of pending)
          if (request.user === user) pending.delete(id);
        const old = db.get(user, config.source);
        const removed = db.remove(user);
        if (old) provider.forget(old);
        await interaction.reply({
          flags: hidden,
          ...notice(
            removed ? "Account unlinked" : "No linked account",
            removed
              ? "The bot will no longer retrieve your stats. Previous messages remain in the channel."
              : "Use /register to link your Riot ID.",
            removed ? "neutral" : "warning",
          ),
        });
        return;
      }
      if (REPORT_COMMANDS.includes(interaction.commandName)) {
        const command = interaction.commandName;
        const profile = db.get(user, config.source);
        if (!profile) {
          await interaction.reply({
            ...notice(
              "No linked account",
              "Use /register to link your own Riot ID first.",
              "warning",
            ),
            flags: hidden,
          });
          return;
        }
        if (command !== "stats" && profile.consent_version < 2) {
          await interaction.reply({
            ...notice(
              "Updated consent required",
              "Use /register once to enable detailed reporting. Your linked account is preserved.",
              "warning",
            ),
            flags: hidden,
          });
          return;
        }
        const cooldownKey = user + ":" + command;
        if (
          busy.has(user) ||
          (lastRequest.get(cooldownKey) || 0) > Date.now() - 15000 ||
          (command === "leaderboard" && leaderboardBusy)
        ) {
          await interaction.reply({
            ...notice(
              "Please wait",
              "Wait for the current operation to finish or try this command again in 15 seconds.",
              "warning",
            ),
            flags: hidden,
          });
          return;
        }
        busy.add(user);
        lastRequest.set(cooldownKey, Date.now());
        if (command === "leaderboard") leaderboardBusy = true;
        try {
          await interaction.deferReply();
          const now = Date.now();
          if (command === "leaderboard") {
            const type = interaction.options.getString("type") || "rank";
            const selected = periodOptions(
              "7d",
              now,
              config,
              reportOptions("Last 7 days"),
            );
            const currentConsent = (p) => {
              const current = db.get(p.discord_id, config.source);
              return Boolean(
                current &&
                current.puuid === p.puuid &&
                current.consent_version >= 2 &&
                current.leaderboard_opt_in === 1,
              );
            };
            const isEligible = async (p) => {
              if (!currentConsent(p)) return false;
              try {
                await interaction.guild.members.fetch({
                  user: p.discord_id,
                  force: true,
                });
              } catch (error) {
                if (error.code === 10007) return false;
                throw error;
              }
              return currentConsent(p);
            };
            const result = await collectLeaderboard({
              profiles: db.list(config.source),
              provider,
              type,
              startDate: selected.startDate,
              endDate: selected.endDate,
              isEligible,
            });
            // Final synchronous check prevents publication after a withdrawal during collection.
            result.entries = sortLeaderboard(
              result.entries.filter(currentConsent),
              type,
            );
            await interaction.editReply({
              embeds: [leaderboardEmbed(result, type, config, selected)],
            });
          } else {
            const period = PERIOD_COMMANDS.includes(command)
              ? interaction.options.getString("period")
              : undefined;
            const limit =
              command === "matches"
                ? interaction.options.getInteger("limit")
                : undefined;
            const embeds = await renderPlayerReport({
              command,
              profile,
              provider,
              config,
              period,
              limit,
              now,
              options: reportOptions(),
            });
            await interaction.editReply({ embeds });
          }
        } finally {
          busy.delete(user);
          if (command === "leaderboard") leaderboardBusy = false;
        }
        return;
      }
    }
    if (
      interaction.isButton() &&
      /^(consent|consent-board|cancel):/.test(interaction.customId)
    ) {
      const [action, id] = interaction.customId.split(":");
      const request = pending.get(id);
      if (!request || request.expires < Date.now() || request.user !== user) {
        await interaction.reply({
          flags: hidden,
          ...notice(
            "Confirmation expired",
            "Use /register to try again.",
            "warning",
          ),
        });
        return;
      }
      if (busy.has(user)) {
        await interaction.reply({
          flags: hidden,
          ...notice(
            "Please wait",
            "Wait for the current operation to finish.",
            "warning",
          ),
        });
        return;
      }
      pending.delete(id);
      if (action === "cancel") {
        await interaction.update({
          content: null,
          ...notice(
            "Registration cancelled",
            "No data was retrieved.",
            "neutral",
          ),
          components: [],
        });
        return;
      }
      busy.add(user);
      try {
        await interaction.update({
          content: null,
          ...notice(
            "Checking your account",
            "Retrieving your Riot profile…",
            "neutral",
          ),
          components: [],
        });
        const profile = await provider.account(request.riot);
        const owner = db.owner(profile.puuid);
        if (owner && owner.discord_id !== user) {
          await interaction.editReply({
            ...notice(
              "Account already linked",
              "This Riot ID is already linked to another Discord account.",
              "warning",
            ),
          });
          return;
        }
        const previous = db.get(user, config.source);
        if (previous) provider.forget(previous);
        db.register(user, profile, config.source, {
          leaderboard: action === "consent-board",
        });
        await interaction.editReply({
          ...notice(
            "Account linked",
            "**" +
              safeText(profile.name) +
              "#" +
              safeText(profile.tag) +
              "**\n\nYour profile is ready. Use /stats to view your results.\nLeaderboard participation: " +
              (action === "consent-board" ? "Enabled" : "Disabled") +
              "." +
              (config.source === "demo" ? "\n\n**DEMO** • Sample data" : ""),
            "success",
          ),
        });
      } finally {
        busy.delete(user);
      }
    }
  } catch (error) {
    const response = notice(
      "Unable to complete request",
      publicError(error),
      "warning",
    );
    try {
      if (interaction.deferred || interaction.replied)
        await interaction.editReply({
          content: null,
          ...response,
          components: [],
        });
      else await interaction.reply({ flags: hidden, ...response });
    } catch {
      console.error("Failed to respond to the interaction.");
    }
  }
});

let reporting = false;
async function automaticReport() {
  const now = new Date();
  for (const [id, request] of pending)
    if (request.expires < +now) pending.delete(id);
  for (const [id, time] of lastRequest)
    if (time < +now - 600000) lastRequest.delete(id);
  if (!config.channelId || reporting || !client.isReady()) return;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: config.timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hh = Number(parts.find((p) => p.type === "hour").value);
  const mm = Number(parts.find((p) => p.type === "minute").value);
  // 00:30–00:59 local time, including after restarts and DST changes.
  if (hh !== 0 || mm < 30) return;
  reporting = true;
  try {
    const date = previousDate(localDate(now, config.timezone));
    const channel = await client.channels.fetch(config.channelId);
    if (!channel?.isSendable() || channel.guildId !== config.guildId)
      throw new Error("Invalid report channel");
    for (const p of db.list(config.source)) {
      if (db.sent(date, p.discord_id) || busy.has(p.discord_id)) continue;
      busy.add(p.discord_id);
      try {
        // Do not publish reports for users who have left the server.
        const guild = await client.guilds.fetch(config.guildId);
        await guild.members.fetch({ user: p.discord_id, force: true });
        const stats = await provider.daily(p, date, {
          detailed: p.consent_version >= 2,
        });
        if (!stats.complete) {
          console.warn("Incomplete report; will retry.");
          continue;
        }
        await channel.send({
          embeds: [
            statEmbed(
              p,
              date,
              date,
              stats,
              config,
              reportOptions("Daily report"),
            ),
          ],
        });
        db.markSent(date, p.discord_id);
      } catch (error) {
        if (error.code === 10007) {
          db.remove(p.discord_id);
          provider.forget(p);
        } else console.warn("Report was not published:", error.name);
      } finally {
        busy.delete(p.discord_id);
      }
    }
    const cutoff = new Date(+now - 30 * 86400000).toISOString().slice(0, 10);
    db.pruneReports(cutoff);
  } finally {
    reporting = false;
  }
}

let timer;
client.once(Events.ClientReady, (ready) => {
  console.log(
    "Bot online: " + ready.user.username + " (" + config.source + ")",
  );
  const tick = () =>
    automaticReport().catch((error) =>
      console.error("Report error:", error.name),
    );
  timer = setInterval(tick, 60000);
  tick();
});

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
function shutdown() {
  clearInterval(timer);
  client.destroy();
  db.close();
  process.exit(0);
}

await client.login(config.token);
