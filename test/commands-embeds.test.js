import test from "node:test";
import assert from "node:assert/strict";
import { commands } from "../src/command-definitions.js";
import { statEmbed } from "../src/embeds.js";
import { createProvider } from "../src/provider.js";

const config = {
  source: "demo",
  mode: "competitive",
  timezone: "Europe/Warsaw",
  platform: "pc",
};
const profile = { puuid: "p", region: "eu", name: "Test", tag: "EUW" };

test("Discord: /stats supports three optional period choices", () => {
  const stats = commands.find((c) => c.name === "stats");
  assert.equal(stats.options.length, 1);
  assert.equal(stats.options[0].name, "period");
  assert.equal(stats.options[0].required, false);
  assert.deepEqual(
    stats.options[0].choices.map((c) => c.value),
    ["today", "yesterday", "7d"],
  );
  assert.deepEqual(
    stats.options[0].choices.map((c) => c.name),
    ["Today", "Yesterday", "Last 7 days"],
  );
  const register = commands.find((c) => c.name === "register");
  assert.deepEqual(
    register.options.map((o) => o.name),
    ["nickname", "tag"],
  );
  assert.ok(commands.some((c) => c.name === "unregister"));
});

test("Discord embed: date range, total, seven separate days, and DEMO label", async () => {
  const provider = createProvider(config);
  const stats = await provider.range(profile, "2026-12-12", "2026-12-18");
  const weekly = statEmbed(
    profile,
    "2026-12-12",
    "2026-12-18",
    stats,
    config,
  ).toJSON();
  assert.ok(weekly.description.includes("2026-12-12 – 2026-12-18"));
  assert.equal(
    weekly.fields.find((f) => f.name === "Total matches").value,
    "25",
  );
  const breakdown = weekly.fields.find((f) =>
    f.name.includes("Daily breakdown"),
  );
  assert.equal(breakdown.value.split("\n").length, 7);
  assert.ok(breakdown.value.includes("15.12  |  🟢 0   🔴 0"));
  assert.ok(weekly.footer.text.includes("DEMO"));
  const daily = statEmbed(
    profile,
    "2026-12-18",
    "2026-12-18",
    await provider.daily(profile, "2026-12-18"),
    config,
  ).toJSON();
  assert.ok(!daily.fields.some((f) => f.name.includes("Daily breakdown")));
});

test("Discord embed: no retrieved matches does not imply zero matches when history is incomplete", async () => {
  const provider = createProvider(config);
  const stats = await provider.range(profile, "2026-12-12", "2026-12-18");
  const embed = statEmbed(
    profile,
    "2026-12-12",
    "2026-12-18",
    { ...stats, complete: false },
    config,
  ).toJSON();
  assert.ok(embed.fields.find((f) => f.name === "Warning"));
  assert.ok(
    embed.fields
      .find((f) => f.name.startsWith("Retrieved results"))
      .value.includes("no confirmed data"),
  );
});
