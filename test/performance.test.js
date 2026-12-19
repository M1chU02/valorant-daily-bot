import test from "node:test";
import assert from "node:assert/strict";
import {
  matchRows,
  performanceSummary,
  parseRank,
  rrSummary,
  createRankIcons,
} from "../src/performance.js";
import { createProvider } from "../src/provider.js";
import { statEmbed } from "../src/embeds.js";

const config = {
  source: "henrik",
  apiKey: "test",
  platform: "pc",
  timezone: "Europe/Warsaw",
  mode: "competitive",
};
const profile = { puuid: "p", region: "eu", name: "Test", tag: "EUW" };
const response = (data) =>
  new Response(JSON.stringify({ status: 200, data }), { status: 200 });
const makeMatch = (
  id,
  started_at,
  wins,
  losses,
  stats,
  queue = "competitive",
) => ({
  metadata: {
    match_id: id,
    started_at,
    queue: { id: queue },
    map: { name: "Ascent" },
    is_completed: true,
  },
  players: [
    { puuid: "p", team_id: "Red", agent: { name: "Omen" }, stats },
    {
      puuid: "other",
      team_id: "Blue",
      agent: { name: "Sova" },
      stats: { kills: 999 },
    },
  ],
  teams: [
    { team_id: "Blue", won: losses > wins, rounds: { won: losses } },
    { team_id: "Red", won: wins > losses, rounds: { won: wins } },
  ],
});
const m1 = makeMatch("a", "2026-12-19T10:00:00Z", 13, 7, {
  kills: 24,
  deaths: 12,
  assists: 5,
  score: 5000,
  damage: { made: 3000 },
  shots: { head: 20, body: 50, leg: 10 },
});
const m2 = makeMatch("b", "2026-12-19T13:00:00Z", 7, 13, {
  kills: 16,
  deaths: 20,
  assists: 9,
  score: 4000,
  damage: { made: 2800 },
  shots: { head: 10, body: 48, leg: 12 },
});
const old = makeMatch(
  "outside",
  "2026-12-18T12:00:00Z",
  13,
  5,
  m1.players[0].stats,
);
const rows = (items, mode = "competitive") =>
  matchRows(items, "p", "2026-12-19", "2026-12-19", "Europe/Warsaw", mode);

test("Detailed stats: own team, weighted period totals, chronological order, deduplication and date filtering", () => {
  const result = rows([m1, m2, m1, old]);
  assert.deepEqual(
    result.map((r) => r.id),
    ["b", "a"],
  );
  assert.deepEqual(
    result.map((r) => [r.won, r.lost, r.result]),
    [
      [7, 13, "loss"],
      [13, 7, "win"],
    ],
  );
  assert.equal(result[1].agent, "Omen");
  assert.equal(result[1].map, "Ascent");
  const p = performanceSummary(result);
  assert.deepEqual(p, {
    kills: 40,
    deaths: 32,
    assists: 14,
    rounds: 40,
    kd: 1.25,
    acs: 225,
    adr: 145,
    hs: 20,
  });
  assert.equal("players" in result[0], false);
});

test("Detailed stats: ACS is weighted by rounds, and missing values/zero denominators are not replaced with zeros", () => {
  const p = performanceSummary([
    {
      kills: 10,
      deaths: 0,
      assists: 0,
      rounds: 10,
      score: 2000,
      damage: 1200,
      head: 0,
      body: 0,
      leg: 0,
    },
    {
      kills: 20,
      deaths: 0,
      assists: 2,
      rounds: 20,
      score: 6000,
      damage: null,
      head: 0,
      body: 0,
      leg: 0,
    },
  ]);
  assert.equal(p.kd, null);
  assert.equal(p.acs, 8000 / 30);
  assert.equal(p.adr, null);
  assert.equal(p.hs, null);
  assert.equal(performanceSummary([]).acs, null);
  const missing = performanceSummary(
    rows([m1, makeMatch("m", "2026-12-19T14:00:00Z", 13, 5, {})]),
  );
  assert.equal(missing.kd, null);
  assert.equal(missing.acs, null);
  assert.equal(missing.hs, null);
});

test("RR: only matched competitive IDs, deduplication, correct zero and missing coverage", () => {
  const mixed = rows(
    [
      m1,
      m2,
      makeMatch(
        "swift",
        "2026-12-19T15:00:00Z",
        5,
        1,
        m1.players[0].stats,
        "swiftplay",
      ),
    ],
    "all",
  );
  const history = {
    history: [
      { match_id: "a", last_change: 23 },
      { match_id: "b", last_change: -23 },
      { match_id: "outside", last_change: 90 },
      { match_id: "a", last_change: 23 },
    ],
  };
  const rr = rrSummary(mixed, history, true);
  assert.equal(rr.value, 0);
  assert.equal(rr.expected, 2);
  assert.equal(rr.matched, 2);
  assert.equal(rr.recent.find((r) => r.id === "swift").rr, null);
  assert.equal(
    rrSummary(mixed, { history: [{ match_id: "a", last_change: 23 }] }, true)
      .value,
    null,
  );
  assert.equal(rrSummary(mixed, history, false).value, null);
  assert.equal(rrSummary([], history, true).value, null);
  assert.equal(
    parseRank({ current: { tier: { id: 0, name: "Unranked" }, rr: 0 } }).rr,
    null,
  );
});

test("Detailed provider: requests rank and history once, uses public rank art without sharing credentials", async () => {
  const calls = [];
  const provider = createProvider(
    config,
    async (url, opts) => {
      calls.push(url);
      if (url.includes("valorant-api.com")) {
        assert.equal(opts.headers.Authorization, undefined);
        return response([
          {
            tiers: [
              {
                tier: 19,
                tierName: "DIAMOND 2",
                largeIcon: "https://media.valorant-api.com/test.png",
              },
            ],
          },
        ]);
      }
      assert.equal(opts.headers.Authorization, "test");
      if (url.includes("/matches/")) return response([m1, m2, old]);
      if (url.includes("/mmr-history/"))
        return response({
          history: [
            { match_id: "a", last_change: 25 },
            { match_id: "b", last_change: -18 },
          ],
        });
      if (url.includes("/mmr/"))
        return response({
          current: { tier: { id: 19, name: "Diamond 2" }, rr: 68 },
        });
      assert.fail("Unexpected request: " + url);
    },
    { minIntervalMs: 0 },
  );
  const result = await provider.daily(profile, "2026-12-19", {
    detailed: true,
  });
  assert.equal(result.rank.name, "Diamond 2");
  assert.equal(result.rank.rr, 68);
  assert.equal(result.rr.value, 7);
  assert.equal(result.performance.kd, 1.25);
  assert.equal(result.recent.length, 2);
  assert.equal(calls.length, 4);
  const embed = statEmbed(
    profile,
    "2026-12-19",
    "2026-12-19",
    result,
    config,
  ).toJSON();
  assert.equal(embed.thumbnail.url, "https://media.valorant-api.com/test.png");
  assert.ok(embed.description.includes("Current rank"));
  assert.equal(
    embed.fields.find((f) => f.name === "Record").value,
    "**1W / 1L**",
  );
  assert.equal(
    embed.fields.find((f) => f.name === "RR change").value,
    "**+7 RR**",
  );
  assert.equal(
    embed.fields.find((f) => f.name === "Headshots").value,
    "**20.0%**",
  );
  assert.match(
    embed.fields.find((f) => f.name.startsWith("Recent matches")).value,
    /7 : 13.*L.*\n.*16\/20\/9/,
  );
  await provider.daily(profile, "2026-12-19", { detailed: true });
  assert.equal(calls.filter((s) => s.includes("valorant-api.com")).length, 1);
});

test("Detailed provider: unavailable MMR/RR does not destroy valid results", async () => {
  const provider = createProvider(
    config,
    async (url) =>
      url.includes("/matches/")
        ? response([m1, m2])
        : new Response(null, { status: 403 }),
    { minIntervalMs: 0 },
  );
  const result = await provider.daily(profile, "2026-12-19", {
    detailed: true,
  });
  assert.equal(result.total, 2);
  assert.equal(result.rank, null);
  assert.equal(result.rr.value, null);
  assert.equal(result.complete, true);
  const embed = statEmbed(
    profile,
    "2026-12-19",
    "2026-12-19",
    result,
    config,
  ).toJSON();
  assert.match(embed.fields.find((f) => f.name === "RR change").value, /0\/2/);
  assert.match(embed.description, /Unavailable/);
  assert.ok(embed.fields.find((f) => f.name === "Data availability"));
});

test("Detailed demo: never queries network; range breakdown and legacy counts remain consistent", async () => {
  const provider = createProvider({ ...config, source: "demo" }, async () =>
    assert.fail("Network request in demo mode"),
  );
  const r = await provider.range(profile, "2026-12-13", "2026-12-19", {
    detailed: true,
  });
  assert.equal(r.total, 25);
  assert.equal(r.recent.length, 3);
  assert.equal(r.demo, true);
  assert.equal(r.rr.expected, 25);
  const embed = statEmbed(
    profile,
    "2026-12-13",
    "2026-12-19",
    r,
    config,
  ).toJSON();
  assert.ok(embed.fields.find((f) => f.name === "Daily breakdown"));
  assert.ok(embed.footer.text.includes("DEMO"));
  assert.ok(embed.fields.every((f) => f.value.length <= 1024));
});

test("Rank icon cache degrades gracefully on an unavailable artwork API", async () => {
  let calls = 0;
  const get = createRankIcons(async () => {
    calls++;
    throw new Error("Offline");
  });
  assert.equal(await get(19, "Diamond 2"), null);
  assert.equal(await get(19, "Diamond 2"), null);
  assert.equal(calls, 1);
});
