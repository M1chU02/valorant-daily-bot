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
import {
  localDate,
  previousDate,
  normalizeRiotId,
  periodRange,
  STAT_PERIODS,
} from "./stats.js";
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
            .setLabel("This is my account — I consent")
            .setStyle(ButtonStyle.Success),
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
              "**\n\nConfirm that this is your own account and that you consent to retrieving and publishing your match results, performance statistics and current rank/RR on this Discord server. " +
              "\n\nYou can withdraw consent using /unregister. " +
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
        const removed = db.remove(user);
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
      if (interaction.commandName === "stats") {
        const profile = db.get(user, config.source);
        if (!profile) {
          await interaction.reply({
            ...notice(
              "No linked account",
              "Use /register to link your Riot ID before requesting stats.",
              "warning",
            ),
            flags: hidden,
          });
          return;
        }
        if (
          busy.has(user) ||
          (lastRequest.get(user) || 0) > Date.now() - 30000
        ) {
          await interaction.reply({
            ...notice(
              "Please wait",
              "Wait 30 seconds between statistics requests.",
              "warning",
            ),
            flags: hidden,
          });
          return;
        }
        busy.add(user);
        lastRequest.set(user, Date.now());
        try {
          await interaction.deferReply();
          const period = interaction.options.getString("period") || "today";
          const { startDate, endDate } = periodRange(
            period,
            Date.now(),
            config.timezone,
          );
          const stats = await provider.range(profile, startDate, endDate, {
            detailed: profile.consent_version >= 2,
          });
          await interaction.editReply({
            embeds: [
              statEmbed(profile, startDate, endDate, stats, config, {
                ...reportOptions(
                  STAT_PERIODS.find((p) => p.value === period)?.name,
                ),
                renewConsent: profile.consent_version < 2,
              }),
            ],
          });
        } finally {
          busy.delete(user);
        }
        return;
      }
    }
    if (
      interaction.isButton() &&
      /^(consent|cancel):/.test(interaction.customId)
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
        db.register(user, profile, config.source);
        await interaction.editReply({
          ...notice(
            "Account linked",
            "**" +
              safeText(profile.name) +
              "#" +
              safeText(profile.tag) +
              "**\n\nYour profile is ready. Use /stats to view your results." +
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
        if (error.code === 10007) db.remove(p.discord_id);
        else console.warn("Report was not published:", error.name);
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
