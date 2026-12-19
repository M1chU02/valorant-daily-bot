import test from "node:test";
import assert from "node:assert/strict";
import { commands } from "../src/command-definitions.js";
import { statEmbed, statusEmbed } from "../src/embeds.js";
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
  assert.equal(stats.options.length, 2);
  assert.equal(stats.options[0].name, "player");
  assert.equal(stats.options[1].name, "period");
  assert.equal(stats.options[1].required, false);
  assert.deepEqual(
    stats.options[1].choices.map((c) => c.value),
    ["today", "yesterday", "7d"],
  );
  assert.deepEqual(
    stats.options[1].choices.map((c) => c.name),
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
  assert.equal(breakdown.value.split("\n").length, 10);
  assert.match(breakdown.value, /15\/12\s+0\s+0\s+0/);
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
  assert.ok(embed.fields.find((f) => f.name.includes("Warning")));
  assert.ok(
    embed.fields
      .find((f) => f.name.startsWith("Retrieved results"))
      .value.includes("no confirmed data"),
  );
});

test("Discord embed: balanced, winning, losing and incomplete sessions", () => {
  const cases = [
    {
      wins: 3,
      losses: 1,
      draws: 0,
      total: 4,
      winrate: 75,
      complete: true,
      color: 0x31b67a,
      balance: "+2",
    },
    {
      wins: 1,
      losses: 3,
      draws: 0,
      total: 4,
      winrate: 25,
      complete: true,
      color: 0xff4655,
      balance: "-2",
    },
    {
      wins: 1,
      losses: 1,
      draws: 0,
      total: 2,
      winrate: 50,
      complete: true,
      color: 0x9299a8,
      balance: "0",
    },
    {
      wins: 3,
      losses: 0,
      draws: 0,
      total: 3,
      winrate: 100,
      complete: false,
      color: 0xf5b545,
      balance: "+3",
    },
  ];
  for (const stats of cases) {
    const embed = statEmbed(
      profile,
      "2026-12-18",
      "2026-12-18",
      stats,
      config,
      {
        avatarUrl: "https://example.com/avatar.png",
        periodLabel: "Today",
      },
    ).toJSON();
    assert.equal(embed.color, stats.color);
    assert.equal(embed.author.name, "VALORANT DAILY");
    assert.equal(embed.author.icon_url, "https://example.com/avatar.png");
    assert.equal(
      embed.fields.find((f) => f.name === "Match balance").value,
      "**" + stats.balance + "**",
    );
    const bar = embed.fields.find((f) => f.name === "Win rate").value;
    assert.equal([...bar].filter((c) => c === "█" || c === "░").length, 12);
    assert.equal(
      [...bar].filter((c) => c === "█").length,
      Math.round((stats.winrate / 100) * 12),
    );
    assert.equal(
      embed.description.includes("Partial results"),
      !stats.complete,
    );
    assert.ok(embed.timestamp);
  }
});

test("Discord embed: empty history shows no win rate, not a 0% result", () => {
  const stats = {
    wins: 0,
    losses: 0,
    draws: 0,
    total: 0,
    skipped: 0,
    winrate: null,
    complete: true,
  };
  const embed = statEmbed(
    profile,
    "2026-12-18",
    "2026-12-18",
    stats,
    config,
  ).toJSON();
  assert.equal(embed.fields.find((f) => f.name === "Win rate").value, "—");
  assert.ok(embed.fields.find((f) => f.name === "No matches"));
  const losing = statEmbed(
    profile,
    "2026-12-18",
    "2026-12-18",
    { ...stats, total: 1, losses: 1, winrate: 0 },
    config,
  ).toJSON();
  assert.match(
    losing.fields.find((f) => f.name === "Win rate").value,
    /░{12}.*0.0%/,
  );
});

test("Discord embed: branded notices serialize with the requested tone", () => {
  const embed = statusEmbed({
    title: "Account linked",
    description: "Your profile is ready.",
    tone: "success",
  }).toJSON();
  assert.equal(embed.author.name, "VALORANT DAILY");
  assert.equal(embed.color, 0x31b67a);
  assert.equal(embed.title, "Account linked");
  assert.equal(embed.description, "Your profile is ready.");
});
