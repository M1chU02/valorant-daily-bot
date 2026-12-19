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
import { statusEmbed, safeText } from "./embeds.js";
import {
  canSendReports,
  canManageSetup,
  configureReports,
} from "./guild-setup.js";
import { publishDailyReports, userKey } from "./daily-reports.js";
import { resolvePlayer, verifySharedPlayer } from "./player-lookup.js";

validateConfig();
const db = openDb(config.dbPath, {
  legacyGuildId: config.legacyGuildId,
  legacyChannelId: config.legacyChannelId,
});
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
  if (!interaction.inGuild() || !client.guilds.cache.has(interaction.guildId))
    return;
  const guildId = interaction.guildId;
  const store = db.guild(guildId);
  const user = interaction.user.id;
  const key = userKey(guildId, user);
  try {
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === "setup") {
        if (!canManageSetup(interaction.memberPermissions)) {
          await interaction.reply({
            ...notice(
              "Permission required",
              "You need Manage Server permission to configure automatic reports.",
              "warning",
            ),
            flags: hidden,
          });
          return;
        }
        await interaction.deferReply({ flags: hidden });
        const guild = interaction.guild || (await client.guilds.fetch(guildId));
        const channel = interaction.options.getChannel("channel");
        const disable = interaction.options.getBoolean("disable") === true;
        const resolvedChannel = channel
          ? await guild.channels.fetch(channel.id)
          : null;
        const botMember = resolvedChannel
          ? guild.members.me || (await guild.members.fetchMe())
          : null;
        if (channel && !resolvedChannel) {
          await interaction.editReply(
            notice(
              "Channel unavailable",
              "Select a channel that still exists.",
              "warning",
            ),
          );
          return;
        }
        if (!client.guilds.cache.has(guildId)) return;
        const result = await configureReports({
          store,
          guild,
          channel: resolvedChannel,
          disable,
          botMember,
        });
        await interaction.editReply(
          notice(result.title, result.description, result.tone),
        );
        return;
      }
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
          if (request.user === user && request.guildId === guildId)
            pending.delete(id);
        const id = randomUUID();
        pending.set(id, { user, guildId, riot, expires: Date.now() + 300000 });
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
              "\n\nLeaderboard participation is optional. Choose Link + join leaderboard to let other members request comparisons with your results. Choose Link account to stay out of rankings. You can change this by registering again, or withdraw using /unregister. Other members cannot request your individual reports unless you enable /privacy share:True. " +
              (config.source === "demo"
                ? "Demo mode: no data is retrieved from Riot."
                : "Private testing: data comes from the unofficial HenrikDev API; entering a nickname does not verify your Riot identity."),
            "brand",
          ),
        });
        return;
      }
      if (interaction.commandName === "privacy") {
        const profile = store.get(user, config.source);
        if (!profile || profile.consent_version < 2) {
          await interaction.reply({
            ...notice(
              "Link your account first",
              "Use /register to link your own account and agree to detailed reporting.",
              "warning",
            ),
            flags: hidden,
          });
          return;
        }
        const share = interaction.options.getBoolean("share");
        if (share !== null) {
          store.setSharing(user, config.source, share);
          if (!share) provider.forget(profile);
        }
        const enabled = store.get(user, config.source).stats_share_opt_in === 1;
        await interaction.reply({
          ...notice(
            "Player lookup privacy",
            "**Other players can request your reports: " +
              (enabled ? "Enabled" : "Disabled") +
              "**\n\n" +
              "When enabled, members of this server can request and publish your match history, rank, profile and performance by Riot ID. This is separate from leaderboard participation and automatic reports. Use /privacy share:False to disable future requests. Previous Discord messages remain visible.",
            enabled ? "success" : "neutral",
          ),
          flags: hidden,
        });
        return;
      }
      if (interaction.commandName === "unregister") {
        if (busy.has(key)) {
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
          if (request.user === user && request.guildId === guildId)
            pending.delete(id);
        const old = store.get(user, config.source);
        const removed = store.remove(user);
        if (old) provider.forget(old);
        await interaction.reply({
          flags: hidden,
          ...notice(
            removed ? "Account unlinked" : "No linked account",
            removed
              ? "Your account is unlinked from this server. Links on other servers are unchanged. Previous messages remain in the channel."
              : "Use /register to link your Riot ID.",
            removed ? "neutral" : "warning",
          ),
        });
        return;
      }
      if (REPORT_COMMANDS.includes(interaction.commandName)) {
        const command = interaction.commandName;
        const player =
          command === "leaderboard"
            ? null
            : interaction.options.getString("player");
        const target = resolvePlayer({
          store,
          requesterId: user,
          source: config.source,
          player,
        });
        const unavailable = () =>
          notice(
            "Player unavailable",
            "That Riot ID is not available for lookup on this server. The player must link their own account using /register and enable /privacy share:True.",
            "warning",
          );
        if (target.reason === "unlinked") {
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
        if (target.reason === "invalid") {
          await interaction.reply({
            ...notice(
              "Invalid Riot ID",
              "Enter the player in Name#Tag format.",
              "warning",
            ),
            flags: hidden,
          });
          return;
        }
        if (target.reason === "unavailable") {
          await interaction.reply({ ...unavailable(), flags: hidden });
          return;
        }
        const { profile, other } = target;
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
        const cooldownKey = key + ":" + command;
        if (
          busy.has(key) ||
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
        busy.add(key);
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
            const guild =
              interaction.guild || (await client.guilds.fetch(guildId));
            const currentConsent = (p) => {
              const current = store.get(p.discord_id, config.source);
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
                await guild.members.fetch({ user: p.discord_id, force: true });
              } catch (error) {
                if (error.code === 10007) return false;
                throw error;
              }
              return currentConsent(p);
            };
            const result = await collectLeaderboard({
              profiles: store.list(config.source),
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
            if (client.guilds.cache.has(guildId))
              await interaction.editReply({
                embeds: [leaderboardEmbed(result, type, config, selected)],
              });
          } else {
            const guild = other
              ? interaction.guild || (await client.guilds.fetch(guildId))
              : null;
            const eligible = () =>
              verifySharedPlayer({
                store,
                profile,
                source: config.source,
                guild,
              });
            if (other && !(await eligible())) {
              await interaction.editReply(unavailable());
              return;
            }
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
            // Sharing can be disabled or the account unlinked while we retrieve the report.
            if (other && !(await eligible())) {
              await interaction.editReply(unavailable());
              return;
            }
            if (client.guilds.cache.has(guildId))
              await interaction.editReply({ embeds });
          }
        } finally {
          busy.delete(key);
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
      if (
        !request ||
        request.expires < Date.now() ||
        request.user !== user ||
        request.guildId !== guildId
      ) {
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
      if (busy.has(key)) {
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
      busy.add(key);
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
        if (!client.guilds.cache.has(guildId)) return;
        const owner = store.owner(profile.puuid);
        if (owner && owner.discord_id !== user) {
          await interaction.editReply({
            ...notice(
              "Account already linked",
              "This Riot ID is already linked to another Discord account on this server.",
              "warning",
            ),
          });
          return;
        }
        const previous = store.get(user, config.source);
        if (previous) provider.forget(previous);
        store.register(user, profile, config.source, {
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
              ".\nTo let other members look up your individual reports, use /privacy share:True." +
              (config.source === "demo" ? "\n\n**DEMO** • Sample data" : ""),
            "success",
          ),
        });
      } finally {
        busy.delete(key);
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

client.on(Events.GuildCreate, async (guild) => {
  try {
    if (db.guild(guild.id).channel()) return;
    const channel = guild.systemChannel;
    const botMember = guild.members.me || (await guild.members.fetchMe());
    if (canSendReports(channel, guild.id, botMember)) {
      await channel.send(
        notice(
          "Welcome to Valorant Daily",
          "A server manager can run **/setup channel** and choose where automatic daily reports should appear. Use /register to link a Riot account. Automatic reports are disabled until configured.",
        ),
      );
    }
  } catch (error) {
    console.warn("Welcome message could not be sent:", error.name);
  }
});

client.on(Events.GuildDelete, (guild) => {
  // Discord.js emits GuildUnavailable instead for temporary outages.
  // Removing the bot withdraws this server's data and settings, not other servers'.
  for (const [id, request] of pending)
    if (request.guildId === guild.id) pending.delete(id);
  for (const p of db.guild(guild.id).list(config.source)) provider.forget(p);
  db.removeGuild(guild.id);
});

let reporting = false;
async function automaticReport() {
  const now = new Date();
  for (const [id, request] of pending)
    if (request.expires < +now) pending.delete(id);
  for (const [id, time] of lastRequest)
    if (time < +now - 600000) lastRequest.delete(id);
  if (reporting || !client.isReady()) return;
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
    await publishDailyReports({
      db,
      client,
      provider,
      config,
      date,
      busy,
      reportOptions,
    });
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
