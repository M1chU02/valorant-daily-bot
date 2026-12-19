import { performanceSummary } from "./performance.js";
import { finalizeStats } from "./stats.js";

export const LEADERBOARD_TYPES = [
  { name: "Current rank", value: "rank" },
  { name: "Weekly wins", value: "weekly-wins" },
  { name: "Weekly RR change", value: "weekly-rr" },
  { name: "Weekly K/D", value: "weekly-kd" },
];

export function groupStats(rows, key) {
  if (!["agent", "map"].includes(key)) throw new Error("Invalid grouping");
  const groups = new Map();
  for (const row of rows) {
    const name = row[key] || "Unknown";
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(row);
  }
  return [...groups]
    .map(([name, matches]) => ({
      name,
      ...finalizeStats({
        wins: matches.filter((m) => m.result === "win").length,
        losses: matches.filter((m) => m.result === "loss").length,
        draws: matches.filter((m) => m.result === "draw").length,
      }),
      ...performanceSummary(matches),
    }))
    .sort(
      (a, b) =>
        b.total - a.total ||
        b.winrate - a.winrate ||
        a.name.localeCompare(b.name),
    );
}

export function hitDistribution(rows) {
  if (
    !rows.length ||
    !rows.every((r) => [r.head, r.body, r.leg].every(Number.isFinite))
  )
    return null;
  const counts = rows.reduce(
    (v, r) => [v[0] + r.head, v[1] + r.body, v[2] + r.leg],
    [0, 0, 0],
  );
  const total = counts.reduce((a, b) => a + b, 0);
  return total ? counts.map((n) => (n / total) * 100) : null;
}

// For fair sorting, a missing or incomplete result is never ranked as zero.
export function leaderboardEntry(profile, type, data) {
  const identity = {
    discord_id: profile.discord_id,
    puuid: profile.puuid,
    name: profile.name,
    tag: profile.tag,
  };
  if (type === "rank") {
    const rank = data;
    if (
      !rank ||
      !Number.isSafeInteger(rank.tierId) ||
      rank.tierId < 3 ||
      !Number.isFinite(rank.rr)
    )
      return null;
    return { ...identity, rank, value: rank.rr };
  }
  if (!data?.complete || data.skipped) return null;
  if (type === "weekly-wins")
    return { ...identity, value: data.wins, matches: data.total };
  if (type === "weekly-rr" && Number.isFinite(data.rr?.value))
    return { ...identity, value: data.rr.value, matches: data.total };
  if (type === "weekly-kd" && Number.isFinite(data.performance?.kd))
    return { ...identity, value: data.performance.kd, matches: data.total };
  return null;
}

export function sortLeaderboard(entries, type) {
  const sorted = [...entries].sort(
    (a, b) =>
      (type === "rank" ? b.rank.tierId - a.rank.tierId : 0) ||
      b.value - a.value ||
      (a.name + "#" + a.tag).localeCompare(b.name + "#" + b.tag) ||
      a.puuid.localeCompare(b.puuid),
  );
  let position = 0;
  let previous = null;
  return sorted.map((row, i) => {
    if (
      !previous ||
      row.value !== previous.value ||
      (type === "rank" && row.rank.tierId !== previous.rank.tierId)
    )
      position = i + 1;
    previous = row;
    return { ...row, position };
  });
}

// Collect only explicitly opted-in current server members. Limit work per interaction.
export async function collectLeaderboard({
  profiles,
  provider,
  type,
  startDate,
  endDate,
  isEligible,
  maxPlayers = 20,
  budgetMs = 120000,
  clock = Date.now,
}) {
  const opted = profiles.filter(
    (p) => p.consent_version >= 2 && p.leaderboard_opt_in === 1,
  );
  const started = clock();
  const entries = [];
  let checked = 0;
  let failed = 0;
  let processed = 0;
  for (const p of opted) {
    if (processed >= maxPlayers || clock() - started >= budgetMs) break;
    processed++;
    try {
      if (!(await isEligible(p))) continue;
      checked++;
      const data =
        type === "rank"
          ? await provider.rank(p)
          : await provider.range(p, startDate, endDate, {
              detailed: true,
              includeRank: false,
              includeRR: type === "weekly-rr",
              competitiveOnly: true,
            });
      const entry = leaderboardEntry(p, type, data);
      if (entry) entries.push(entry);
      else failed++;
    } catch {
      failed++;
    }
  }
  // Recheck identity and consent before publication; a player can withdraw while data loads.
  const allowed = [];
  for (const entry of entries) {
    try {
      if (await isEligible(entry)) allowed.push(entry);
    } catch {
      failed++;
    }
  }
  return {
    entries: sortLeaderboard(allowed, type),
    opted: opted.length,
    checked,
    failed,
    processed,
    limited: processed < opted.length,
  };
}
