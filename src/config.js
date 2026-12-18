const e = process.env;
export const config = {
  token: e.DISCORD_TOKEN,
  clientId: e.DISCORD_CLIENT_ID,
  guildId: e.DISCORD_GUILD_ID,
  source: e.DATA_SOURCE || "demo",
  apiKey: e.HENRIK_API_KEY,
  mode: e.MATCH_MODE || "competitive",
  platform: e.PLATFORM || "pc",
  timezone: e.TZ_NAME || "Europe/Warsaw",
  channelId: e.STATS_CHANNEL_ID || "",
  dbPath: e.DB_PATH || "./data/bot.sqlite",
};

export function validateConfig({ commandsOnly = false } = {}) {
  for (const [key, value] of Object.entries({
    DISCORD_TOKEN: config.token,
    DISCORD_CLIENT_ID: config.clientId,
    DISCORD_GUILD_ID: config.guildId,
  })) {
    if (!value) throw new Error("Missing " + key + " in .env");
  }
  if (commandsOnly) return;
  if (!["demo", "henrik"].includes(config.source))
    throw new Error("Invalid DATA_SOURCE");
  if (config.source === "henrik" && !config.apiKey)
    throw new Error("Missing HENRIK_API_KEY");
  if (!["competitive", "all"].includes(config.mode))
    throw new Error("MATCH_MODE must be competitive or all");
  if (!["pc", "console"].includes(config.platform))
    throw new Error("PLATFORM must be pc or console");
  new Intl.DateTimeFormat("en-US", { timeZone: config.timezone }).format();
}
