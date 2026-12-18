export function normalizeRiotId(nick, tagline) {
  const name = nick.trim();
  const tag = tagline.trim().replace(/^#/, "");
  if (
    !name ||
    name.length > 32 ||
    /[#\r\n\x00-\x1f]/.test(name) ||
    !tag ||
    tag.length > 12 ||
    /[#\s\x00-\x1f]/.test(tag)
  ) {
    throw new Error("Enter a valid Riot name and tag, e.g. M1chU #EUW.");
  }
  return { name, tag };
}

export function localDate(value, timezone = "Europe/Warsaw") {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const get = (type) => parts.find((part) => part.type === type).value;
  return get("year") + "-" + get("month") + "-" + get("day");
}

// Calendar date arithmetic, independent of DST.
export function shiftDate(date, offset) {
  const day = new Date(date + "T12:00:00Z");
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

export const previousDate = (date) => shiftDate(date, -1);

export const STAT_PERIODS = [
  { name: "Today", value: "today" },
  { name: "Yesterday", value: "yesterday" },
  { name: "Last 7 days", value: "7d" },
];

export function periodRange(
  period = "today",
  now = Date.now(),
  timezone = "Europe/Warsaw",
) {
  const today = localDate(now, timezone);
  switch (period) {
    case "today":
      return { startDate: today, endDate: today };
    case "yesterday": {
      const yesterday = previousDate(today);
      return { startDate: yesterday, endDate: yesterday };
    }
    case "7d":
      return { startDate: shiftDate(today, -6), endDate: today };
    default:
      throw new Error("Unknown statistics period.");
  }
}

export function datesInRange(startDate, endDate) {
  if (startDate > endDate) throw new RangeError("Invalid date range.");
  const dates = [];
  for (let date = startDate; date <= endDate; date = shiftDate(date, 1)) {
    if (dates.length >= 7)
      throw new RangeError("Date ranges of up to 7 days are supported.");
    dates.push(date);
  }
  return dates;
}

export function matchStartedAt(match) {
  return Date.parse(match.metadata?.started_at);
}

export function matchResult(match, puuid) {
  if (match.metadata?.is_completed === false) return null;
  const player = match.players?.find((p) => p.puuid === puuid);
  if (!player || !Array.isArray(match.teams) || match.teams.length !== 2)
    return null;
  const mine = match.teams.find(
    (t) =>
      typeof t?.team_id === "string" &&
      t.team_id.toLowerCase() ===
        String(player.team_id || player.team).toLowerCase(),
  );
  const other = match.teams.find((t) => t !== mine);
  if (!mine || !other) return null;
  if (mine.won === true && other.won === false) return "win";
  if (other.won === true && mine.won === false) return "loss";
  if (
    mine.won === false &&
    other.won === false &&
    typeof mine.rounds?.won === "number" &&
    mine.rounds.won === other.rounds?.won
  )
    return "draw";
  return null;
}

const emptyStats = () => ({
  wins: 0,
  losses: 0,
  draws: 0,
  skipped: 0,
  total: 0,
  winrate: null,
});

export function finalizeStats(stats) {
  const total = stats.wins + stats.losses + stats.draws;
  return {
    ...stats,
    total,
    winrate: total ? (stats.wins / total) * 100 : null,
  };
}

export function aggregateDays(days) {
  const total = emptyStats();
  for (const day of days) {
    for (const key of ["wins", "losses", "draws", "skipped"])
      total[key] += day[key];
  }
  return { ...finalizeStats(total), days };
}

export function summarizeRange(
  matches,
  puuid,
  startDate,
  endDate,
  timezone,
  mode,
) {
  const byDay = new Map(
    datesInRange(startDate, endDate).map((date) => [date, emptyStats()]),
  );
  const seen = new Set();
  for (const match of matches) {
    const id = match.metadata?.match_id;
    const started = matchStartedAt(match);
    if (!id || seen.has(id) || !Number.isFinite(started)) continue;
    const stats = byDay.get(localDate(started, timezone));
    if (!stats) continue;
    seen.add(id);
    if (
      mode === "competitive" &&
      match.metadata?.queue?.id?.toLowerCase() !== "competitive"
    )
      continue;
    const result = matchResult(match, puuid);
    if (result === "win") stats.wins++;
    else if (result === "loss") stats.losses++;
    else if (result === "draw") stats.draws++;
    else stats.skipped++;
  }
  return aggregateDays(
    [...byDay].map(([date, stats]) => ({ date, ...finalizeStats(stats) })),
  );
}

export function summarizeMatches(matches, puuid, date, timezone, mode) {
  const { days, ...stats } = summarizeRange(
    matches,
    puuid,
    date,
    date,
    timezone,
    mode,
  );
  return stats;
}
