import { EmbedBuilder } from "discord.js";

export const safeText = (s) => String(s).replace(/[\\`*_~|>\[\]<>@]/g, "\\$&");

const colors = {
  brand: 0xff4655,
  success: 0x31b67a,
  neutral: 0x9299a8,
  warning: 0xf5b545,
};

function brandEmbed(avatarUrl) {
  return new EmbedBuilder().setAuthor({
    name: "VALORANT DAILY",
    ...(avatarUrl ? { iconURL: avatarUrl } : {}),
  });
}

export function statusEmbed({ title, description, tone = "brand", avatarUrl }) {
  return brandEmbed(avatarUrl)
    .setTitle(title)
    .setDescription(description)
    .setColor(colors[tone] ?? colors.brand);
}

function percentage(value) {
  return value === null ? "—" : value.toFixed(1) + "%";
}

function signed(value) {
  return value > 0 ? "+" + value : String(value);
}

function winRateBar(value) {
  if (value === null) return "—";
  const filled = Math.max(0, Math.min(12, Math.round((value / 100) * 12)));
  return (
    "`" +
    "█".repeat(filled) +
    "░".repeat(12 - filled) +
    "`  **" +
    percentage(value) +
    "**"
  );
}

function dailyBreakdown(days, complete) {
  const rows = days.map((day) => {
    const date = day.date.slice(8, 10) + "/" + day.date.slice(5, 7);
    if (!complete && !day.total && !day.skipped)
      return date + "  no confirmed data";
    return [
      date,
      String(day.wins).padStart(3),
      String(day.losses).padStart(3),
      String(day.draws).padStart(3),
      percentage(day.winrate).padStart(7),
    ].join(" ");
  });
  return "```\nDate    W   L   D    WR %\n" + rows.join("\n") + "\n```";
}

function metric(value, digits, suffix = "") {
  return Number.isFinite(value)
    ? "**" + value.toFixed(digits) + suffix + "**"
    : "—";
}

function recentMatches(rows) {
  return rows
    .map((row) => {
      const marker =
        row.result === "win" ? "🟢" : row.result === "loss" ? "🔴" : "⚪";
      const result =
        row.result === "win" ? "W" : row.result === "loss" ? "L" : "D";
      const score =
        row.won !== null && row.lost !== null
          ? row.won + " : " + row.lost
          : "—";
      const kda = [row.kills, row.deaths, row.assists].every(Number.isFinite)
        ? row.kills + "/" + row.deaths + "/" + row.assists
        : "—";
      const rr = Number.isFinite(row.rr) ? " • " + signed(row.rr) + " RR" : "";
      return (
        marker +
        " **" +
        safeText(row.map || "Unknown map") +
        "**  •  **" +
        score +
        "** (" +
        result +
        ")\n" +
        "└ " +
        safeText(row.agent || "Unknown agent") +
        "  •  " +
        kda +
        rr
      );
    })
    .join("\n\n");
}

export function statEmbed(
  profile,
  startDate,
  endDate,
  stats,
  config,
  options = {},
) {
  const isRange = startDate !== endDate;
  const dates = isRange ? startDate + " – " + endDate : startDate;
  const mode =
    config.mode === "competitive" ? "Competitive" : "All team-based modes";
  const balance = stats.wins - stats.losses;
  const result = !stats.complete
    ? "Partial results"
    : !stats.total
      ? "No confirmed matches"
      : balance > 0
        ? "Positive session"
        : balance < 0
          ? "Negative session"
          : "Even session";
  const color = !stats.complete
    ? colors.warning
    : balance > 0
      ? colors.success
      : balance < 0
        ? colors.brand
        : colors.neutral;
  const period =
    options.periodLabel || (isRange ? "Last 7 days" : "Daily report");
  const detailed = Boolean(stats.performance);
  const rank = stats.rank;
  const rankLine = detailed
    ? "\n**Current rank:** " +
      (rank
        ? safeText(rank.name) +
          (Number.isFinite(rank.rr) ? "  •  " + rank.rr + " RR" : "")
        : "Unavailable")
    : "";
  const embed = brandEmbed(options.avatarUrl)
    .setTitle(safeText(profile.name) + "#" + safeText(profile.tag))
    .setColor(color)
    .setDescription(
      "**" +
        period +
        "  •  " +
        mode +
        "**\n" +
        dates +
        rankLine +
        "\n" +
        (stats.demo ? "**DEMO**  •  Sample data\n" : "") +
        "\n" +
        result,
    )
    .setFooter({
      text:
        (stats.demo
          ? "DEMO • sample data"
          : "HenrikDev API • match start dates") +
        " • " +
        config.timezone,
    })
    .setTimestamp();

  if (detailed) {
    embed.setAuthor({
      name: "VALORANT DAILY • PLAYER PERFORMANCE",
      ...(options.avatarUrl ? { iconURL: options.avatarUrl } : {}),
    });
    if (rank?.icon) embed.setThumbnail(rank.icon);
    const rr = stats.rr;
    const rrValue = Number.isFinite(rr?.value)
      ? "**" + signed(rr.value) + " RR**"
      : rr?.expected
        ? "— (" + rr.matched + "/" + rr.expected + " matches)"
        : "—";
    const record =
      stats.wins +
      "W / " +
      stats.losses +
      "L" +
      (stats.draws ? " / " + stats.draws + "D" : "");
    embed.addFields(
      { name: "Record", value: "**" + record + "**", inline: true },
      { name: "RR change", value: rrValue, inline: true },
      { name: "Win rate", value: metric(stats.winrate, 1, "%"), inline: true },
      {
        name: "K/D ratio",
        value: metric(stats.performance.kd, 2),
        inline: true,
      },
      {
        name: "Avg. ACS",
        value: metric(stats.performance.acs, 0),
        inline: true,
      },
      {
        name: "Headshots",
        value: metric(stats.performance.hs, 1, "%"),
        inline: true,
      },
    );
    if (stats.recent?.length)
      embed.addFields({
        name: "Recent matches (selected period)",
        value: recentMatches(stats.recent),
      });
    if (
      stats.total &&
      (!rank ||
        [
          stats.performance.kd,
          stats.performance.acs,
          stats.performance.hs,
        ].some((v) => !Number.isFinite(v)) ||
        (rr?.expected && !Number.isFinite(rr.value)))
    ) {
      embed.addFields({
        name: "Data availability",
        value:
          "A dash means unavailable or undefined. RR is shown only when every ranked match is matched to a rating update.",
      });
    }
  } else {
    embed.addFields(
      { name: "🟢 Wins", value: "**" + stats.wins + "**", inline: true },
      { name: "🔴 Losses", value: "**" + stats.losses + "**", inline: true },
      { name: "⚪ Draws", value: "**" + stats.draws + "**", inline: true },
      { name: "Total matches", value: String(stats.total), inline: true },
      {
        name: "Match balance",
        value: "**" + signed(balance) + "**",
        inline: true,
      },
      { name: "Win rate", value: winRateBar(stats.winrate) },
    );
    if (options.renewConsent)
      embed.addFields({
        name: "New performance report",
        value:
          "Use /register once to enable detailed match statistics and rank/RR sharing. Your linked account is preserved.",
      });
  }

  // Incomplete data must never be treated as a confirmed zero-match day.
  if (!stats.complete) {
    embed.addFields({
      name: "⚠️ Warning",
      value:
        "Match history may be incomplete. All totals and rates reflect retrieved matches only.",
    });
  }
  if (stats.skipped) {
    embed.addFields({
      name: "Skipped matches",
      value:
        String(stats.skipped) +
        " • No clear outcome or a mode without team results.",
    });
  }
  if (!stats.total && stats.complete && !stats.skipped) {
    embed.addFields({
      name: "No matches",
      value: "No matching games were played during this period.",
    });
  }
  if (isRange && stats.days?.length) {
    embed.addFields({
      name: stats.complete ? "Daily breakdown" : "Retrieved results by day",
      value: dailyBreakdown(stats.days, stats.complete),
    });
  }
  return embed;
}
