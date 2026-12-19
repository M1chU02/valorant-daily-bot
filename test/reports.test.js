import test from "node:test";
import assert from "node:assert/strict";
import { commands } from "../src/command-definitions.js";
import { createProvider } from "../src/provider.js";
import { createCache } from "../src/cache.js";
import {
  renderPlayerReport,
  PERIOD_COMMANDS,
  periodOptions,
} from "../src/report-service.js";
import {
  groupStats,
  hitDistribution,
  collectLeaderboard,
  sortLeaderboard,
  leaderboardEntry,
} from "../src/analysis.js";
import {
  leaderboardEmbed,
  rankEmbed,
  groupedEmbeds,
  matchesEmbeds,
} from "../src/report-embeds.js";
import { demoRows, performanceSummary } from "../src/performance.js";

const config = {
  source: "demo",
  mode: "competitive",
  platform: "pc",
  timezone: "Europe/Warsaw",
};
const profile = {
  discord_id: "1",
  puuid: "p",
  region: "eu",
  name: "Player",
  tag: "EUW",
  consent_version: 2,
  leaderboard_opt_in: 1,
};
const now = Date.parse("2026-12-19T13:00:00Z");
const opts = periodOptions("7d", now, config);
const sample = demoRows([{ date: "2026-12-19", wins: 3, losses: 2, draws: 0 }]);
const result = {
  rows: sample,
  total: 5,
  wins: 3,
  losses: 2,
  draws: 0,
  winrate: 60,
  complete: true,
  skipped: 0,
  demo: true,
  performance: performanceSummary(sample),
};
const rank = {
  name: "Diamond 2",
  tierId: 19,
  rr: 68,
  icon: null,
  peak: "Diamond 3",
  lastChange: 21,
};

function inspect(embeds) {
  let total = 0;
  assert.ok(embeds.length <= 10);
  for (const embed of embeds) {
    const json = embed.toJSON();
    assert.ok((json.fields || []).length <= 25);
    for (const f of json.fields || []) {
      assert.ok(f.name.length <= 256 && f.value.length <= 1024);
      total += f.name.length + f.value.length;
    }
    total +=
      (json.title?.length || 0) +
      (json.description?.length || 0) +
      (json.author?.name.length || 0) +
      (json.footer?.text.length || 0);
  }
  assert.ok(
    total <= 6000,
    "Combined embed size exceeds Discord limit: " + total,
  );
  return embeds.map((e) => e.toJSON());
}

test("All twelve slash command definitions and their options are valid", () => {
  assert.deepEqual(commands.map((c) => c.name).sort(), [
    "agents",
    "leaderboard",
    "maps",
    "matches",
    "performance",
    "privacy",
    "profile",
    "rank",
    "register",
    "setup",
    "stats",
    "unregister",
  ]);
  for (const name of PERIOD_COMMANDS) {
    const options = commands.find((c) => c.name === name).options;
    assert.deepEqual(
      options[1].choices.map((c) => c.value),
      ["today", "yesterday", "7d"],
    );
    assert.equal(options[1].required, false);
  }
  assert.deepEqual(
    commands
      .find((c) => c.name === "matches")
      .options[1].choices.map((c) => c.value),
    [5, 10, 20],
  );
  assert.deepEqual(
    commands
      .find((c) => c.name === "leaderboard")
      .options[0].choices.map((c) => c.value),
    ["rank", "weekly-wins", "weekly-rr", "weekly-kd"],
  );
});

test("All individual commands render validated demo embeds without touching the network", async () => {
  let calls = 0;
  const provider = createProvider(config, async () => {
    calls++;
    throw Error("Network access forbidden");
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
    const embeds = inspect(
      await renderPlayerReport({
        command,
        profile,
        provider,
        config,
        now,
        limit: 20,
      }),
    );
    assert.match(embeds[0].footer.text, /DEMO/);
    const fields = embeds[0].fields.map((f) => f.name).join(" ");
    if (command === "stats") {
      assert.match(fields, /K\/D/);
      assert.match(embeds[0].description, /2026-12-19/);
    }
    if (command === "rank") assert.match(fields, /Peak rank/);
    if (command === "performance") assert.match(fields, /Hit distribution/);
    if (command === "profile") assert.match(embeds[0].description, /Level 123/);
    if (command === "matches") assert.equal(embeds.length, 4);
  }
  assert.equal(calls, 0);
});

test("Rank threshold only applies to ordinary tiers, not Immortal or Radiant", () => {
  const ordinary = inspect([
    rankEmbed(profile, rank, [{ last_change: 21 }], result, config),
  ])[0];
  assert.ok(ordinary.fields.some((f) => f.name === "Rating progress"));
  const immortal = inspect([
    rankEmbed(
      profile,
      { ...rank, tierId: 24, name: "Immortal 1", rr: 68 },
      null,
      null,
      config,
    ),
  ])[0];
  assert.ok(!immortal.fields.some((f) => f.name === "Rating progress"));
});

test("Group statistics calculate weighted K/D, ACS and outcomes, and handle missing hit data", () => {
  const rows = [
    {
      ...sample[0],
      agent: "Omen",
      map: "Ascent",
      result: "win",
      kills: 20,
      deaths: 10,
      score: 4000,
      rounds: 20,
      head: 10,
      body: 30,
      leg: 0,
    },
    {
      ...sample[1],
      agent: "Omen",
      map: "Ascent",
      result: "loss",
      kills: 10,
      deaths: 20,
      score: 3000,
      rounds: 10,
      head: 10,
      body: 0,
      leg: 0,
    },
    { ...sample[2], agent: "Clove", map: "Haven", result: "draw" },
  ];
  const omen = groupStats(rows, "agent")[0];
  assert.equal(omen.name, "Omen");
  assert.equal(omen.total, 2);
  assert.equal(omen.winrate, 50);
  assert.equal(omen.kd, 1);
  assert.equal(omen.acs, 7000 / 30);
  assert.equal(groupStats(rows, "map")[0].name, "Ascent");
  assert.deepEqual(hitDistribution(rows.slice(0, 2)), [40, 60, 0]);
  assert.equal(hitDistribution([{ ...rows[0], head: null }]), null);
});

test("Leaderboard ranks tiers before RR, excludes unranked and shares tied positions", () => {
  const players = ["A", "B", "C", "D"].map((name, i) => ({
    ...profile,
    puuid: String(i),
    name,
  }));
  const values = [
    { ...rank, tierId: 19, rr: 1 },
    { ...rank, tierId: 18, rr: 99 },
    { ...rank, tierId: 19, rr: 1 },
    { ...rank, tierId: 0, rr: 99 },
  ];
  const sorted = sortLeaderboard(
    players
      .map((p, i) => leaderboardEntry(p, "rank", values[i]))
      .filter(Boolean),
    "rank",
  );
  assert.deepEqual(
    sorted.map((r) => [r.name, r.position]),
    [
      ["A", 1],
      ["C", 1],
      ["B", 3],
    ],
  );
});

test("Leaderboard requires opt-in and current membership, rechecks revoked consent and limits work", async () => {
  const players = Array.from({ length: 6 }, (_, i) => ({
    ...profile,
    discord_id: String(i),
    puuid: "p" + i,
    name: "Player" + i,
  }));
  players[0].leaderboard_opt_in = 0;
  players[1].consent_version = 1;
  let revoked = false;
  const requested = [];
  const provider = {
    rank: async (p) => {
      requested.push(p.discord_id);
      if (p.discord_id === "3") revoked = true;
      return rank;
    },
  };
  const isEligible = async (p) =>
    p.discord_id !== "2" && !(p.discord_id === "3" && revoked);
  const data = await collectLeaderboard({
    profiles: players,
    provider,
    type: "rank",
    isEligible,
    maxPlayers: 3,
  });
  assert.deepEqual(requested, ["3", "4"]);
  assert.deepEqual(
    data.entries.map((p) => p.discord_id),
    ["4"],
  );
  assert.equal(data.limited, true);
  inspect([leaderboardEmbed(data, "rank", config, opts)]);
});

test("Weekly leaderboard uses only competitive rows and excludes incomplete or missing metrics", async () => {
  const p2 = { ...profile, discord_id: "2", puuid: "q", name: "Other" };
  const provider = {
    range: async (p, start, end, options) => {
      assert.equal(options.competitiveOnly, true);
      assert.equal(options.includeRank, false);
      return p === profile
        ? { ...result, rr: { value: -21 } }
        : { ...result, complete: false };
    },
  };
  for (const type of ["weekly-wins", "weekly-rr", "weekly-kd"]) {
    const data = await collectLeaderboard({
      profiles: [profile, p2],
      provider,
      type,
      isEligible: async () => true,
      ...opts,
    });
    assert.equal(data.entries.length, 1);
    assert.equal(data.failed, 1);
    inspect([leaderboardEmbed(data, type, config, opts)]);
  }
  assert.equal(
    leaderboardEntry(profile, "weekly-wins", { ...result, wins: 0, total: 0 })
      .value,
    0,
  );
  assert.equal(
    leaderboardEntry(profile, "weekly-rr", { ...result, rr: { value: null } }),
    null,
  );
  assert.equal(
    leaderboardEntry(profile, "weekly-kd", {
      ...result,
      performance: { kd: null },
    }),
    null,
  );
});

test("Long match, group and leaderboard outputs remain within Discord embed limits", () => {
  const p = { ...profile, name: "X".repeat(32), tag: "T".repeat(12) };
  const rows = Array.from({ length: 30 }, (_, i) => ({
    ...sample[0],
    map: "M".repeat(38) + i,
    agent: "A".repeat(38) + i,
  }));
  inspect(
    matchesEmbeds(p, { rows, limit: 20, complete: true, demo: true }, config),
  );
  inspect([
    groupedEmbeds(
      p,
      { ...result, rows, total: 30, complete: false, skipped: 1 },
      "map",
      config,
      opts,
    ),
  ]);
  const entries = Array.from({ length: 20 }, (_, i) => ({
    ...p,
    name: "N".repeat(30) + i,
    position: i + 1,
    value: 20,
    rank,
  }));
  inspect([
    leaderboardEmbed(
      { entries, opted: 22, failed: 1, processed: 20, limited: true },
      "rank",
      config,
      opts,
    ),
  ]);
});

test("Cache coalesces in-flight requests, expires, clears and does not retain failures", async () => {
  let clock = 0,
    calls = 0;
  const cache = createCache({ ttlMs: 100, clock: () => clock });
  const load = () => ++calls;
  assert.deepEqual(
    await Promise.all([cache.get("p:page", load), cache.get("p:page", load)]),
    [1, 1],
  );
  assert.equal(await cache.get("p:page", load), 1);
  clock = 101;
  assert.equal(await cache.get("p:page", load), 2);
  cache.clear("p:");
  assert.equal(await cache.get("p:page", load), 3);
  await assert.rejects(
    cache.get("error", () => {
      throw Error("test");
    }),
  );
  assert.equal(await cache.get("error", load), 4);
});
