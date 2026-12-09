import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = ts.transpileModule(
  await readFile(new URL("../services/gameEventFeed.ts", import.meta.url), "utf8"),
  {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;
const { buildGoalFeedEvents } = await import(
  "data:text/javascript;base64," + Buffer.from(source).toString("base64")
);

function goal(eventId, timeInPeriod, scorerName, assist1Name, assist2Name, teamName = "Winona") {
  return {
    eventId,
    period: 2,
    timeInPeriod,
    teamName,
    scorerName,
    assist1Name,
    assist2Name,
    strength: "PP",
  };
}

test("goal events show running goal and assist totals in chronological order", () => {
  const events = buildGoalFeedEvents([
    goal("third", "11:17", "Kaden Grass", "Gavin Charles", "Andrew Killian"),
    goal("first", "08:16", "Kaden Grass", "Andrew Killian", "Cole Anacabe"),
    goal("second", "09:31", "Kaden Grass", "William Casselman", "Andrew Killian"),
  ]);

  assert.deepEqual(
    events.map(({ title, subtitle }) => ({ title, subtitle })),
    [
      {
        title: "Winona GOAL - Kaden Grass",
        subtitle: "PP • A1: Andrew Killian • A2: Cole Anacabe",
      },
      {
        title: "Winona GOAL - Kaden Grass (2)",
        subtitle: "PP • A1: William Casselman • A2: Andrew Killian (2)",
      },
      {
        title: "Winona GOAL - Kaden Grass (3)",
        subtitle: "PP • A1: Gavin Charles • A2: Andrew Killian (3)",
      },
    ],
  );
});

test("assist totals span A1 and A2 without combining opposing teams", () => {
  const events = buildGoalFeedEvents([
    goal("home-1", "01:00", "Home One", "Shared Name", null, "Home"),
    goal("away-1", "02:00", "Away One", null, "Shared Name", "Away"),
    goal("home-2", "03:00", "Home Two", null, "Shared  Name", "Home"),
  ]);

  assert.equal(events[0].subtitle, "PP • A1: Shared Name");
  assert.equal(events[1].subtitle, "PP • A2: Shared Name");
  assert.equal(events[2].subtitle, "PP • A2: Shared  Name (2)");
});
