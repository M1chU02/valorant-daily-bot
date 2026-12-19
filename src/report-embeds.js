import { EmbedBuilder } from "discord.js";
import { safeText } from "./embeds.js";
import { groupStats, hitDistribution, LEADERBOARD_TYPES } from "./analysis.js";

const brand = 0xff4655,
  green = 0x31b67a,
  neutral = 0x9299a8,
  warning = 0xf5b545;
const number = (n, d = 0, suffix = "") =>
  Number.isFinite(n) ? n.toFixed(d) + suffix : "—";
const strong = (n, d = 0, suffix = "") =>
  Number.isFinite(n) ? "**" + number(n, d, suffix) + "**" : "—";
const signed = (n) => (Number.isFinite(n) ? (n > 0 ? "+" : "") + n : "—");
const riot = (p) => safeText(p.name) + "#" + safeText(p.tag);
const modeLabel = (c) =>
  c.mode === "competitive" ? "Competitive" : "All team-based modes";
const record = (d) =>
  d.wins + "W / " + d.losses + "L" + (d.draws ? " / " + d.draws + "D" : "");
const ratioBar = (v, segments = 12) =>
  Number.isFinite(v)
    ? "`" +
      "█".repeat(
        Math.max(0, Math.min(segments, Math.round((v * segments) / 100))),
      ) +
      "░".repeat(
        segments -
          Math.max(0, Math.min(segments, Math.round((v * segments) / 100))),
      ) +
      "`"
    : "—";
const field = (name, value, inline = true) => ({ name, value, inline });
const rankText = (rank) =>
  rank
    ? safeText(rank.name) +
      (Number.isFinite(rank.rr) ? " • " + rank.rr + " RR" : "")
    : "Unavailable";
const balanceColor = (d) =>
  !d.complete
    ? warning
    : d.wins > d.losses
      ? green
      : d.losses > d.wins
        ? brand
        : neutral;

function base(
  title,
  profile,
  config,
  options = {},
  demo = config.source === "demo",
) {
  return new EmbedBuilder()
    .setAuthor({
      name: "VALORANT DAILY • " + title.toUpperCase(),
      ...(options.avatarUrl ? { iconURL: options.avatarUrl } : {}),
    })
    .setTitle(profile ? riot(profile) : "Server leaderboard")
    .setColor(brand)
    .setFooter({
      text:
        (demo ? "DEMO • sample data" : "HenrikDev API") +
        " • " +
        config.timezone,
    })
    .setTimestamp();
}

function selectedPeriod(options, config, stats) {
  const dates =
    options.startDate === options.endDate
      ? options.startDate
      : options.startDate + " – " + options.endDate;
  return (
    "**" +
    modeLabel(config) +
    " • " +
    (options.periodLabel || "Selected period") +
    "**\n" +
    dates +
    "\n" +
    stats.total +
    " completed matches" +
    (!stats.complete ? " • Partial results" : "")
  );
}
function dataWarning(embed, stats) {
  if (!stats.complete || stats.skipped)
    embed.addFields(
      field(
        "⚠️ Data coverage",
        "Retrieved matches only." +
          (stats.skipped
            ? " " + stats.skipped + " match(es) had no confirmed team outcome."
            : "") +
          (!stats.complete ? " History may be incomplete." : ""),
        false,
      ),
    );
  if (!stats.total)
    embed.addFields(
      field(
        "No matches",
        stats.complete && !stats.skipped
          ? "No completed matching games in this period."
          : "No confirmed results available.",
        false,
      ),
    );
  return embed;
}

export function rankEmbed(profile, rank, history, today, config, options = {}) {
  const e = base("Competitive rank", profile, config, options)
    .setColor(Number.isFinite(rank?.rr) ? green : neutral)
    .setDescription(
      "**" +
        rankText(rank) +
        "**\nCurrent competitive rank • " +
        config.platform.toUpperCase(),
    );
  if (rank?.icon) e.setThumbnail(rank.icon);
  if (
    rank &&
    Number.isFinite(rank.rr) &&
    rank.tierId >= 3 &&
    rank.tierId <= 23 &&
    rank.rr <= 100
  ) {
    // Immortal and Radiant have different regional thresholds. Do not invent 100-RR targets.
    e.addFields(
      field(
        "Rating progress",
        ratioBar(rank.rr) +
          "  **" +
          rank.rr +
          " / 100 RR**\n" +
          (100 - rank.rr) +
          " RR to the tier threshold",
        false,
      ),
    );
  }
  e.addFields(
    field(
      "Last match",
      Number.isFinite(rank?.lastChange)
        ? "**" + signed(rank.lastChange) + " RR**"
        : "—",
    ),
    field("Peak rank", rank?.peak ? safeText(rank.peak) : "—"),
    field(
      "Today",
      Number.isFinite(today?.rr?.value)
        ? "**" + signed(today.rr.value) + " RR**"
        : "—",
    ),
  );
  if (history?.length)
    e.addFields(
      field(
        "Last 5 rating changes (oldest → newest)",
        history
          .slice(0, 5)
          .reverse()
          .map(
            (h) =>
              (h.last_change > 0 ? "🟢 " : h.last_change < 0 ? "🔴 " : "⚪ ") +
              signed(h.last_change) +
              " RR",
          )
          .join("   "),
        false,
      ),
    );
  if (
    !rank ||
    !history?.length ||
    (today?.rr?.expected && !Number.isFinite(today?.rr?.value))
  ) {
    e.addFields(
      field(
        "Data availability",
        "Unavailable values are shown as —. RR changes may arrive after the match.",
        false,
      ),
    );
  }
  return e;
}

export function matchesEmbeds(profile, data, config, options = {}) {
  const rows = data.rows.slice(0, data.limit);
  const pages = Math.max(1, Math.ceil(rows.length / 5));
  const result = [];
  for (let page = 0; page < pages; page++) {
    const e = base(
      "Match history",
      profile,
      config,
      options,
      data.demo,
    ).setDescription(
      "**" +
        modeLabel(config) +
        " • Last " +
        data.limit +
        " matches**\nShowing " +
        rows.length +
        " confirmed match(es) • Page " +
        (page + 1) +
        "/" +
        pages +
        (!data.complete ? "\n⚠️ History may be incomplete." : ""),
    );
    for (const row of rows.slice(page * 5, page * 5 + 5)) {
      const mark =
        row.result === "win" ? "🟢 W" : row.result === "loss" ? "🔴 L" : "⚪ D";
      const score =
        Number.isFinite(row.won) && Number.isFinite(row.lost)
          ? row.won + " : " + row.lost
          : "—";
      const kda = [row.kills, row.deaths, row.assists].every(Number.isFinite)
        ? row.kills + "/" + row.deaths + "/" + row.assists
        : "—";
      const hhmm = new Intl.DateTimeFormat("en-GB", {
        timeZone: config.timezone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(row.time);
      e.addFields(
        field(
          mark + " • " + safeText(row.map || "Unknown map") + " • " + score,
          safeText(row.agent || "Unknown agent") +
            " • **" +
            kda +
            "**" +
            (row.queue === "competitive"
              ? " • " +
                (Number.isFinite(row.rr)
                  ? signed(row.rr) + " RR"
                  : "RR unavailable")
              : "") +
            "\n" +
            row.date +
            " " +
            hhmm,
          false,
        ),
      );
    }
    if (!rows.length)
      e.addFields(
        field(
          "No confirmed matches",
          "No matching results were retrieved.",
          false,
        ),
      );
    result.push(e);
  }
  return result;
}

export function performanceEmbed(profile, data, config, options = {}) {
  const e = base("Performance report", profile, config, options, data.demo)
    .setColor(balanceColor(data))
    .setDescription(selectedPeriod(options, config, data));
  const p = data.performance;
  e.addFields(
    field("Kills", strong(p.kills)),
    field("Deaths", strong(p.deaths)),
    field("Assists", strong(p.assists)),
    field("K/D ratio", strong(p.kd, 2)),
    field("Avg. ACS", strong(p.acs)),
    field("Avg. ADR", strong(p.adr)),
  );
  const hits = hitDistribution(data.rows);
  const parts = hits
    ? ["Head", "Body", "Legs"]
        .map((name, i) => name + " **" + number(hits[i], 1, "%") + "**")
        .join("  •  ")
    : "—";
  e.addFields(
    field(
      "Hit distribution",
      parts + (hits ? "\n" + ratioBar(hits[0]) + "  Headshots" : ""),
      false,
    ),
  );
  e.addFields(
    field("Rounds played", strong(p.rounds)),
    field("Record", "**" + record(data) + "**"),
    field("Win rate", strong(data.winrate, 1, "%")),
  );
  return dataWarning(e, data);
}

function bestMap(groups) {
  return groups
    .filter((g) => g.name !== "Unknown" && g.total >= 2)
    .sort(
      (a, b) =>
        b.winrate - a.winrate ||
        b.total - a.total ||
        a.name.localeCompare(b.name),
    )[0];
}

export function groupedEmbeds(
  profile,
  data,
  key,
  config,
  options = {},
  art = null,
) {
  const groups = groupStats(data.rows, key);
  const visible = groups.slice(0, 20);
  const e = base(
    key === "agent" ? "Agent statistics" : "Map statistics",
    profile,
    config,
    options,
    data.demo,
  )
    .setDescription(
      selectedPeriod(options, config, data) + "\nSorted by matches played",
    )
    .setColor(balanceColor(data));
  if (art) e.setThumbnail(art);
  visible.forEach((g) =>
    e.addFields(
      field(
        safeText(g.name) +
          " • " +
          g.total +
          " match" +
          (g.total === 1 ? "" : "es"),
        "**" +
          record(g) +
          "**  •  " +
          number(g.winrate, 1, "%") +
          " win rate\n" +
          ratioBar(g.winrate) +
          "  •  " +
          number(g.kd, 2) +
          " K/D • " +
          number(g.acs, 0) +
          " ACS",
        false,
      ),
    ),
  );
  if (groups.length > visible.length)
    e.addFields(
      field(
        "Additional groups",
        String(groups.length - visible.length) + " not displayed.",
        false,
      ),
    );
  if (key === "map" && groups.length) {
    const best = bestMap(groups);
    const lowest = groups
      .filter((g) => g.total >= 2 && g.name !== "Unknown")
      .sort(
        (a, b) =>
          a.winrate - b.winrate ||
          b.total - a.total ||
          a.name.localeCompare(b.name),
      )[0];
    e.addFields(
      field(
        "Best map (2+ matches)",
        best ? safeText(best.name) + " • " + number(best.winrate, 1, "%") : "—",
      ),
      field(
        "Lowest win rate (2+)",
        lowest
          ? safeText(lowest.name) + " • " + number(lowest.winrate, 1, "%")
          : "—",
      ),
    );
  }
  return dataWarning(e, data);
}

export function profileEmbed(profile, details, data, config, options = {}) {
  const e = base("Player profile", profile, config, options, data.demo)
    .setColor(balanceColor(data))
    .setDescription(
      "**" +
        profile.region.toUpperCase() +
        " • " +
        config.platform.toUpperCase() +
        " • Level " +
        number(details?.level) +
        "**\n" +
        "**" +
        rankText(data.rank) +
        "**\n\n" +
        selectedPeriod(options, config, data),
    );
  if (data.rank?.icon) e.setThumbnail(data.rank.icon);
  e.addFields(
    field("Matches", strong(data.total)),
    field("Win rate", strong(data.winrate, 1, "%")),
    field("K/D ratio", strong(data.performance.kd, 2)),
    field("Record", "**" + record(data) + "**"),
    field("Avg. ACS", strong(data.performance.acs)),
    field(
      "RR change",
      Number.isFinite(data.rr?.value)
        ? "**" + signed(data.rr.value) + " RR**"
        : "—",
    ),
  );
  const agent = groupStats(data.rows, "agent").find(
    (g) => g.name !== "Unknown",
  );
  const map = bestMap(groupStats(data.rows, "map"));
  e.addFields(
    field(
      "Most played agent",
      agent
        ? "**" +
            safeText(agent.name) +
            "** • " +
            agent.total +
            " matches\n" +
            number(agent.winrate, 1, "%") +
            " win rate"
        : "—",
      false,
    ),
    field(
      "Best map (2+ matches)",
      map
        ? "**" +
            safeText(map.name) +
            "** • " +
            map.total +
            " matches\n" +
            number(map.winrate, 1, "%") +
            " win rate"
        : "—",
      false,
    ),
  );
  return dataWarning(e, data);
}

export function leaderboardEmbed(data, type, config, options = {}) {
  const label =
    LEADERBOARD_TYPES.find((t) => t.value === type)?.name || "Current rank";
  const e = base("Server leaderboard", null, config, options)
    .setColor(data.limited || data.failed ? warning : brand)
    .setDescription(
      "**" +
        label +
        " • Competitive • " +
        config.platform.toUpperCase() +
        "**\n" +
        (type === "rank"
          ? "Current competitive ratings"
          : options.startDate + " – " + options.endDate) +
        "\n" +
        data.entries.length +
        " ranked / " +
        data.opted +
        " opted-in players",
    );
  const rows = data.entries.slice(0, 20);
  for (const p of rows) {
    const value =
      type === "rank"
        ? rankText(p.rank)
        : type === "weekly-rr"
          ? signed(p.value) + " RR"
          : type === "weekly-kd"
            ? number(p.value, 2) + " K/D"
            : p.value + " wins";
    e.addFields(
      field(
        p.position + ". " + riot(p),
        "**" +
          value +
          "**" +
          (type !== "rank" ? " • " + p.matches + " matches" : ""),
        false,
      ),
    );
  }
  if (!rows.length)
    e.addFields(
      field(
        "No eligible results",
        "Use /register and select the leaderboard option to participate. Empty or unavailable data is not ranked as zero.",
        false,
      ),
    );
  if (data.failed || data.limited || data.processed < data.opted)
    e.addFields(
      field(
        "⚠️ Coverage",
        "Processed " +
          data.processed +
          "/" +
          data.opted +
          " opted-in profiles. " +
          data.failed +
          " unavailable. Results may be partial.",
        false,
      ),
    );
  return e;
}
