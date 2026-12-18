import { SlashCommandBuilder } from "discord.js";
import { STAT_PERIODS } from "./stats.js";

export const commands = [
  new SlashCommandBuilder()
    .setName("register")
    .setDescription("Link your own Riot account to Discord")
    .addStringOption((o) =>
      o
        .setName("nickname")
        .setDescription("Your Riot player name")
        .setRequired(true)
        .setMaxLength(32),
    )
    .addStringOption((o) =>
      o
        .setName("tag")
        .setDescription("Your Riot tag, e.g. #EUW")
        .setRequired(true)
        .setMaxLength(13),
    ),
  new SlashCommandBuilder()
    .setName("stats")
    .setDescription("Show your match results for a selected period")
    .addStringOption((o) =>
      o
        .setName("period")
        .setDescription("Defaults to today")
        .setRequired(false)
        .addChoices(...STAT_PERIODS),
    ),
  new SlashCommandBuilder()
    .setName("unregister")
    .setDescription("Unlink your account and withdraw consent"),
].map((c) => c.toJSON());
