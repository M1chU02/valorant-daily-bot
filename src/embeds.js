import { EmbedBuilder } from "discord.js";

export const safeText = (s) => String(s).replace(/[\\`*_~|>\[\]<>@]/g, "\\$&");

export function statEmbed(profile, startDate, endDate, stats, config) {
  const isRange = startDate !== endDate;
  const dates = isRange ? startDate + " – " + endDate : startDate;
  const embed = new EmbedBuilder()
    .setTitle(safeText(profile.name) + "#" + safeText(profile.tag))
    .setColor(
      stats.wins > stats.losses
        ? 0x31b67a
        : stats.losses > stats.wins
          ? 0xe14c61
          : 0x9299a8,
    )
    .setDescription(
      "Match summary • " +
        dates +
        "\n" +
        (config.mode === "competitive"
          ? "Competitive"
          : "All team-based modes"),
    )
    .addFields(
      { name: "Wins", value: "🟢 " + stats.wins, inline: true },
      { name: "Losses", value: "🔴 " + stats.losses, inline: true },
      { name: "Draws", value: String(stats.draws), inline: true },
      { name: "Total matches", value: String(stats.total), inline: true },
      {
        name: "Win rate",
        value: stats.winrate === null ? "—" : stats.winrate.toFixed(1) + "%",
        inline: true,
      },
    )
    .setFooter({
      text:
        (stats.demo
          ? "DEMO • sample data"
          : "HenrikDev API • dates based on match start time") +
        " • " +
        config.timezone,
    });
  if (!stats.complete)
    embed.addFields({
      name: "Warning",
      value:
        "Match history may be incomplete. Only retrieved matches are shown.",
    });
  if (stats.skipped)
    embed.addFields({
      name: "Skipped matches",
      value:
        String(stats.skipped) +
        " • No clear outcome or a mode without team results.",
    });
  if (!stats.total && stats.complete && !stats.skipped)
    embed.addFields({
      name: "No matches",
      value: "No matching games were played during this period.",
    });
  if (isRange && stats.days?.length) {
    const rows = stats.days.map((day) => {
      const date = day.date.slice(8, 10) + "." + day.date.slice(5, 7);
      if (!stats.complete && !day.total && !day.skipped)
        return date + "  |  no confirmed data";
      const count =
        "🟢 " + day.wins + "   🔴 " + day.losses + "   ⚪ " + day.draws;
      return date + "  |  " + count;
    });
    embed.addFields({
      name: stats.complete
        ? "Daily breakdown (W / L / D)"
        : "Retrieved results by day (W / L / D)",
      value: rows.join("\n"),
    });
  }
  return embed;
}
