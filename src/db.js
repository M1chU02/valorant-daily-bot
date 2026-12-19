import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const schema = `
  CREATE TABLE IF NOT EXISTS guild_settings (
    guild_id TEXT PRIMARY KEY,
    channel_id TEXT
  );
  CREATE TABLE IF NOT EXISTS profiles (
    guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
    discord_id TEXT NOT NULL,
    puuid TEXT NOT NULL,
    name TEXT NOT NULL,
    tag TEXT NOT NULL,
    region TEXT NOT NULL,
    source TEXT NOT NULL,
    consent_at TEXT NOT NULL,
    consent_version INTEGER NOT NULL DEFAULT 1,
    leaderboard_opt_in INTEGER NOT NULL DEFAULT 0,
    stats_share_opt_in INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, discord_id),
    UNIQUE (guild_id, puuid)
  );
  CREATE TABLE IF NOT EXISTS reports (
    guild_id TEXT NOT NULL,
    date TEXT NOT NULL,
    discord_id TEXT NOT NULL,
    PRIMARY KEY (guild_id, date, discord_id),
    FOREIGN KEY (guild_id, discord_id) REFERENCES profiles(guild_id, discord_id) ON DELETE CASCADE
  );
`;

function initialize(db, legacyGuildId, legacyChannelId) {
  const columns = db
    .prepare("PRAGMA table_info(profiles)")
    .all()
    .map((c) => c.name);
  const legacy = columns.length > 0 && !columns.includes("guild_id");
  db.exec("BEGIN IMMEDIATE");
  try {
    if (legacy) {
      const count = db
        .prepare("SELECT COUNT(*) AS count FROM profiles")
        .get().count;
      if (count && !legacyGuildId) {
        throw new Error(
          "Legacy profiles exist. Set DISCORD_GUILD_ID to the original server ID before upgrading.",
        );
      }
      const hasReports = Boolean(
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='reports'",
          )
          .get(),
      );
      if (hasReports) db.exec("ALTER TABLE reports RENAME TO legacy_reports");
      db.exec("ALTER TABLE profiles RENAME TO legacy_profiles");
      db.exec(schema);
      if (legacyGuildId) {
        db.prepare("INSERT OR IGNORE INTO guild_settings VALUES (?,?)").run(
          legacyGuildId,
          legacyChannelId || null,
        );
        const consent = columns.includes("consent_version")
          ? "consent_version"
          : "1";
        const opted = columns.includes("leaderboard_opt_in")
          ? "leaderboard_opt_in"
          : "0";
        db.prepare(
          `INSERT INTO profiles (guild_id,discord_id,puuid,name,tag,region,source,consent_at,consent_version,leaderboard_opt_in)
          SELECT ?,discord_id,puuid,name,tag,region,source,consent_at,${consent},${opted} FROM legacy_profiles`,
        ).run(legacyGuildId);
        if (hasReports) {
          db.prepare(
            "INSERT INTO reports (guild_id,date,discord_id) SELECT ?,date,discord_id FROM legacy_reports",
          ).run(legacyGuildId);
        }
      }
      if (hasReports) db.exec("DROP TABLE legacy_reports");
      db.exec("DROP TABLE legacy_profiles");
    } else {
      db.exec(schema);
      if (columns.length && !columns.includes("stats_share_opt_in")) {
        db.exec(
          "ALTER TABLE profiles ADD COLUMN stats_share_opt_in INTEGER NOT NULL DEFAULT 0",
        );
      }
      // Only a freshly created database uses the old environment settings.
      // Later restarts must not override an administrator's selected channel.
      if (!columns.length && legacyGuildId) {
        db.prepare("INSERT OR IGNORE INTO guild_settings VALUES (?,?)").run(
          legacyGuildId,
          legacyChannelId || null,
        );
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function openDb(path, { legacyGuildId, legacyChannelId } = {}) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");
    initialize(db, legacyGuildId, legacyChannelId);
  } catch (error) {
    db.close();
    throw error;
  }
  const ensureGuild = (guildId) =>
    db
      .prepare("INSERT OR IGNORE INTO guild_settings (guild_id) VALUES (?)")
      .run(guildId);

  function guild(guildId) {
    if (typeof guildId !== "string" || !guildId)
      throw new Error("Guild ID is required.");
    return {
      get: (id, source) =>
        db
          .prepare(
            "SELECT * FROM profiles WHERE guild_id=? AND discord_id=? AND source=?",
          )
          .get(guildId, id, source),
      list: (source) =>
        db
          .prepare(
            "SELECT * FROM profiles WHERE guild_id=? AND source=? ORDER BY discord_id",
          )
          .all(guildId, source),
      setSharing: (id, source, enabled) =>
        db
          .prepare(
            "UPDATE profiles SET stats_share_opt_in=? WHERE guild_id=? AND discord_id=? AND source=? AND consent_version>=2",
          )
          .run(enabled ? 1 : 0, guildId, id, source).changes,
      findByRiotId: (riot, source) => {
        const normalize = (value) =>
          String(value).normalize("NFC").toLowerCase();
        const matches = db
          .prepare("SELECT * FROM profiles WHERE guild_id=? AND source=?")
          .all(guildId, source)
          .filter(
            (p) =>
              normalize(p.name) === normalize(riot.name) &&
              normalize(p.tag) === normalize(riot.tag),
          );
        return matches.length === 1 ? matches[0] : undefined;
      },
      owner: (puuid) =>
        db
          .prepare(
            "SELECT discord_id FROM profiles WHERE guild_id=? AND puuid=?",
          )
          .get(guildId, puuid),
      channel: () =>
        db
          .prepare("SELECT channel_id FROM guild_settings WHERE guild_id=?")
          .get(guildId)?.channel_id || null,
      setChannel: (channelId) =>
        db
          .prepare(
            `INSERT INTO guild_settings (guild_id,channel_id) VALUES (?,?)
        ON CONFLICT(guild_id) DO UPDATE SET channel_id=excluded.channel_id`,
          )
          .run(guildId, channelId || null),
      register(id, profile, source, { leaderboard = false } = {}) {
        db.exec("BEGIN IMMEDIATE");
        try {
          ensureGuild(guildId);
          const old = db
            .prepare(
              "SELECT puuid, source, stats_share_opt_in FROM profiles WHERE guild_id=? AND discord_id=?",
            )
            .get(guildId, id);
          if (old && (old.puuid !== profile.puuid || old.source !== source)) {
            db.prepare(
              "DELETE FROM reports WHERE guild_id=? AND discord_id=?",
            ).run(guildId, id);
          }
          db.prepare(
            `INSERT INTO profiles(guild_id,discord_id,puuid,name,tag,region,source,consent_at,consent_version,leaderboard_opt_in,stats_share_opt_in)
            VALUES (?,?,?,?,?,?,?,?,2,?,?) ON CONFLICT(guild_id,discord_id) DO UPDATE SET
            puuid=excluded.puuid, name=excluded.name, tag=excluded.tag, region=excluded.region,
            source=excluded.source, consent_at=excluded.consent_at, consent_version=excluded.consent_version, leaderboard_opt_in=excluded.leaderboard_opt_in,
            stats_share_opt_in=excluded.stats_share_opt_in`,
          ).run(
            guildId,
            id,
            profile.puuid,
            profile.name,
            profile.tag,
            profile.region,
            source,
            new Date().toISOString(),
            leaderboard ? 1 : 0,
            old?.puuid === profile.puuid && old.source === source
              ? old.stats_share_opt_in
              : 0,
          );
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
      remove: (id) =>
        db
          .prepare("DELETE FROM profiles WHERE guild_id=? AND discord_id=?")
          .run(guildId, id).changes,
      sent: (date, id) =>
        Boolean(
          db
            .prepare(
              "SELECT 1 FROM reports WHERE guild_id=? AND date=? AND discord_id=?",
            )
            .get(guildId, date, id),
        ),
      markSent: (date, id) =>
        db
          .prepare(
            "INSERT OR IGNORE INTO reports (guild_id,date,discord_id) VALUES (?,?,?)",
          )
          .run(guildId, date, id),
    };
  }
  return {
    guild,
    reportChannels: () =>
      db
        .prepare(
          "SELECT guild_id,channel_id FROM guild_settings WHERE channel_id IS NOT NULL ORDER BY guild_id",
        )
        .all(),
    removeGuild: (guildId) =>
      db.prepare("DELETE FROM guild_settings WHERE guild_id=?").run(guildId)
        .changes,
    pruneReports: (cutoff) =>
      db.prepare("DELETE FROM reports WHERE date < ?").run(cutoff),
    close: () => db.close(),
  };
}
