import {
  matchRows,
  performanceSummary,
  parseRank,
  rrSummary,
  ratingUpdates,
  createRankIcons,
  demoRows,
} from "./performance.js";
import { createCache } from "./cache.js";
import { createArtwork } from "./artwork.js";
import { createHash } from "node:crypto";
import {
  localDate,
  matchStartedAt,
  summarizeRange,
  datesInRange,
  aggregateDays,
  finalizeStats,
  periodRange,
} from "./stats.js";

export class ProviderError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProviderError";
  }
}

export function createProvider(
  { source, apiKey, platform, timezone, mode },
  fetcher = fetch,
  { minIntervalMs = 2200, cacheTtlMs = 90000 } = {},
) {
  let queue = Promise.resolve();
  let nextRequestAt = 0;
  let cooldownUntil = 0;
  const rankIcon = createRankIcons(fetcher);
  const artwork = createArtwork(fetcher);
  const cache = createCache({ ttlMs: cacheTtlMs });
  const key = (profile) =>
    [profile.region, platform, profile.puuid]
      .map(encodeURIComponent)
      .join("/") + "|";
  const suffix = (profile) => key(profile).slice(0, -1);
  const demoMode = source === "demo";

  async function request(path) {
    const job = queue.then(async () => {
      const now = Date.now();
      if (cooldownUntil > now)
        throw new ProviderError(
          "API rate limit reached. Try again in a minute.",
        );
      const wait = nextRequestAt - now;
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      nextRequestAt = Date.now() + minIntervalMs;
      let response;
      try {
        response = await fetcher("https://api.henrikdev.xyz" + path, {
          headers: { Authorization: apiKey, Accept: "application/json" },
          signal: AbortSignal.timeout(20000),
        });
      } catch {
        throw new ProviderError(
          "Could not connect to the API. Please try again later.",
        );
      }
      if (response.status === 429) {
        const seconds = Number(response.headers.get("retry-after")) || 60;
        cooldownUntil = Date.now() + Math.max(60, seconds) * 1000;
        throw new ProviderError(
          "API rate limit reached. Please try again shortly.",
        );
      }
      if (response.status === 404)
        throw new ProviderError(
          "Account or match data not found. Check your Riot ID.",
        );
      if ([401, 403].includes(response.status))
        throw new ProviderError(
          "API access denied. Check your API key permissions.",
        );
      if (!response.ok)
        throw new ProviderError(
          "The API returned HTTP error " + response.status + ".",
        );
      let body;
      try {
        body = await response.json();
      } catch {
        throw new ProviderError("Invalid API response.");
      }
      if (body.status !== 200 || !("data" in body))
        throw new ProviderError("The API returned invalid data.");
      return body.data;
    });
    queue = job.catch(() => {});
    return job;
  }

  async function account({ name, tag }) {
    if (source === "demo")
      return {
        name,
        tag,
        region: "eu",
        puuid: createHash("sha256")
          .update((name + "#" + tag).toLowerCase())
          .digest("hex"),
      };
    const data = await request(
      "/valorant/v2/account/" +
        encodeURIComponent(name) +
        "/" +
        encodeURIComponent(tag),
    );
    if (!data?.puuid || !data.region || !data.name || !data.tag)
      throw new ProviderError(
        "The API did not return a complete player profile.",
      );
    return {
      puuid: data.puuid,
      region: data.region,
      name: data.name,
      tag: data.tag,
    };
  }

  // Keep only the linked player's match data in memory, not opponents' identities/statistics.
  function projectMatch(match, puuid) {
    const m = match?.metadata;
    const player = Array.isArray(match?.players)
      ? match.players.find((p) => p?.puuid === puuid)
      : null;
    const stats = player?.stats;
    return {
      metadata: {
        match_id: m?.match_id,
        started_at: m?.started_at,
        is_completed: m?.is_completed,
        queue: { id: m?.queue?.id },
        map: { name: m?.map?.name },
      },
      players: player
        ? [
            {
              puuid,
              team_id: player.team_id,
              team: player.team,
              agent: { name: player.agent?.name },
              stats: {
                kills: stats?.kills,
                deaths: stats?.deaths,
                assists: stats?.assists,
                score: stats?.score,
                damage: { made: stats?.damage?.made },
                shots: {
                  head: stats?.shots?.head,
                  body: stats?.shots?.body,
                  leg: stats?.shots?.leg,
                },
              },
            },
          ]
        : [],
      teams: Array.isArray(match?.teams)
        ? match.teams.map((t) => ({
            team_id: t?.team_id,
            won: t?.won,
            rounds: { won: t?.rounds?.won },
          }))
        : [],
    };
  }

  async function page(profile, matchMode, offset) {
    const params = new URLSearchParams({ size: "10", start: String(offset) });
    if (matchMode === "competitive") params.set("mode", "competitive");
    const path =
      "/valorant/v4/by-puuid/matches/" + suffix(profile) + "?" + params;
    return cache.get(
      key(profile) + "matches:" + matchMode + ":" + offset,
      async () => {
        const matches = await request(path);
        if (!Array.isArray(matches))
          throw new ProviderError("Unexpected match history format.");
        return matches.map((m) => projectMatch(m, profile.puuid));
      },
    );
  }

  async function fetchHistory(profile, matchMode, { startDate, limit } = {}) {
    const all = [];
    const seen = new Set();
    let complete = false;
    // The existing retrieval cap also bounds the most-recent-match query.
    for (let i = 0; i < 12; i++) {
      let matches;
      try {
        matches = await page(profile, matchMode, i * 10);
      } catch (error) {
        if (all.length) break;
        throw error;
      }
      if (!matches.length) {
        complete = true;
        break;
      }
      let added = 0,
        older = false,
        invalid = false;
      for (const match of matches) {
        const id = match.metadata?.match_id;
        const startedAt = matchStartedAt(match);
        if (typeof id !== "string" || !Number.isFinite(startedAt)) {
          invalid = true;
          continue;
        }
        if (startDate && localDate(startedAt, timezone) < startDate)
          older = true;
        if (seen.has(id)) continue;
        seen.add(id);
        all.push(match);
        added++;
      }
      if (invalid || !added) break;
      if (
        limit &&
        matchRows(all, profile.puuid, null, null, timezone, matchMode).length >=
          limit
      ) {
        complete = true;
        break;
      }
      if (older || matches.length < 10) {
        complete = true;
        break;
      }
    }
    return { all, complete };
  }

  function demoDays(dates) {
    const examples = [
      [3, 1],
      [1, 2],
      [0, 0],
      [2, 2],
      [3, 2],
      [4, 2],
      [2, 1],
    ];
    return dates.map((date) => {
      const [wins, losses] =
        examples[new Date(date + "T12:00:00Z").getUTCDay()];
      return { date, ...finalizeStats({ wins, losses, draws: 0, skipped: 0 }) };
    });
  }

  async function rank(profile) {
    if (demoMode)
      return {
        name: "Diamond 2",
        rr: 68,
        tierId: 19,
        icon: null,
        peak: "Diamond 3",
        lastChange: 21,
      };
    return cache.get(key(profile) + "rank", async () => {
      const value = parseRank(
        await request("/valorant/v3/by-puuid/mmr/" + suffix(profile)),
      );
      if (value) value.icon = await rankIcon(value.tierId, value.name);
      return value;
    });
  }

  async function ratingHistory(profile) {
    if (demoMode) {
      const { startDate, endDate } = periodRange("7d", Date.now(), timezone);
      return demoRows(demoDays(datesInRange(startDate, endDate))).map((r) => ({
        match_id: r.id,
        last_change: r.rr,
        date: new Date(r.time).toISOString(),
      }));
    }
    return cache.get(key(profile) + "rr", async () => {
      const updates = ratingUpdates(
        await request("/valorant/v2/by-puuid/mmr-history/" + suffix(profile)),
      );
      // Most recent first. Use API order if timestamps are not present.
      if (updates.every((u) => Number.isFinite(Date.parse(u.date))))
        updates.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
      return updates;
    });
  }

  async function profileDetails(profile) {
    if (demoMode) return { level: 123 };
    return cache.get(key(profile) + "account", async () => {
      const data = await request(
        "/valorant/v2/by-puuid/account/" + encodeURIComponent(profile.puuid),
      );
      if (data?.puuid !== profile.puuid)
        throw new ProviderError("Unexpected account response.");
      return {
        level:
          Number.isSafeInteger(data.account_level) && data.account_level >= 0
            ? data.account_level
            : null,
      };
    });
  }

  async function optional(loader) {
    try {
      return await loader();
    } catch {
      return null;
    }
  }

  async function range(
    profile,
    startDate,
    endDate,
    {
      detailed = false,
      includeRank = true,
      includeRR = true,
      competitiveOnly = false,
    } = {},
  ) {
    const dates = datesInRange(startDate, endDate);
    const matchMode = competitiveOnly ? "competitive" : mode;
    let baseStats, rows;
    if (demoMode) {
      const days = demoDays(dates);
      baseStats = { ...aggregateDays(days), complete: true, demo: true };
      if (!detailed) return baseStats;
      rows = demoRows(days);
      const rr = includeRR
        ? {
            value: rows.length ? rows.reduce((n, r) => n + r.rr, 0) : null,
            matched: rows.length,
            expected: rows.length,
          }
        : null;
      return {
        ...baseStats,
        performance: performanceSummary(rows),
        rank: includeRank ? await rank(profile) : null,
        rr,
        rows,
        recent: rows.slice(0, 3),
      };
    }
    const { all, complete } = await fetchHistory(profile, matchMode, {
      startDate,
    });
    const stats = summarizeRange(
      all,
      profile.puuid,
      startDate,
      endDate,
      timezone,
      matchMode,
    );
    baseStats = { ...stats, complete, demo: false };
    if (!detailed) return baseStats;
    rows = matchRows(
      all,
      profile.puuid,
      startDate,
      endDate,
      timezone,
      matchMode,
    );
    const currentRank = includeRank
      ? await optional(() => rank(profile))
      : null;
    const history =
      includeRR && rows.some((r) => r.queue === "competitive")
        ? await optional(() => ratingHistory(profile))
        : null;
    const { recent, ...rr } = rrSummary(
      rows,
      history,
      complete && !stats.skipped,
    );
    const joined = recent || rows;
    return {
      ...baseStats,
      performance: performanceSummary(rows),
      rank: currentRank,
      rr: includeRR ? rr : null,
      rows: joined,
      recent: joined.slice(0, 3),
    };
  }

  async function recent(profile, limit = 5) {
    if (![5, 10, 20].includes(limit))
      throw new ProviderError("Choose 5, 10 or 20 matches.");
    let rows, complete;
    if (demoMode) {
      const { startDate, endDate } = periodRange("7d", Date.now(), timezone);
      rows = demoRows(demoDays(datesInRange(startDate, endDate)));
      complete = true;
    } else {
      const data = await fetchHistory(profile, mode, { limit });
      rows = matchRows(data.all, profile.puuid, null, null, timezone, mode);
      complete = data.complete;
      if (rows.some((r) => r.queue === "competitive")) {
        const history = await optional(() => ratingHistory(profile));
        rows = rrSummary(rows, history, complete).recent || rows;
      }
    }
    return { rows: rows.slice(0, limit), complete, demo: demoMode, limit };
  }

  const daily = (profile, date, options) => range(profile, date, date, options);
  const forget = (profile) => cache.clear(key(profile));
  return {
    account,
    daily,
    range,
    recent,
    rank,
    ratingHistory,
    profileDetails,
    artwork,
    forget,
  };
}
