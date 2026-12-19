import test from "node:test";
import assert from "node:assert/strict";
import { createProvider, ProviderError } from "../src/provider.js";

const settings = {
  source: "henrik",
  apiKey: "test",
  platform: "pc",
  timezone: "Europe/Warsaw",
  mode: "competitive",
};
const profile = { puuid: "p", region: "eu" };
const response = (data) =>
  new Response(JSON.stringify({ status: 200, data }), { status: 200 });
const row = (id, started_at) => ({
  metadata: {
    match_id: id,
    started_at,
    queue: { id: "competitive" },
    is_completed: true,
  },
  players: [{ puuid: "p", team_id: "Blue" }],
  teams: [
    { team_id: "Blue", won: true },
    { team_id: "Red", won: false },
  ],
});

test("API adapter: URL, authorization header, and daily result", async () => {
  const provider = createProvider(settings, async (url, opts) => {
    assert.equal(opts.headers.Authorization, "test");
    assert.equal(
      url,
      "https://api.henrikdev.xyz/valorant/v4/by-puuid/matches/eu/pc/p?size=10&start=0&mode=competitive",
    );
    return response([
      row("1", "2026-12-18T12:00:00Z"),
      row("2", "2026-12-17T12:00:00Z"),
    ]);
  });
  const result = await provider.daily(profile, "2026-12-18");
  assert.equal(result.wins, 1);
  assert.equal(result.complete, true);
});

test("Match history pagination and deduplication", async () => {
  let n = 0;
  const first = Array.from({ length: 10 }, (_, i) =>
    row(String(i), "2026-12-18T12:00:00Z"),
  );
  const provider = createProvider(settings, async (url) => {
    n++;
    if (n === 1) return response(first);
    assert.ok(url.includes("start=10"));
    return response([first[9], row("new", "2026-12-18T10:00:00Z")]);
  });
  const result = await provider.daily(profile, "2026-12-18");
  assert.equal(result.wins, 11);
  assert.equal(result.complete, true);
});

test("Rate limits do not produce a misleading 0:0 result", async () => {
  const provider = createProvider(
    settings,
    async () => new Response(null, { status: 429 }),
  );
  await assert.rejects(
    () => provider.daily(profile, "2026-12-18"),
    ProviderError,
  );
});

test("Demo mode makes no network requests", async () => {
  const provider = createProvider({ ...settings, source: "demo" }, async () => {
    throw new Error("Network requests are not allowed");
  });
  const p = await provider.account({ name: "Test", tag: "EUW" });
  const r = await provider.daily(p, "2026-12-18");
  assert.equal(r.wins, 4);
  assert.equal(r.demo, true);
});

test("Weekly report fetches one shared history rather than seven independent histories", async () => {
  const first = Array.from({ length: 10 }, (_, i) =>
    row(String(i), "2026-12-18T10:00:00Z"),
  );
  const second = [
    row("older-1", "2026-12-13T10:00:00Z"),
    row("older-2", "2026-12-12T10:00:00Z"),
    row("outside", "2026-12-11T10:00:00Z"),
  ];
  let calls = 0;
  const provider = createProvider(
    settings,
    async (url) => {
      calls++;
      return response(url.includes("start=0") ? first : second);
    },
    { minIntervalMs: 0 },
  );
  const result = await provider.range(profile, "2026-12-12", "2026-12-18");
  assert.equal(result.total, 12);
  assert.equal(result.complete, true);
  assert.equal(result.days.length, 7);
  assert.equal(result.days[0].wins, 1);
  assert.equal(result.days[6].wins, 10);
  assert.equal(calls, 2);
});

test("Yesterday excludes today’s results", async () => {
  const provider = createProvider(
    settings,
    async () =>
      response([
        row("today", "2026-12-18T15:00:00Z"),
        row("yesterday", "2026-12-17T15:00:00Z"),
      ]),
    { minIntervalMs: 0 },
  );
  const r = await provider.range(profile, "2026-12-17", "2026-12-17");
  assert.equal(r.wins, 1);
  assert.equal(r.complete, true);
});

test("Exceeding the history limit marks the weekly report as incomplete", async () => {
  let calls = 0;
  const provider = createProvider(
    settings,
    async () => {
      const page = calls++;
      return response(
        Array.from({ length: 10 }, (_, i) =>
          row(String(page * 10 + i), "2026-12-18T10:00:00Z"),
        ),
      );
    },
    { minIntervalMs: 0 },
  );
  const r = await provider.range(profile, "2026-12-12", "2026-12-18");
  assert.equal(calls, 12);
  assert.equal(r.total, 120);
  assert.equal(r.complete, false);
});

test("Repeated pages and partial API failures do not imply a complete history", async () => {
  const first = Array.from({ length: 10 }, (_, i) =>
    row(String(i), "2026-12-18T10:00:00Z"),
  );
  const repeated = createProvider(settings, async () => response(first), {
    minIntervalMs: 0,
  });
  const r1 = await repeated.range(profile, "2026-12-12", "2026-12-18");
  assert.equal(r1.total, 10);
  assert.equal(r1.complete, false);
  let calls = 0;
  const failed = createProvider(
    settings,
    async () =>
      ++calls === 1 ? response(first) : new Response(null, { status: 429 }),
    { minIntervalMs: 0 },
  );
  const r2 = await failed.range(profile, "2026-12-12", "2026-12-18");
  assert.equal(r2.total, 10);
  assert.equal(r2.complete, false);
});

test("Demo: weekly totals agree with individual daily results", async () => {
  const provider = createProvider({ ...settings, source: "demo" }, async () => {
    throw new Error("Network requests are not allowed");
  });
  const r = await provider.range(profile, "2026-12-12", "2026-12-18");
  assert.equal(r.wins, 15);
  assert.equal(r.losses, 10);
  assert.equal(r.winrate, 60);
  assert.equal(r.demo, true);
  for (const day of r.days) {
    const daily = await provider.daily(profile, day.date);
    assert.deepEqual(daily.days[0], day);
  }
});

test("Analytics share cached history across periods and match views, and unlink clears the cache", async () => {
  const calls = [];
  const provider = createProvider(
    settings,
    async (url) => {
      calls.push(url);
      if (url.includes("mmr-history")) return response([]);
      return response([
        row("1", "2026-12-18T12:00:00Z"),
        row("2", "2026-12-17T12:00:00Z"),
      ]);
    },
    { minIntervalMs: 0 },
  );
  const options = { detailed: true, includeRank: false, includeRR: false };
  await provider.range(profile, "2026-12-12", "2026-12-18", options);
  await provider.range(profile, "2026-12-18", "2026-12-18", options);
  assert.equal(calls.length, 1);
  const recent = await provider.recent(profile, 5);
  assert.equal(recent.rows.length, 2);
  assert.equal(calls.length, 2);
  assert.match(calls[1], /mmr-history/);
  provider.forget(profile);
  await provider.range(profile, "2026-12-18", "2026-12-18", options);
  assert.equal(calls.length, 3);
});

test("Latest-match history is not restricted to the last seven days", async () => {
  const games = Array.from({ length: 20 }, (_, i) =>
    row(
      String(i),
      new Date(Date.parse("2026-10-10T12:00:00Z") - i * 86400000).toISOString(),
    ),
  );
  const calls = [];
  const provider = createProvider(
    settings,
    async (url) => {
      calls.push(url);
      if (url.includes("mmr-history"))
        return response(
          games.map((g) => ({
            match_id: g.metadata.match_id,
            last_change: 21,
          })),
        );
      return response(
        url.includes("start=0") ? games.slice(0, 10) : games.slice(10),
      );
    },
    { minIntervalMs: 0 },
  );
  const result = await provider.recent(profile, 20);
  assert.equal(result.rows.length, 20);
  assert.equal(result.rows[19].date, "2026-09-21");
  assert.equal(result.rows[19].rr, 21);
  assert.equal(result.complete, true);
  assert.equal(calls.length, 3);
});

test("Account level, current rank, peak rank and recent history use the expected PUUID endpoints", async () => {
  const provider = createProvider(
    settings,
    async (url, options) => {
      if (url.startsWith("https://valorant-api.com/")) {
        assert.equal(options.headers.Authorization, undefined);
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      assert.equal(options.headers.Authorization, "test");
      if (url.endsWith("/valorant/v2/by-puuid/account/p"))
        return response({ puuid: "p", account_level: 123 });
      if (url.endsWith("/valorant/v3/by-puuid/mmr/eu/pc/p"))
        return response({
          current: {
            tier: { id: 19, name: "Diamond 2" },
            rr: 68,
            last_change: 21,
          },
          peak: { tier: { id: 20, name: "Diamond 3" } },
        });
      if (url.endsWith("/valorant/v2/by-puuid/mmr-history/eu/pc/p"))
        return response({
          history: [
            { match_id: "1", last_change: -20, date: "2026-12-17T12:00:00Z" },
            { match_id: "2", last_change: 21, date: "2026-12-18T12:00:00Z" },
          ],
        });
      throw Error("Unexpected endpoint " + url);
    },
    { minIntervalMs: 0 },
  );
  assert.deepEqual(await provider.profileDetails(profile), { level: 123 });
  const rank = await provider.rank(profile);
  assert.equal(rank.peak, "Diamond 3");
  assert.equal(rank.lastChange, 21);
  assert.deepEqual(
    (await provider.ratingHistory(profile)).map((r) => r.last_change),
    [21, -20],
  );
});
