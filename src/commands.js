import { REST, Routes } from "discord.js";
import { commands } from "./command-definitions.js";
import { config, validateConfig } from "./config.js";

validateConfig({ commandsOnly: true });

const rest = new REST({ version: "10" }).setToken(config.token);
await rest.put(
  Routes.applicationGuildCommands(config.clientId, config.guildId),
  { body: commands },
);
console.log("Slash commands registered on the Discord server.");
