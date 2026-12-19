import { REST, Routes } from "discord.js";
import { commands } from "./command-definitions.js";
import { config, validateConfig } from "./config.js";

validateConfig({ commandsOnly: true });

const rest = new REST({ version: "10" }).setToken(config.token);
await rest.put(Routes.applicationCommands(config.clientId), { body: commands });
console.log(
  "Global slash commands registered. They will be available on every installed server.",
);

// Remove the old guild-specific copies once global registration succeeds.
// Keeping the original guild ID in .env allows a safe upgrade from v0.6.
if (config.legacyGuildId) {
  await rest.put(
    Routes.applicationGuildCommands(config.clientId, config.legacyGuildId),
    { body: [] },
  );
  console.log("Legacy guild-specific commands removed.");
}
