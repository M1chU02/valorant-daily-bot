import test from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";

test("Account linking, re-registration, and withdrawal of consent", () => {
  const db = openDb(":memory:");
  const profile = { puuid: "p", name: "Nick", tag: "EUW", region: "eu" };
  try {
    assert.equal(db.get("123", "demo"), undefined);
    db.register("123", profile, "demo");
    assert.equal(db.get("123", "demo").name, "Nick");
    assert.equal(db.get("123", "henrik"), undefined);
    assert.equal(db.owner("p").discord_id, "123");
    assert.throws(() => db.register("456", profile, "demo"));
    db.markSent("2026-12-18", "123");
    assert.equal(db.sent("2026-12-18", "123"), true);
    db.register("123", { ...profile, name: "New" }, "demo");
    assert.equal(db.sent("2026-12-18", "123"), true);
    db.register("123", { ...profile, puuid: "q" }, "demo");
    assert.equal(db.sent("2026-12-18", "123"), false);
    assert.equal(db.remove("123"), 1);
    assert.equal(db.list("demo").length, 0);
  } finally {
    db.close();
  }
});
