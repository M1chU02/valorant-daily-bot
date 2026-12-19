import {
  SlashCommandBuilder,
  PermissionFlagsBits,
  InteractionContextType,
  ApplicationIntegrationType,
} from "discord.js";
import { STAT_PERIODS } from "./stats.js";
import { LEADERBOARD_TYPES } from "./analysis.js";
import { REPORT_CHANNEL_TYPES } from "./guild-setup.js";

function playerCommand(name, description) {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .addStringOption((o) =>
      o
        .setName("player")
        .setDescription(
          "Riot ID (Name#Tag) of a player who enabled sharing; defaults to you",
        )
        .setRequired(false)
        .setMaxLength(45),
    );
}

function periodCommand(name, description, defaultPeriod) {
  return playerCommand(name, description).addStringOption((o) =>
    o
      .setName("period")
      .setDescription("Defaults to " + defaultPeriod)
      .setRequired(false)
      .addChoices(...STAT_PERIODS),
  );
}

export const commands = [
  new SlashCommandBuilder()
    .setName("setup")
    .setDescription("Configure automatic reports for this server")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((o) =>
      o
        .setName("channel")
        .setDescription("Channel for automatic daily reports")
        .addChannelTypes(...REPORT_CHANNEL_TYPES)
        .setRequired(false),
    )
    .addBooleanOption((o) =>
      o
        .setName("disable")
        .setDescription("Turn off automatic reports")
        .setRequired(false),
    ),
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
  periodCommand(
    "stats",
    "Show your match results for a selected period",
    "today",
  ),
  new SlashCommandBuilder()
    .setName("privacy")
    .setDescription(
      "Choose whether others can request your player reports on this server",
    )
    .addBooleanOption((o) =>
      o
        .setName("share")
        .setDescription(
          "Allow server members to look up your Riot ID and match statistics",
        )
        .setRequired(false),
    ),
  new SlashCommandBuilder()
    .setName("unregister")
    .setDescription("Unlink your account and withdraw consent"),
  playerCommand("rank", "Show competitive rank, RR and recent rating changes"),
  playerCommand(
    "matches",
    "Show the latest completed team matches",
  ).addIntegerOption((o) =>
    o
      .setName("limit")
      .setDescription("Number of matches (default 5)")
      .setRequired(false)
      .addChoices(
        { name: "5", value: 5 },
        { name: "10", value: 10 },
        { name: "20", value: 20 },
      ),
  ),
  periodCommand(
    "performance",
    "Show detailed individual performance statistics",
    "last 7 days",
  ),
  periodCommand("agents", "Show performance grouped by agent", "last 7 days"),
  periodCommand("maps", "Show performance grouped by map", "last 7 days"),
  new SlashCommandBuilder()
    .setName("leaderboard")
    .setDescription("Compare consenting players on this Discord server")
    .addStringOption((o) =>
      o
        .setName("type")
        .setDescription("Ranking metric (default current rank)")
        .setRequired(false)
        .addChoices(...LEADERBOARD_TYPES),
    ),
  periodCommand(
    "profile",
    "Show your account and match performance overview",
    "last 7 days",
  ),
].map((c) =>
  c
    .setContexts(InteractionContextType.Guild)
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
    .toJSON(),
);
