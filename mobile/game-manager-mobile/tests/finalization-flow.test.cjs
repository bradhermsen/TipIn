const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const appText = fs.readFileSync(path.join(__dirname, "..", "App.tsx"), "utf8");
const source = ts.createSourceFile(
  "App.tsx",
  appText,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const functions = new Map();

function collect(node) {
  if (ts.isFunctionDeclaration(node) && node.name) {
    functions.set(node.name.text, node.getText(source));
  }
  ts.forEachChild(node, collect);
}
collect(source);

function load(names, bindings) {
  const context = vm.createContext(bindings);
  vm.runInContext(
    ts.transpileModule(
      names.map((name) => functions.get(name)).join("\n"),
      { compilerOptions: { target: ts.ScriptTarget.ES2020 } },
    ).outputText,
    context,
  );
  return context;
}

test("preparing finalization preserves the game and selects default recipients", async () => {
  const calls = [];
  const context = load(["prepareGameFinalization"], {
    setIsClockRunning: (value) => calls.push(["clock", value]),
    gameClock: { pause: () => calls.push(["pause"]) },
    setGameHasEnded: (value) => calls.push(["ended", value]),
    setEmailDeliveryStatus: (value) => calls.push(["email-status", value]),
    setEmailDeliveryMessage: (value) => calls.push(["email-message", value]),
    setSendScoresheetError: (value) => calls.push(["error", value]),
    setStage: (value) => calls.push(["stage", value]),
    isVarsityLevelName: () => true,
    nextGame: { gameId: "game", levelName: "Varsity" },
    session: { level: "Varsity" },
    mediaOutletRecipients: [],
    fetchMediaOutlets: async (gameId) => {
      calls.push(["media-game", gameId]);
      return [{ key: "media", email: "media@example.com" }];
    },
    setMediaOutletRecipients: (value) => calls.push(["media", value]),
    trace: () => {},
    coachEmailRecipients: [{ key: "coach" }],
    customEmailRecipients: [{ key: "custom" }],
    dqEmailPenaltyEvents: [{ localId: "dq" }],
    officialEmailRecipients: [{ key: "official" }],
    setSendRecipientSelection: (value) => calls.push(["recipients", value]),
  });

  await context.prepareGameFinalization();

  assert.ok(calls.some(([type, value]) => type === "stage" && value === "finalizeGame"));
  assert.ok(calls.some(([type, value]) => type === "media-game" && value === "game"));
  assert.deepEqual(
    JSON.parse(JSON.stringify(calls.find(([type]) => type === "recipients")[1])),
    { coach: true, custom: true, media: true, official: true },
  );
  assert.doesNotMatch(functions.get("prepareGameFinalization"), /clearActiveGameSnapshot/);
});

test("compact finalization explicitly warns that the game is not finalized", () => {
  assert.match(appText, /testID="game-not-finalized-warning"/);
  assert.match(appText, /This game is not finalized yet/);
  assert.match(appText, /Finalize\s+Game &amp; Send Scoresheet/);
  assert.match(appText, /testID="finalize-game-and-send"/);
  assert.match(appText, />Return to Game</);
});

test("Major penalties do not require finalization notes or review", () => {
  let majorRule;
  function findMajorRule(node) {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(source) === "Major" &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      majorRule = node.initializer;
    }
    ts.forEachChild(node, findMajorRule);
  }
  findMajorRule(source);

  assert.ok(majorRule, "Major penalty rule must exist.");
  const properties = Object.fromEntries(
    majorRule.properties
      .filter(ts.isPropertyAssignment)
      .map((property) => [
        property.name.getText(source),
        property.initializer.getText(source),
      ]),
  );
  assert.equal(properties.requiresRefereeNotes, "false");
  assert.equal(properties.reviewRequired, "false");
  assert.equal(properties.durationMinutes, "5");
  assert.equal(properties.affectsManpower, "true");
  assert.equal(properties.goalExpiration, '"none"');
});

test("confirmed finalization clears the queue when scoresheet delivery fails", async () => {
  const savedQueues = [];
  const context = load(
    [
      "isGuid",
      "createCompletionRequestId",
      "ensureCompletionRequestId",
      "flushPendingFinalizeQueue",
    ],
    {
      getPendingFinalizeRequests: async () => [
        {
          gameId: "game-1",
          payload: { notes: "Final notes" },
          queuedAtIso: "2026-12-11T00:00:00Z",
          attempts: 1,
        },
      ],
      postCompletePayloadToBackend: async (_gameId, payload) => {
        assert.match(
          payload.completionRequestId,
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
        return {
          emailRequested: true,
          emailSent: false,
          emailError: "SMTP unavailable",
        };
      },
      savePendingFinalizeRequests: async (items) => savedQueues.push(items),
      trace: () => {},
      setSyncState: () => {},
    },
  );

  await context.flushPendingFinalizeQueue();

  assert.deepEqual(JSON.parse(JSON.stringify(savedQueues)), [[]]);
});
