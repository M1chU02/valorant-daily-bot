import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeRiotId,
  localDate,
  previousDate,
  matchResult,
  summarizeMatches,
  summarizeRange,
  periodRange,
  datesInRange,
} from "../src/stats.js";

const zone = "Europe/Warsaw";
function match(id, start, mine, other, options = {}) {
  return {
    metadata: {
      match_id: id,
      started_at: start,
      queue: { id: options.queue || "competitive" },
      is_completed: options.completed ?? true,
    },
    players: [
      { puuid: "p", team_id: "Blue" },
      { puuid: "unrelated", team_id: "Red" },
    ],
    teams: [
      { team_id: "Blue", won: mine, rounds: { won: options.blue ?? 13 } },
      { team_id: "Red", won: other, rounds: { won: options.red ?? 11 } },
    ],
  };
}

test("Riot ID normalization and hash prefix", () => {
  assert.deepEqual(normalizeRiotId(" Player Ω ", "#EUW"), {
    name: "Player Ω",
    tag: "EUW",
  });
  assert.throws(() => normalizeRiotId("a", "##x"));
  assert.throws(() => normalizeRiotId("", "#"));
});

test("Midnight and daylight saving time in Europe/Warsaw", () => {
  assert.equal(localDate("2026-12-17T23:00:00Z", zone), "2026-12-18");
  assert.equal(localDate("2026-12-17T22:59:59Z", zone), "2026-12-17");
  assert.equal(localDate("2026-06-17T22:00:00Z", zone), "2026-06-18");
  assert.equal(localDate("2026-06-17T21:59:59Z", zone), "2026-06-17");
  assert.equal(previousDate("2026-01-01"), "2025-12-31");
  assert.equal(previousDate("2026-03-30"), "2026-03-29");
});

test("Own team result, draws, incomplete games, and missing players", () => {
  const x = match("1", "2026-12-18T10:00:00Z", true, false);
  assert.equal(matchResult(x, "p"), "win");
  assert.equal(matchResult(x, "unrelated"), "loss");
  assert.equal(matchResult(x, "unknown"), null);
  const tie = match("2", "2026-12-18T10:30:00Z", false, false, {
    blue: 14,
    red: 14,
  });
  assert.equal(matchResult(tie, "p"), "draw");
  assert.equal(
    matchResult(
      match("3", "2026-12-18T11:00:00Z", true, false, { completed: false }),
      "p",
    ),
    null,
  );
});

test("Date filtering, game mode filtering, and deduplication", () => {
  const w = match("1", "2026-12-18T10:00:00Z", true, false);
  const rows = [
    w,
    w,
    match("2", "2026-12-17T22:59:00Z", true, false),
    match("3", "2026-12-17T23:00:00Z", false, true),
    match("4", "2026-12-18T10:10:00Z", false, false, { blue: 14, red: 14 }),
    match("5", "2026-12-18T11:00:00Z", true, false, { queue: "unrated" }),
    match("6", "2026-12-18T12:00:00Z", true, false, { completed: false }),
  ];
  assert.deepEqual(
    summarizeMatches(rows, "p", "2026-12-18", zone, "competitive"),
    {
      wins: 1,
      losses: 1,
      draws: 1,
      skipped: 1,
      total: 3,
      winrate: (1 / 3) * 100,
    },
  );
  assert.equal(summarizeMatches(rows, "p", "2026-12-18", zone, "all").wins, 2);
  assert.equal(
    summarizeMatches([], "p", "2026-12-18", zone, "all").winrate,
    null,
  );
});

test("Periods: yesterday and seven calendar days across a year boundary and DST", () => {
  assert.deepEqual(periodRange("today", "2026-12-17T23:30:00Z", zone), {
    startDate: "2026-12-18",
    endDate: "2026-12-18",
  });
  assert.deepEqual(periodRange("yesterday", "2026-12-17T23:30:00Z", zone), {
    startDate: "2026-12-17",
    endDate: "2026-12-17",
  });
  assert.deepEqual(periodRange("7d", "2026-01-02T10:00:00Z", zone), {
    startDate: "2025-12-27",
    endDate: "2026-01-02",
  });
  const dst = periodRange("7d", "2026-03-30T00:00:00Z", zone);
  assert.deepEqual(dst, { startDate: "2026-03-24", endDate: "2026-03-30" });
  assert.equal(datesInRange(dst.startDate, dst.endDate).length, 7);
  assert.throws(() => datesInRange("2026-12-01", "2026-12-08"), RangeError);
});

test("Weekly summary: local date boundaries, empty days, duplicates, and weighted win rate", () => {
  const oldest = match("a", "2026-12-11T23:00:00Z", true, false);
  const rows = [
    oldest,
    oldest,
    match("b", "2026-12-11T22:59:59Z", false, true), // Previous day
    match("c", "2026-12-12T10:00:00Z", true, false),
    match("d", "2026-12-17T10:00:00Z", false, true),
    match("e", "2026-12-18T12:00:00Z", true, false),
    match("f", "2026-12-18T13:00:00Z", false, false, { blue: 14, red: 14 }),
    match("g", "2026-12-18T23:00:00Z", false, true), // Next day
    match("h", "2026-12-15T12:00:00Z", true, false, { queue: "unrated" }),
  ];
  const stats = summarizeRange(
    rows,
    "p",
    "2026-12-12",
    "2026-12-18",
    zone,
    "competitive",
  );
  assert.equal(stats.wins, 3);
  assert.equal(stats.losses, 1);
  assert.equal(stats.draws, 1);
  assert.equal(stats.total, 5);
  assert.equal(stats.winrate, 60);
  assert.equal(stats.days.length, 7);
  assert.equal(stats.days[0].wins, 2);
  assert.equal(stats.days[1].total, 0);
  assert.equal(stats.days[1].winrate, null);
  assert.equal(stats.days[6].total, 2);
  assert.equal(
    stats.days.reduce((n, d) => n + d.total, 0),
    stats.total,
  );
  const yesterday = summarizeRange(
    rows,
    "p",
    "2026-12-17",
    "2026-12-17",
    zone,
    "competitive",
  );
  assert.equal(yesterday.wins, 0);
  assert.equal(yesterday.losses, 1);
});
