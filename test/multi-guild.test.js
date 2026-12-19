import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ChannelType,
  PermissionFlagsBits,
  PermissionsBitField,
  InteractionContextType,
  ApplicationIntegrationType,
} from "discord.js";
import { openDb } from "../src/db.js";
import { commands } from "../src/command-definitions.js";
import {
  canManageSetup,
  canSendReports,
  configureReports,
  REPORT_PERMISSIONS,
} from "../src/guild-setup.js";
import { publishDailyReports, userKey } from "../src/daily-reports.js";
import { createProvider } from "../src/provider.js";

const profile = { puuid: "p", name: "Nick", tag: "EUW", region: "eu" };
const date = "2026-12-18";
const config = {
  source: "demo",
  mode: "competitive",
  platform: "pc",
  timezone: "Europe/Warsaw",
};
const logger = { warn() {} };
const mockChannel = (id, guildId, sent = [], permitted = true) => ({
  id,
  guildId,
  type: ChannelType.GuildText,
  isSendable: () => true,
  permissionsFor: () =>
    new PermissionsBitField(permitted ? REPORT_PERMISSIONS : []),
  send: async (payload) => sent.push({ id, guildId, payload }),
});

test("All global commands are guild-installed and /setup requires Manage Server", () => {
  for (const command of commands) {
    assert.deepEqual(command.contexts, [InteractionContextType.Guild]);
    assert.deepEqual(command.integration_types, [
      ApplicationIntegrationType.GuildInstall,
    ]);
  }
  const setup = commands.find((c) => c.name === "setup");
  assert.equal(
    setup.default_member_permissions,
    String(PermissionFlagsBits.ManageGuild),
  );
  assert.deepEqual(setup.options[0].channel_types, [
    ChannelType.GuildText,
    ChannelType.GuildAnnouncement,
  ]);
  assert.equal(
    canManageSetup(new PermissionsBitField(PermissionFlagsBits.ManageGuild)),
    true,
  );
  assert.equal(
    canManageSetup(new PermissionsBitField(PermissionFlagsBits.Administrator)),
    true,
  );
  assert.equal(
    canManageSetup(new PermissionsBitField(PermissionFlagsBits.SendMessages)),
    false,
  );
  assert.equal(canManageSetup(null), false);
});

test("Server accounts, consent, rankings, report delivery and channel settings are isolated", () => {
  const db = openDb(":memory:");
  try {
    const a = db.guild("a"),
      b = db.guild("b");
    a.setChannel("a-channel");
    b.setChannel("b-channel");
    a.register("user", profile, "demo", { leaderboard: true });
    b.register("user", profile, "demo");
    b.register("other", { ...profile, puuid: "other-p" }, "demo", {
      leaderboard: true,
    });
    assert.equal(a.list("demo").length, 1);
    assert.equal(b.list("demo").length, 2);
    assert.equal(a.get("user", "demo").leaderboard_opt_in, 1);
    assert.equal(b.get("user", "demo").leaderboard_opt_in, 0);
    assert.equal(a.get("other", "demo"), undefined);
    assert.throws(() => a.register("duplicate", profile, "demo"));
    a.markSent(date, "user");
    assert.equal(a.sent(date, "user"), true);
    assert.equal(b.sent(date, "user"), false);
    assert.equal(a.channel(), "a-channel");
    assert.equal(b.channel(), "b-channel");
    a.setChannel(null);
    assert.equal(a.get("user", "demo").name, "Nick");
    assert.deepEqual(
      db.reportChannels().map((r) => r.guild_id),
      ["b"],
    );
    a.remove("user");
    assert.equal(a.sent(date, "user"), false);
    assert.ok(b.get("user", "demo"));
    db.removeGuild("b");
    assert.equal(b.list("demo").length, 0);
    assert.equal(b.channel(), null);
  } finally {
    db.close();
  }
});

test("v0.6 migration preserves consent, reports and original channel; new setup survives restarts", () => {
  const dir = mkdtempSync(join(tmpdir(), "valorant-guilds-"));
  const path = join(dir, "bot.sqlite");
  try {
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE profiles(discord_id TEXT PRIMARY KEY,puuid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,tag TEXT NOT NULL,region TEXT NOT NULL,source TEXT NOT NULL,consent_at TEXT NOT NULL,
      consent_version INTEGER NOT NULL DEFAULT 1,leaderboard_opt_in INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE reports(date TEXT NOT NULL,discord_id TEXT NOT NULL REFERENCES profiles(discord_id) ON DELETE CASCADE,
      PRIMARY KEY(date,discord_id));
      INSERT INTO profiles VALUES('user','p','Nick','EUW','eu','demo','2026-12-01',2,1);
      INSERT INTO reports VALUES('2026-12-18','user');`);
    old.close();
    // An upgrade without the legacy guild ID must stop rather than lose or misassign data.
    assert.throws(() => openDb(path), /DISCORD_GUILD_ID/);
    let db = openDb(path, {
      legacyGuildId: "a",
      legacyChannelId: "old-channel",
    });
    try {
      assert.equal(db.guild("a").get("user", "demo").consent_version, 2);
      assert.equal(db.guild("a").get("user", "demo").leaderboard_opt_in, 1);
      assert.equal(db.guild("a").sent(date, "user"), true);
      assert.equal(db.guild("a").channel(), "old-channel");
      assert.equal(db.guild("b").get("user", "demo"), undefined);
      db.guild("a").setChannel("updated-channel");
      db.guild("b").setChannel("b-channel");
      db.guild("b").register("user", profile, "demo");
    } finally {
      db.close();
    }
    db = openDb(path, { legacyGuildId: "a", legacyChannelId: "old-channel" });
    try {
      assert.equal(db.guild("a").channel(), "updated-channel");
      assert.equal(db.guild("b").channel(), "b-channel");
      assert.equal(db.guild("b").get("user", "demo").name, "Nick");
      db.guild("a").setChannel(null);
    } finally {
      db.close();
    }
    db = openDb(path, { legacyGuildId: "a", legacyChannelId: "old-channel" });
    try {
      assert.equal(db.guild("a").channel(), null);
      assert.ok(db.guild("a").get("user", "demo"));
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Setup saves only accessible channels on the same guild and disable preserves registrations", async () => {
  const db = openDb(":memory:");
  try {
    const store = db.guild("a");
    const guild = { id: "a" };
    const botMember = {};
    const run = (channel, disable = false) =>
      configureReports({ store, guild, channel, disable, botMember });
    assert.equal((await run(null)).title, "Server report settings");
    assert.equal(store.channel(), null);
    assert.equal((await run(mockChannel("foreign", "b"))).tone, "warning");
    assert.equal(
      (await run(mockChannel("blocked", "a", [], false))).tone,
      "warning",
    );
    assert.equal(
      (
        await run({
          ...mockChannel("voice", "a"),
          type: ChannelType.GuildVoice,
        })
      ).tone,
      "warning",
    );
    assert.equal(store.channel(), null);
    assert.equal((await run(mockChannel("good", "a"))).tone, "success");
    assert.equal(store.channel(), "good");
    assert.equal((await run(mockChannel("new", "a"), true)).tone, "warning");
    assert.equal(store.channel(), "good");
    store.register("user", profile, "demo");
    assert.equal((await run(null, true)).title, "Automatic reports disabled");
    assert.equal(store.channel(), null);
    assert.ok(store.get("user", "demo"));
    assert.equal(canSendReports(mockChannel("good", "a"), "a", null), false);
  } finally {
    db.close();
  }
});

test("Automatic reports go to each configured guild, never another guild, and deduplicate per server", async () => {
  const db = openDb(":memory:");
  const sent = [];
  const provider = createProvider(config);
  const a = db.guild("a"),
    b = db.guild("b"),
    c = db.guild("c");
  for (const scope of [a, b, c]) scope.register("user", profile, "demo");
  a.setChannel("channel-a");
  b.setChannel("channel-b");
  c.setChannel("channel-b"); // invalid cross-server destination
  const guilds = new Map(
    ["a", "b", "c"].map((id) => [
      id,
      { id, available: true, members: { me: {}, fetch: async () => ({}) } },
    ]),
  );
  const channels = new Map([
    ["channel-a", mockChannel("channel-a", "a", sent)],
    ["channel-b", mockChannel("channel-b", "b", sent)],
  ]);
  const client = {
    guilds: { cache: guilds },
    channels: { fetch: async (id) => channels.get(id) },
  };
  const run = () =>
    publishDailyReports({
      db,
      client,
      provider,
      config,
      date,
      busy: new Set(),
      reportOptions: () => ({}),
      logger,
    });
  try {
    await run();
    await run();
    assert.deepEqual(
      sent.map((s) => s.guildId),
      ["a", "b"],
    );
    assert.equal(a.sent(date, "user"), true);
    assert.equal(b.sent(date, "user"), true);
    assert.equal(c.sent(date, "user"), false);
    assert.notEqual(userKey("a", "user"), userKey("b", "user"));
  } finally {
    db.close();
  }
});

test("A disabled or moved report channel during retrieval is not used", async () => {
  const db = openDb(":memory:");
  const store = db.guild("a");
  store.register("user", profile, "demo");
  store.setChannel("old");
  const sent = [];
  const client = {
    guilds: {
      cache: new Map([
        [
          "a",
          { available: true, members: { me: {}, fetch: async () => ({}) } },
        ],
      ]),
    },
    channels: { fetch: async () => mockChannel("old", "a", sent) },
  };
  const demo = createProvider(config);
  const provider = {
    ...demo,
    daily: async (...args) => {
      store.setChannel("new");
      return demo.daily(...args);
    },
  };
  try {
    await publishDailyReports({
      db,
      client,
      provider,
      config,
      date,
      busy: new Set(),
      reportOptions: () => ({}),
      logger,
    });
    assert.deepEqual(sent, []);
    assert.equal(store.sent(date, "user"), false);
    assert.equal(store.channel(), "new");
  } finally {
    db.close();
  }
});

test("A departed member is removed from only the affected guild", async () => {
  const db = openDb(":memory:");
  const a = db.guild("a"),
    b = db.guild("b");
  a.register("user", profile, "demo");
  b.register("user", profile, "demo");
  a.setChannel("a-channel");
  const sent = [];
  const client = {
    guilds: {
      cache: new Map([
        [
          "a",
          {
            available: true,
            members: {
              me: {},
              fetch: async () => {
                throw Object.assign(Error("Unknown member"), { code: 10007 });
              },
            },
          },
        ],
      ]),
    },
    channels: { fetch: async () => mockChannel("a-channel", "a", sent) },
  };
  try {
    await publishDailyReports({
      db,
      client,
      provider: createProvider(config),
      config,
      date,
      busy: new Set(),
      reportOptions: () => ({}),
      logger,
    });
    assert.equal(a.get("user", "demo"), undefined);
    assert.ok(b.get("user", "demo"));
    assert.equal(sent.length, 0);
  } finally {
    db.close();
  }
});
