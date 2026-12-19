import { periodRange, STAT_PERIODS } from "./stats.js";
import { statEmbed } from "./embeds.js";
import {
  rankEmbed,
  matchesEmbeds,
  performanceEmbed,
  groupedEmbeds,
  profileEmbed,
} from "./report-embeds.js";
import { groupStats } from "./analysis.js";

export const REPORT_COMMANDS = [
  "stats",
  "rank",
  "matches",
  "performance",
  "agents",
  "maps",
  "profile",
  "leaderboard",
];
export const PERIOD_COMMANDS = [
  "stats",
  "performance",
  "agents",
  "maps",
  "profile",
];
const optional = async (loader) => {
  try {
    return await loader();
  } catch {
    return null;
  }
};

export function periodOptions(period, now, config, options = {}) {
  const { startDate, endDate } = periodRange(period, now, config.timezone);
  return {
    ...options,
    startDate,
    endDate,
    periodLabel: STAT_PERIODS.find((p) => p.value === period)?.name,
  };
}

export async function renderPlayerReport({
  command,
  profile,
  provider,
  config,
  period,
  limit,
  now = Date.now(),
  options = {},
}) {
  const selected = periodOptions(
    period || (command === "stats" ? "today" : "7d"),
    now,
    config,
    options,
  );
  const { startDate, endDate } = selected;
  if (command === "stats") {
    const stats = await provider.range(profile, startDate, endDate, {
      detailed: profile.consent_version >= 2,
    });
    return [
      statEmbed(profile, startDate, endDate, stats, config, {
        ...selected,
        renewConsent: profile.consent_version < 2,
      }),
    ];
  }
  if (command === "rank") {
    const current = await optional(() => provider.rank(profile));
    const history = await optional(() => provider.ratingHistory(profile));
    const day = periodOptions("today", now, config);
    const today = await optional(() =>
      provider.range(profile, day.startDate, day.endDate, {
        detailed: true,
        includeRank: false,
        competitiveOnly: true,
      }),
    );
    return [rankEmbed(profile, current, history, today, config, options)];
  }
  if (command === "matches")
    return matchesEmbeds(
      profile,
      await provider.recent(profile, limit || 5),
      config,
      options,
    );
  if (["performance", "agents", "maps", "profile"].includes(command)) {
    const full = command === "profile";
    const stats = await provider.range(profile, startDate, endDate, {
      detailed: true,
      includeRank: full,
      includeRR: full,
    });
    if (command === "performance")
      return [performanceEmbed(profile, stats, config, selected)];
    if (command === "profile") {
      const details = await optional(() => provider.profileDetails(profile));
      return [profileEmbed(profile, details, stats, config, selected)];
    }
    const key = command === "agents" ? "agent" : "map";
    const first = groupStats(stats.rows, key).find((g) => g.name !== "Unknown");
    const art =
      stats.demo || !first
        ? null
        : await optional(() => provider.artwork[key](first.name));
    return [groupedEmbeds(profile, stats, key, config, selected, art)];
  }
  throw new Error("Unsupported report command.");
}
