import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function openDb(path) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS profiles (
      discord_id TEXT PRIMARY KEY,
      puuid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      tag TEXT NOT NULL,
      region TEXT NOT NULL,
      source TEXT NOT NULL,
      consent_at TEXT NOT NULL,
      consent_version INTEGER NOT NULL DEFAULT 1,
      leaderboard_opt_in INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS reports (
      date TEXT NOT NULL,
      discord_id TEXT NOT NULL REFERENCES profiles(discord_id) ON DELETE CASCADE,
      PRIMARY KEY(date, discord_id)
    );
  `);
  if (
    !db
      .prepare("PRAGMA table_info(profiles)")
      .all()
      .some((column) => column.name === "consent_version")
  ) {
    db.exec(
      "ALTER TABLE profiles ADD COLUMN consent_version INTEGER NOT NULL DEFAULT 1",
    );
  }
  if (
    !db
      .prepare("PRAGMA table_info(profiles)")
      .all()
      .some((column) => column.name === "leaderboard_opt_in")
  ) {
    db.exec(
      "ALTER TABLE profiles ADD COLUMN leaderboard_opt_in INTEGER NOT NULL DEFAULT 0",
    );
  }
  return {
    get: (id, source) =>
      db
        .prepare("SELECT * FROM profiles WHERE discord_id=? AND source=?")
        .get(id, source),
    list: (source) =>
      db
        .prepare("SELECT * FROM profiles WHERE source=? ORDER BY discord_id")
        .all(source),
    owner: (puuid) =>
      db.prepare("SELECT discord_id FROM profiles WHERE puuid=?").get(puuid),
    register(id, profile, source, { leaderboard = false } = {}) {
      db.exec("BEGIN");
      try {
        const old = db
          .prepare("SELECT puuid, source FROM profiles WHERE discord_id=?")
          .get(id);
        if (old && (old.puuid !== profile.puuid || old.source !== source)) {
          db.prepare("DELETE FROM reports WHERE discord_id=?").run(id);
        }
        db.prepare(
          `INSERT INTO profiles(discord_id,puuid,name,tag,region,source,consent_at,consent_version,leaderboard_opt_in)
          VALUES (?,?,?,?,?,?,?,2,?) ON CONFLICT(discord_id) DO UPDATE SET
          puuid=excluded.puuid, name=excluded.name, tag=excluded.tag, region=excluded.region,
          source=excluded.source, consent_at=excluded.consent_at, consent_version=excluded.consent_version, leaderboard_opt_in=excluded.leaderboard_opt_in`,
        ).run(
          id,
          profile.puuid,
          profile.name,
          profile.tag,
          profile.region,
          source,
          new Date().toISOString(),
          leaderboard ? 1 : 0,
        );
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    remove: (id) =>
      db.prepare("DELETE FROM profiles WHERE discord_id=?").run(id).changes,
    sent: (date, id) =>
      Boolean(
        db
          .prepare("SELECT 1 FROM reports WHERE date=? AND discord_id=?")
          .get(date, id),
      ),
    markSent: (date, id) =>
      db.prepare("INSERT OR IGNORE INTO reports VALUES (?,?)").run(date, id),
    pruneReports: (cutoff) =>
      db.prepare("DELETE FROM reports WHERE date < ?").run(cutoff),
    close: () => db.close(),
  };
}
