import test from "node:test";
import assert from "node:assert/strict";
import { starterProgress, starterRequirement } from "../js/lineup.js";

const roster = [
  { playerId: "g1", position: "G" },
  { playerId: "g2", isGoalie: true },
  { playerId: "s1", position: "F" },
  { playerId: "s2", position: "D" },
  { playerId: "s3", position: "F" },
  { playerId: "s4", position: "D" },
  { playerId: "s5", position: "F" },
];

test("lineup requirements distinguish Varsity from JV", () => {
  assert.equal(starterRequirement(true), "Select exactly 5 skaters and 1 goalie.");
  assert.equal(starterRequirement(false), "Select at least one goalie. Skater starters are optional.");
});

test("lineup progress reports goalie and skater selections", () => {
  assert.equal(
    starterProgress(true, roster, ["g1", "s1", "s2", "s3", "s4", "s5"]),
    "5 of 5 skaters selected · 1 of 1 goalie selected",
  );
  assert.equal(
    starterProgress(false, roster, ["g2", "s1", "s2"]),
    "Goalie selected · 2 optional skaters selected",
  );
  assert.equal(
    starterProgress(false, roster, []),
    "Goalie not selected · 0 optional skaters selected",
  );
});
