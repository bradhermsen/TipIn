const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function coachAccessHarness() {
  const context = vm.createContext({
    localStorage: { getItem() { return null; } },
    document: {},
    console,
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "..", "js", "coach-access.js"), "utf8"),
    context,
  );
  return context;
}

test("lineup timestamps without an offset are interpreted as UTC", () => {
  const context = coachAccessHarness();
  vm.runInContext(
    'result = CoachAccessUi.toUtcDate("2026-12-09T13:58:11").toISOString()',
    context,
  );
  assert.equal(context.result, "2026-12-09T13:58:11.000Z");
});

test("lineup timestamps with an offset preserve that offset", () => {
  const context = coachAccessHarness();
  vm.runInContext(
    'result = CoachAccessUi.toUtcDate("2026-12-09T13:58:11-06:00").toISOString()',
    context,
  );
  assert.equal(context.result, "2026-12-09T19:58:11.000Z");
});

test("unlock requests use the non-reserved lineup administration route", async () => {
  const calls = [];
  const context = vm.createContext({
    authFetch: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 200 };
    },
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "..", "api", "coach-access-api.js"), "utf8"),
    context,
  );

  await vm.runInContext(
    'CoachAccessApi.unlockLineup("game-1", "team-1", "Correction")',
    context,
  );

  assert.equal(
    calls[0].url,
    "/lineup-admin/games/game-1/teams/team-1/unlock",
  );
  assert.deepEqual(JSON.parse(calls[0].options.body), { reason: "Correction" });
});

test("game roster amendments use the additive administration route", async () => {
  const calls = [];
  const context = vm.createContext({
    authFetch: async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 200,
        json: async () => ({ version: 4, addedPlayerIds: ["player-1"] }),
      };
    },
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "..", "api", "coach-access-api.js"), "utf8"),
    context,
  );

  await vm.runInContext(
    'CoachAccessApi.addGameParticipants("game-1", "team-1", 3, ["player-1"], "Played in game")',
    context,
  );

  assert.equal(
    calls[0].url,
    "/lineup-admin/games/game-1/teams/team-1/participants",
  );
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    expectedVersion: 3,
    playerIds: ["player-1"],
    reason: "Played in game",
  });
});
