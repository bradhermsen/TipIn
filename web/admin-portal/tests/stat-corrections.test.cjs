const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadUi() {
  const context = vm.createContext({
    window: {},
    document: {},
    console,
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../js/stat-corrections.js"), "utf8"),
    context,
  );
  return context.window.StatCorrectionsUi._test;
}

function validPayload() {
  return {
    reason: "Official scorer corrected the goal.",
    goals: [
      {
        teamId: "home",
        scorerId: "player",
        period: 1,
        timeInPeriod: "12:30",
      },
    ],
    penalties: [],
    homeShots: { p1: 1, p2: 0, p3: 0, ot: 0 },
    awayShots: { p1: 0, p2: 0, p3: 0, ot: 0 },
  };
}

const game = {
  homeTeamId: "home",
  homeTeamName: "Home",
  awayTeamId: "away",
  awayTeamName: "Away",
};

test("recipient parser normalizes and deduplicates addresses", () => {
  const { parseEmails } = loadUi();
  assert.deepEqual(
    Array.from(parseEmails("Coach@Example.com; media@example.com\ncoach@example.com")),
    ["coach@example.com", "media@example.com"],
  );
});

test("recipient list keeps original recipients and adds normalized addresses", () => {
  const { buildRecipientList } = loadUi();
  assert.deepEqual(
    Array.from(buildRecipientList(
      ["Coach@Example.com"],
      "media@example.com; coach@example.com",
      true,
    )),
    ["coach@example.com", "media@example.com"],
  );
  assert.deepEqual(
    Array.from(buildRecipientList(
      ["ignored@example.com"],
      "recovered@example.com",
      false,
    )),
    ["recovered@example.com"],
  );
});

test("send helpers remain available outside the save handler", () => {
  const { latestCorrection } = loadUi();
  assert.equal(typeof latestCorrection, "function");
});

test("correction validation requires an audit reason but not recipients", () => {
  const { validateDraft } = loadUi();
  const shortReason = validPayload();
  shortReason.reason = "fix";
  assert.match(validateDraft(shortReason, game), /between 10 and 500/);

  assert.equal(validateDraft(validPayload(), game), null);
});

test("correction validation can defer the audit reason until final confirmation", () => {
  const { validateDraft } = loadUi();
  const payload = validPayload();
  payload.reason = "";
  assert.equal(validateDraft(payload, game, false), null);
});

test("correction validation rejects shots below period goals", () => {
  const { validateDraft } = loadUi();
  const payload = validPayload();
  payload.homeShots.p1 = 0;
  assert.match(validateDraft(payload, game), /shots cannot be lower than goals/);
});

test("valid finalized-game correction passes client validation", () => {
  const { validateDraft } = loadUi();
  assert.equal(validateDraft(validPayload(), game), null);
});
