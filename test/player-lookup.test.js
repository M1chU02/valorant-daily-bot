import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commands } from "../src/command-definitions.js";
import { openDb } from "../src/db.js";
import {
  parseRiotId,
  resolvePlayer,
  stillShared,
  verifySharedPlayer,
} from "../src/player-lookup.js";
import { createProvider } from "../src/provider.js";
import { renderPlayerReport } from "../src/report-service.js";

const profile = { puuid: "p", name: "Player Name", tag: "EUW", region: "eu" };
const source = "demo";
const lookupOptions = {
  source,
  requesterId: "other",
  player: "player NAME#euw",
};

test("Only individual report commands have an optional Riot ID player argument", () => {
  const names = [
    "stats",
    "rank",
    "matches",
    "performance",
    "agents",
    "maps",
    "profile",
  ];
  for (const name of names) {
    const option = commands
      .find((c) => c.name === name)
      .options.find((o) => o.name === "player");
    assert.equal(option.required, false);
    assert.equal(option.max_length, 45);
  }
  assert.ok(
    !commands
      .find((c) => c.name === "leaderboard")
      .options.some((o) => o.name === "player"),
  );
  assert.equal(
    commands.find((c) => c.name === "privacy").options[0].name,
    "share",
  );
});

test("Riot ID parsing handles spaces, case and validates the complete nickname and tag", () => {
  assert.deepEqual(parseRiotId(" Player Name # EUW "), {
    name: "Player Name",
    tag: "EUW",
  });
  for (const value of [
    "Player Name",
    "Player#",
    "Player##EUW",
    "#EUW",
    "Player#E UW",
    "Player#EUW#extra",
    "",
  ]) {
    assert.throws(() => parseRiotId(value));
  }
});

test("Lookups are server-scoped, source-scoped, case-insensitive and require a separate sharing opt-in", () => {
  const db = openDb(":memory:");
  try {
    const a = db.guild("a"),
      b = db.guild("b");
    a.register("owner", profile, source, { leaderboard: true });
    b.register("owner", profile, source);
    assert.equal(
      resolvePlayer({ store: a, ...lookupOptions }).reason,
      "unavailable",
    );
    a.setSharing("owner", source, true);
    const target = resolvePlayer({ store: a, ...lookupOptions });
    assert.equal(target.profile.puuid, "p");
    assert.equal(target.other, true);
    assert.equal(
      resolvePlayer({ store: b, ...lookupOptions }).reason,
      "unavailable",
    );
    assert.equal(
      resolvePlayer({ store: a, ...lookupOptions, source: "henrik" }).reason,
      "unavailable",
    );
    assert.equal(
      resolvePlayer({ store: a, ...lookupOptions, player: "unknown#EUW" })
        .reason,
      "unavailable",
    );
    a.setSharing("owner", source, false);
    assert.equal(
      resolvePlayer({ store: a, ...lookupOptions }).reason,
      "unavailable",
    );
    assert.equal(a.get("owner", source).leaderboard_opt_in, 1);
    // The owner retains access whether the Riot ID was entered explicitly or omitted.
    assert.equal(
      resolvePlayer({
        store: a,
        source,
        requesterId: "owner",
        player: "PLAYER NAME#EUW",
      }).other,
      false,
    );
    assert.equal(
      resolvePlayer({ store: a, source, requesterId: "owner" }).profile.name,
      profile.name,
    );
    assert.equal(
      resolvePlayer({ store: a, source, requesterId: "other" }).reason,
      "unlinked",
    );
  } finally {
    db.close();
  }
});

test("Sharing persists on re-registration of the same account but resets after account or source changes", () => {
  const db = openDb(":memory:");
  try {
    const store = db.guild("a");
    store.register("owner", profile, source);
    store.setSharing("owner", source, true);
    store.register("owner", profile, source, { leaderboard: true });
    assert.equal(store.get("owner", source).stats_share_opt_in, 1);
    store.register("owner", { ...profile, puuid: "q" }, source);
    assert.equal(store.get("owner", source).stats_share_opt_in, 0);
    store.setSharing("owner", source, true);
    store.register("owner", { ...profile, puuid: "q" }, "henrik");
    assert.equal(store.get("owner", "henrik").stats_share_opt_in, 0);
  } finally {
    db.close();
  }
});

test("Target membership and sharing are verified both before and after the network awaits", async () => {
  const db = openDb(":memory:");
  try {
    const store = db.guild("a");
    store.register("owner", profile, source);
    store.setSharing("owner", source, true);
    const target = resolvePlayer({ store, ...lookupOptions }).profile;
    const good = { members: { fetch: async () => ({}) } };
    assert.equal(
      await verifySharedPlayer({ store, profile: target, source, guild: good }),
      true,
    );
    const departed = {
      members: {
        fetch: async () => {
          throw Object.assign(Error("Unknown member"), { code: 10007 });
        },
      },
    };
    assert.equal(
      await verifySharedPlayer({
        store,
        profile: target,
        source,
        guild: departed,
      }),
      false,
    );
    const revoke = {
      members: {
        fetch: async () => {
          store.setSharing("owner", source, false);
        },
      },
    };
    assert.equal(
      await verifySharedPlayer({
        store,
        profile: target,
        source,
        guild: revoke,
      }),
      false,
    );
    assert.equal(stillShared(store, target, source), false);
    store.setSharing("owner", source, true);
    store.remove("owner");
    assert.equal(stillShared(store, target, source), false);
  } finally {
    db.close();
  }
});

test("Every individual report uses the chosen target profile instead of the requesting profile", async () => {
  const config = {
    source,
    mode: "competitive",
    platform: "pc",
    timezone: "Europe/Warsaw",
  };
  const db = openDb(":memory:");
  try {
    const store = db.guild("a");
    store.register("owner", profile, source);
    store.register(
      "other",
      { ...profile, puuid: "q", name: "Requester" },
      source,
    );
    store.setSharing("owner", source, true);
    const target = resolvePlayer({ store, ...lookupOptions }).profile;
    const provider = createProvider(config, async () => {
      throw Error("Demo cannot use network");
    });
    for (const command of [
      "stats",
      "rank",
      "matches",
      "performance",
      "agents",
      "maps",
      "profile",
    ]) {
      const embeds = await renderPlayerReport({
        command,
        profile: target,
        provider,
        config,
        period: "yesterday",
        limit: 5,
        now: Date.parse("2026-12-19T13:00:00Z"),
      });
      assert.equal(embeds[0].toJSON().title, "Player Name#EUW");
    }
  } finally {
    db.close();
  }
});

test("Upgrade from v0.7 preserves profiles, opt-in leaderboard, channels and deliveries; sharing defaults off", () => {
  const dir = mkdtempSync(join(tmpdir(), "lookup-migration-"));
  const path = join(dir, "bot.sqlite");
  try {
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE guild_settings(guild_id TEXT PRIMARY KEY,channel_id TEXT);
      CREATE TABLE profiles(guild_id TEXT NOT NULL REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
        discord_id TEXT NOT NULL,puuid TEXT NOT NULL,name TEXT NOT NULL,tag TEXT NOT NULL,region TEXT NOT NULL,source TEXT NOT NULL,
        consent_at TEXT NOT NULL,consent_version INTEGER NOT NULL DEFAULT 1,leaderboard_opt_in INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(guild_id,discord_id),UNIQUE(guild_id,puuid));
      CREATE TABLE reports(guild_id TEXT NOT NULL,date TEXT NOT NULL,discord_id TEXT NOT NULL,
        PRIMARY KEY(guild_id,date,discord_id),FOREIGN KEY(guild_id,discord_id) REFERENCES profiles(guild_id,discord_id) ON DELETE CASCADE);
      INSERT INTO guild_settings VALUES('a','ch');
      INSERT INTO profiles VALUES('a','owner','p','Player Name','EUW','eu','demo','2026-12-01',2,1);
      INSERT INTO reports VALUES('a','2026-12-18','owner');`);
    old.close();
    let db = openDb(path);
    let store = db.guild("a");
    assert.equal(store.channel(), "ch");
    assert.equal(store.sent("2026-12-18", "owner"), true);
    assert.equal(store.get("owner", source).leaderboard_opt_in, 1);
    assert.equal(store.get("owner", source).stats_share_opt_in, 0);
    store.setSharing("owner", source, true);
    db.close();
    db = openDb(path);
    store = db.guild("a");
    try {
      assert.equal(store.get("owner", source).stats_share_opt_in, 1);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
