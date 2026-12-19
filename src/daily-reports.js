import { canSendReports } from "./guild-setup.js";
import { statEmbed } from "./embeds.js";

export function userKey(guildId, userId) {
  return guildId + ":" + userId;
}

// Run each guild independently; one missing channel or unavailable guild must not block others.
// A single shared provider retains the API request limit for the whole bot.
export async function publishDailyReports({
  db,
  client,
  provider,
  config,
  date,
  busy,
  reportOptions,
  logger = console,
}) {
  for (const {
    guild_id: guildId,
    channel_id: channelId,
  } of db.reportChannels()) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild?.available) continue;
    const store = db.guild(guildId);
    let channel, botMember;
    try {
      channel = await client.channels.fetch(channelId);
      botMember = guild.members.me || (await guild.members.fetchMe());
      if (!canSendReports(channel, guildId, botMember)) {
        logger.warn("Invalid report channel on a server; use /setup.");
        continue;
      }
    } catch (error) {
      logger.warn("Report channel unavailable:", error.name);
      continue;
    }
    const stillConfigured = () =>
      client.guilds.cache.get(guildId)?.available &&
      store.channel() === channelId &&
      canSendReports(channel, guildId, botMember);
    for (const p of store.list(config.source)) {
      if (!stillConfigured()) break;
      const key = userKey(guildId, p.discord_id);
      if (store.sent(date, p.discord_id) || busy.has(key)) continue;
      busy.add(key);
      try {
        try {
          await guild.members.fetch({ user: p.discord_id, force: true });
        } catch (error) {
          if (error.code === 10007) {
            store.remove(p.discord_id);
            provider.forget(p);
          } else logger.warn("Unable to verify report membership:", error.name);
          continue;
        }
        const stats = await provider.daily(p, date, {
          detailed: p.consent_version >= 2,
        });
        if (!stats.complete) {
          logger.warn("Incomplete report; will retry.");
          continue;
        }
        const current = store.get(p.discord_id, config.source);
        if (
          !stillConfigured() ||
          !current ||
          current.puuid !== p.puuid ||
          current.consent_at !== p.consent_at
        )
          continue;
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
        // The guild may have been removed while Discord accepted the message.
        if (store.get(p.discord_id, config.source))
          store.markSent(date, p.discord_id);
      } catch (error) {
        logger.warn("Report was not published:", error.name);
      } finally {
        busy.delete(key);
      }
    }
  }
}
