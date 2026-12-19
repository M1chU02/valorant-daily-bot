import { ChannelType, PermissionFlagsBits } from "discord.js";

export const REPORT_CHANNEL_TYPES = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
];
export const REPORT_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
];

export function canSendReports(channel, guildId, botMember) {
  return Boolean(
    channel &&
    botMember &&
    channel.guildId === guildId &&
    REPORT_CHANNEL_TYPES.includes(channel.type) &&
    channel.isSendable?.() &&
    channel.permissionsFor(botMember)?.has(REPORT_PERMISSIONS),
  );
}

export function canManageSetup(permissions) {
  return Boolean(permissions?.has(PermissionFlagsBits.ManageGuild));
}

// This function receives only the current guild's storage.
export async function configureReports({
  store,
  guild,
  channel,
  disable,
  botMember,
}) {
  if (disable && channel)
    return {
      title: "Choose one setting",
      description: "Select a channel or use disable:True, not both.",
      tone: "warning",
    };
  if (disable) {
    store.setChannel(null);
    return {
      title: "Automatic reports disabled",
      description:
        "Linked accounts and previous report records are preserved. Run /setup channel to enable reports again.",
      tone: "neutral",
    };
  }
  if (!channel) {
    const current = store.channel();
    return {
      title: "Server report settings",
      description: current
        ? "Automatic reports are sent to <#" +
          current +
          ">. Use /setup channel to change the destination, or /setup disable:True to turn them off."
        : "Automatic reports are disabled. Use /setup channel and select a text channel to enable them.",
      tone: "brand",
    };
  }
  if (!canSendReports(channel, guild.id, botMember)) {
    return {
      title: "Channel unavailable",
      description:
        "Choose a text or announcement channel on this server where the bot can View Channel, Send Messages and Embed Links.",
      tone: "warning",
    };
  }
  store.setChannel(channel.id);
  return {
    title: "Report channel saved",
    description:
      "Daily reports will be sent to <#" +
      channel.id +
      ">. You can change this anytime with /setup.",
    tone: "success",
  };
}
