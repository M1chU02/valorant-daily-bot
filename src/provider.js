import {
  matchRows,
  performanceSummary,
  parseRank,
  rrSummary,
  createRankIcons,
  demoRows,
} from "./performance.js";
import { createHash } from "node:crypto";
import {
  localDate,
  matchStartedAt,
  summarizeRange,
  datesInRange,
  aggregateDays,
  finalizeStats,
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
  { minIntervalMs = 2200 } = {},
) {
  let queue = Promise.resolve();
  let nextRequestAt = 0;
  let cooldownUntil = 0;
  const rankIcon = createRankIcons(fetcher);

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

  async function range(profile, startDate, endDate, { detailed = false } = {}) {
    const dates = datesInRange(startDate, endDate);
    if (source === "demo") {
      // Consistent demo data: results for a date never change when the period changes.
      const examples = [
        [3, 1],
        [1, 2],
        [0, 0],
        [2, 2],
        [3, 2],
        [4, 2],
        [2, 1],
      ];
      const days = dates.map((date) => {
        const [wins, losses] =
          examples[new Date(date + "T12:00:00Z").getUTCDay()];
        return {
          date,
          ...finalizeStats({ wins, losses, draws: 0, skipped: 0 }),
        };
      });
      const stats = { ...aggregateDays(days), complete: true, demo: true };
      if (!detailed) return stats;
      const rows = demoRows(days);
      const rr = {
        value: rows.length ? rows.reduce((n, r) => n + r.rr, 0) : null,
        matched: rows.length,
        expected: rows.length,
      };
      return {
        ...stats,
        performance: performanceSummary(rows),
        rank: { name: "Diamond 2", rr: 68, tierId: 19, icon: null },
        rr,
        recent: rows.slice(0, 3),
      };
    }

    const size = 10;
    const all = [];
    const seen = new Set();
    let complete = false;
    const base =
      "/valorant/v4/by-puuid/matches/" +
      [profile.region, platform, profile.puuid]
        .map(encodeURIComponent)
        .join("/");
    // Limit pagination to prevent infinite loops and excessive API usage.
    // Fetch additional pages for weekly summaries and yesterday’s results.
    // Up to 12 pages (120 matches), starting with the most recent match.
    for (let page = 0; page < 12; page++) {
      const params = new URLSearchParams({
        size: String(size),
        start: String(page * size),
      });
      if (mode === "competitive") params.set("mode", "competitive");
      let matches;
      try {
        matches = await request(base + "?" + params);
      } catch (error) {
        if (all.length) break; // Partial data is always flagged.
        throw error;
      }
      if (!Array.isArray(matches))
        throw new ProviderError("Unexpected match history format.");
      if (!matches.length) {
        complete = true;
        break;
      }
      let newCount = 0;
      let older = false;
      let invalid = false;
      for (const match of matches) {
        const id = match.metadata?.match_id;
        const startedAt = matchStartedAt(match);
        if (!id || !Number.isFinite(startedAt)) {
          invalid = true;
          continue;
        }
        if (localDate(startedAt, timezone) < startDate) older = true;
        if (seen.has(id)) continue;
        seen.add(id);
        all.push(match);
        newCount++;
      }
      if (invalid) break;
      if (!newCount) break;
      if (older || matches.length < size) {
        complete = true;
        break;
      }
    }
    const stats = summarizeRange(
      all,
      profile.puuid,
      startDate,
      endDate,
      timezone,
      mode,
    );
    const baseStats = { ...stats, complete, demo: false };
    if (!detailed) return baseStats;
    const rows = matchRows(
      all,
      profile.puuid,
      startDate,
      endDate,
      timezone,
      mode,
    );
    const suffix = [profile.region, platform, profile.puuid]
      .map(encodeURIComponent)
      .join("/");
    // Optional RR/rank requests must not prevent a match report from being returned.
    let rank = null;
    let history = null;
    try {
      rank = parseRank(await request("/valorant/v3/by-puuid/mmr/" + suffix));
    } catch {}
    if (rows.some((row) => row.queue === "competitive")) {
      try {
        history = await request("/valorant/v2/by-puuid/mmr-history/" + suffix);
      } catch {}
    }
    if (rank) rank.icon = await rankIcon(rank.tierId, rank.name);
    const { recent, ...rr } = rrSummary(
      rows,
      history,
      complete && !stats.skipped,
    );
    return {
      ...baseStats,
      performance: performanceSummary(rows),
      rank,
      rr,
      recent: (recent || rows).slice(0, 3),
    };
  }

  const daily = (profile, date, options) => range(profile, date, date, options);
  return { account, daily, range };
}
