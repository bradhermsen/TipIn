import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = ts.transpileModule(
  await readFile(new URL("../gameFeedStats.ts", import.meta.url), "utf8"),
  {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;
const {
  buildRunningGameStats,
  formatCompactRunningTotal,
  formatOrdinal,
} = await import(
  "data:text/javascript;base64," + Buffer.from(source).toString("base64")
);

function goal(
  localId,
  timeInPeriod,
  playerId,
  assist1Id,
  assist2Id,
  teamId = "home",
) {
  return {
    localId,
    eventType: "Goal",
    teamId,
    playerId,
    playerName: `Player ${playerId}`,
    assist1Id,
    assist1Name: assist1Id ? `Player ${assist1Id}` : undefined,
    assist2Id,
    assist2Name: assist2Id ? `Player ${assist2Id}` : undefined,
    period: 2,
    timeInPeriod,
    createdAtIso: `2026-12-09T18:${timeInPeriod}:00Z`,
  };
}

function penalty(localId, timeInPeriod, playerId, teamId = "home") {
  return {
    localId,
    eventType: "Penalty",
    teamId,
    playerId,
    playerName: `Player ${playerId}`,
    period: 2,
    timeInPeriod,
    createdAtIso: `2026-12-09T18:${timeInPeriod}:30Z`,
  };
}

test("calculates running totals chronologically from a newest-first feed", () => {
  const totals = buildRunningGameStats([
    goal("third", "11:17", "scorer", "a3", "shared"),
    goal("second", "09:31", "scorer", "a2", "shared"),
    goal("first", "08:16", "scorer", "shared", "a1"),
  ]);

  assert.deepEqual(totals.first, {
    goalTotal: 1,
    assist1Total: 1,
    assist2Total: 1,
  });
  assert.deepEqual(totals.second, {
    goalTotal: 2,
    assist1Total: 1,
    assist2Total: 2,
  });
  assert.deepEqual(totals.third, {
    goalTotal: 3,
    assist1Total: 1,
    assist2Total: 3,
  });
});

test("uses player IDs and keeps opposing teams separate", () => {
  const totals = buildRunningGameStats([
    goal("away", "02:00", "same-id", undefined, undefined, "away"),
    goal("home", "01:00", "same-id", undefined, undefined, "home"),
  ]);

  assert.equal(totals.home.goalTotal, 1);
  assert.equal(totals.away.goalTotal, 1);
});

test("calculates running penalty-event totals independently by player and team", () => {
  const totals = buildRunningGameStats([
    penalty("third", "11:00", "penalized"),
    penalty("away", "10:00", "penalized", "away"),
    penalty("second", "09:00", "penalized"),
    penalty("first", "08:00", "penalized"),
  ]);

  assert.equal(totals.first.penaltyTotal, 1);
  assert.equal(totals.second.penaltyTotal, 2);
  assert.equal(totals.third.penaltyTotal, 3);
  assert.equal(totals.away.penaltyTotal, 1);
});

test("formats compact and announcer totals", () => {
  assert.equal(formatCompactRunningTotal("Kaden Grass", 1), "Kaden Grass");
  assert.equal(formatCompactRunningTotal("Kaden Grass", 3), "Kaden Grass (3)");
  assert.deepEqual(
    [1, 2, 3, 4, 11, 12, 13, 21].map(formatOrdinal),
    ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st"],
  );
});
