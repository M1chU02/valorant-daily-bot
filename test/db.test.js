import test from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";

test("Account linking, re-registration, and withdrawal of consent", () => {
  const database = openDb(":memory:");
  const db = database.guild("guild-a");
  const profile = { puuid: "p", name: "Nick", tag: "EUW", region: "eu" };
  try {
    assert.equal(db.get("123", "demo"), undefined);
    db.register("123", profile, "demo");
    assert.equal(db.get("123", "demo").name, "Nick");
    assert.equal(db.get("123", "henrik"), undefined);
    assert.equal(db.owner("p").discord_id, "123");
    assert.throws(() => db.register("456", profile, "demo"));
    db.markSent("2026-12-18", "123");
    assert.equal(db.sent("2026-12-18", "123"), true);
    db.register("123", { ...profile, name: "New" }, "demo");
    assert.equal(db.sent("2026-12-18", "123"), true);
    db.register("123", { ...profile, puuid: "q" }, "demo");
    assert.equal(db.sent("2026-12-18", "123"), false);
    assert.equal(db.remove("123"), 1);
    assert.equal(db.list("demo").length, 0);
  } finally {
    database.close();
  }
});

test("Legacy profiles retain their consent scope and reports after schema migration", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "valorant-db-"));
  const path = join(dir, "bot.sqlite");
  try {
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE profiles (discord_id TEXT PRIMARY KEY, puuid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, tag TEXT NOT NULL, region TEXT NOT NULL, source TEXT NOT NULL, consent_at TEXT NOT NULL);
      INSERT INTO profiles VALUES ('123','p','Nick','EUW','eu','henrik','2026-12-01T10:00:00Z');
      CREATE TABLE reports (date TEXT NOT NULL, discord_id TEXT NOT NULL REFERENCES profiles(discord_id) ON DELETE CASCADE,
        PRIMARY KEY(date,discord_id));
      INSERT INTO reports VALUES ('2026-12-18','123');`);
    old.close();
    const database = openDb(path, {
      legacyGuildId: "guild-a",
      legacyChannelId: "channel-a",
    });
    const db = database.guild("guild-a");
    try {
      assert.equal(db.get("123", "henrik").consent_version, 1);
      assert.equal(db.channel(), "channel-a");
      assert.equal(database.guild("guild-b").get("123", "henrik"), undefined);
      assert.equal(db.get("123", "henrik").leaderboard_opt_in, 0);
      assert.equal(db.sent("2026-12-18", "123"), true);
      db.register(
        "123",
        { puuid: "p", name: "Nick", tag: "EUW", region: "eu" },
        "henrik",
      );
      assert.equal(db.get("123", "henrik").consent_version, 2);
      assert.equal(db.get("123", "henrik").leaderboard_opt_in, 0);
      db.register(
        "123",
        { puuid: "p", name: "Nick", tag: "EUW", region: "eu" },
        "henrik",
        { leaderboard: true },
      );
      assert.equal(db.get("123", "henrik").leaderboard_opt_in, 1);
      db.register(
        "123",
        { puuid: "p", name: "Nick", tag: "EUW", region: "eu" },
        "henrik",
      );
      assert.equal(db.get("123", "henrik").leaderboard_opt_in, 0);
      assert.equal(db.sent("2026-12-18", "123"), true);
    } finally {
      database.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
