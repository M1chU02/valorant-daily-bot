import { localDate, matchResult, matchStartedAt } from "./stats.js";

const count = (value) =>
  Number.isSafeInteger(value) && value >= 0 ? value : null;
const int = (value) => (Number.isSafeInteger(value) ? value : null);
const label = (value) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, 40) : null;

// Keep only the consenting player's data; never retain other players' stats.
export function matchRows(matches, puuid, startDate, endDate, timezone, mode) {
  const seen = new Set();
  const rows = [];
  for (const match of matches) {
    const id = match.metadata?.match_id;
    const time = matchStartedAt(match);
    const queue = match.metadata?.queue?.id?.toLowerCase();
    if (!id || seen.has(id) || !Number.isFinite(time)) continue;
    const date = localDate(time, timezone);
    if (
      (startDate && date < startDate) ||
      (endDate && date > endDate) ||
      (mode === "competitive" && queue !== "competitive")
    )
      continue;
    seen.add(id);
    const result = matchResult(match, puuid);
    if (!result) continue;
    const player = match.players.find((p) => p.puuid === puuid);
    const mine = match.teams.find(
      (t) =>
        typeof t?.team_id === "string" &&
        t.team_id.toLowerCase() ===
          String(player.team_id || player.team).toLowerCase(),
    );
    const other = match.teams.find((t) => t !== mine);
    const stats = player.stats || {};
    const won = count(mine.rounds?.won);
    const lost = count(other.rounds?.won);
    const rounds =
      won !== null && lost !== null && won + lost > 0 ? won + lost : null;
    rows.push({
      id,
      time,
      date,
      queue,
      result,
      map: label(match.metadata?.map?.name),
      agent: label(player.agent?.name),
      won,
      lost,
      rounds,
      kills: count(stats.kills),
      deaths: count(stats.deaths),
      assists: count(stats.assists),
      score: count(stats.score),
      damage: count(stats.damage?.made),
      head: count(stats.shots?.head),
      body: count(stats.shots?.body),
      leg: count(stats.shots?.leg),
    });
  }
  return rows.sort((a, b) => b.time - a.time || a.id.localeCompare(b.id));
}

function sum(rows, key) {
  return rows.length && rows.every((row) => Number.isFinite(row[key]))
    ? rows.reduce((total, row) => total + row[key], 0)
    : null;
}

function ratio(numerator, denominator, multiplier = 1) {
  return Number.isFinite(numerator) &&
    Number.isFinite(denominator) &&
    denominator > 0
    ? (numerator / denominator) * multiplier
    : null;
}

export function performanceSummary(rows) {
  const kills = sum(rows, "kills");
  const deaths = sum(rows, "deaths");
  const assists = sum(rows, "assists");
  const rounds = sum(rows, "rounds");
  const score = sum(rows, "score");
  const damage = sum(rows, "damage");
  const head = sum(rows, "head"),
    body = sum(rows, "body"),
    leg = sum(rows, "leg");
  const hits = [head, body, leg].every(Number.isFinite)
    ? head + body + leg
    : null;
  return {
    kills,
    deaths,
    assists,
    rounds,
    kd: ratio(kills, deaths),
    acs: ratio(score, rounds),
    adr: ratio(damage, rounds),
    hs: ratio(head, hits, 100),
  };
}

export function parseRank(data) {
  const current = data?.current;
  const name = label(current?.tier?.name);
  if (!name) return null;
  const unranked = name.toLowerCase() === "unranked" || current.tier.id === 0;
  return {
    name,
    tierId: count(current.tier.id),
    rr: unranked ? null : count(current.rr),
    icon: null,
    peak: label(data?.peak?.tier?.name),
    lastChange: unranked ? null : int(current.last_change),
  };
}

export function ratingUpdates(historyData) {
  const history = Array.isArray(historyData?.history)
    ? historyData.history
    : Array.isArray(historyData)
      ? historyData
      : [];
  const normalized = [];
  const ids = new Set();
  for (const item of history) {
    const change = int(
      item?.last_change ??
        item?.last_mmr_change ??
        item?.mmr_change_to_last_game ??
        item?.mmr_change,
    );
    if (
      typeof item?.match_id !== "string" ||
      change === null ||
      ids.has(item.match_id)
    )
      continue;
    ids.add(item.match_id);
    normalized.push({
      match_id: item.match_id,
      last_change: change,
      date: typeof item.date === "string" ? item.date : null,
    });
  }
  return normalized;
}

export function rrSummary(rows, historyData, complete) {
  const ranked = rows.filter((row) => row.queue === "competitive");
  if (!ranked.length) return { value: null, matched: 0, expected: 0 };
  // Join by match ID rather than calendar date; RR updates may arrive after midnight.
  const byId = new Map(
    ratingUpdates(historyData).map((item) => [item.match_id, item.last_change]),
  );
  const known = ranked.filter((row) => byId.has(row.id));
  const recent = rows.map((row) => ({
    ...row,
    rr: row.queue === "competitive" ? (byId.get(row.id) ?? null) : null,
  }));
  const matched = known.length;
  return {
    value:
      complete && matched === ranked.length
        ? known.reduce((n, r) => n + byId.get(r.id), 0)
        : null,
    matched,
    expected: ranked.length,
    recent,
  };
}

// The game-data API supplies public artwork only; no player identifiers or keys are sent.
export function createRankIcons(fetcher = fetch) {
  let cache = null;
  let expires = 0;
  let pending = null;
  async function get() {
    if (cache && expires > Date.now()) return cache;
    if (pending) return pending;
    if (!cache && expires > Date.now()) return new Map();
    pending = (async () => {
      try {
        const response = await fetcher(
          "https://valorant-api.com/v1/competitivetiers",
          {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(6000),
          },
        );
        if (!response.ok) throw new Error("Artwork unavailable");
        const body = await response.json();
        if (!Array.isArray(body.data))
          throw new Error("Invalid artwork response");
        const map = new Map();
        for (const tierSet of body.data) {
          for (const tier of tierSet.tiers || []) {
            const icon = tier.largeIcon || tier.smallIcon;
            if (
              Number.isSafeInteger(tier.tier) &&
              typeof icon === "string" &&
              /^https:\/\/media\.valorant-api\.com\//i.test(icon)
            ) {
              if (typeof tier.tierName === "string") {
                map.set(tier.tier + ":" + tier.tierName.toLowerCase(), icon);
              }
            }
          }
        }
        cache = map;
        expires = Date.now() + 86400000;
        return map;
      } catch {
        expires = Date.now() + 300000;
        return cache || new Map();
      } finally {
        pending = null;
      }
    })();
    return pending;
  }
  return async (id, name) =>
    id === null || typeof name !== "string"
      ? null
      : (await get()).get(id + ":" + name.toLowerCase()) || null;
}

export function demoRows(days) {
  const maps = ["Ascent", "Haven", "Bind", "Lotus", "Split", "Sunset"];
  const agents = ["Omen", "Omen", "Clove", "Sova", "Clove", "Omen"];
  const rows = [];
  for (const day of days) {
    const results = [
      ...Array(day.wins).fill("win"),
      ...Array(day.losses).fill("loss"),
      ...Array(day.draws).fill("draw"),
    ];
    results.forEach((result, i) => {
      const won = result === "win" ? 13 : result === "draw" ? 14 : 9;
      const lost = result === "win" ? 8 + (i % 4) : result === "draw" ? 14 : 13;
      const rounds = won + lost;
      rows.push({
        id: day.date + ":" + i,
        date: day.date,
        time: Date.parse(day.date + "T12:00:00Z") + i * 3600000,
        queue: "competitive",
        result,
        map: maps[i % maps.length],
        agent: agents[i % agents.length],
        won,
        lost,
        rounds,
        kills: 18 + (i % 6),
        deaths: 13 + (i % 5),
        assists: 5 + (i % 4),
        score: rounds * (221 + i * 8),
        damage: rounds * (140 + i * 7),
        head: 12 + i,
        body: 32,
        leg: 4,
        rr: result === "win" ? 21 : result === "loss" ? -21 : 0,
      });
    });
  }
  return rows.sort((a, b) => b.time - a.time);
}
