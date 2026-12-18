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
        "\n" +
        (stats.demo ? "**DEMO**  •  Sample data\n" : "") +
        "\n" +
        result,
    )
    .addFields(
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
