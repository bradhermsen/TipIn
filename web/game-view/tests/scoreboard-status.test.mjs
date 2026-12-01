import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

async function loadModule(relative, replacements = {}) {
  let source = ts.transpileModule(await readFile(new URL(relative, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  }).outputText;
  for (const [from, to] of Object.entries(replacements)) {
    source = source.replaceAll(`"${from}"`, JSON.stringify(to));
  }
  return import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
}

const { getScoreboardStatus } = await loadModule("../services/scoreboardStatus.ts");
const { MiniScoreboard, GameManagementNotice } = await loadModule("../components/MiniScoreboard.tsx", {
  react: import.meta.resolve("react"),
});
const { getGameById } = await loadModule("../api/gameViewApi.ts");

function renderScoreboard(status, summary) {
  return renderToStaticMarkup(React.createElement(MiniScoreboard, {
    homeTeam: "Home",
    awayTeam: "Away",
    homeScore: 0,
    awayScore: 0,
    ...getScoreboardStatus(status, summary),
  }));
}

test("scheduled games show neither a live dot nor a period, even with zero shots or stale period data", () => {
  for (const summary of [
    { homeShotsP1: 0, homeShotsP2: 0, homeShotsP3: 0, awayShotsP3: 0 },
    { currentPeriod: 3 },
  ]) {
    const html = renderScoreboard("Scheduled", summary);
    assert.match(html, /SCHEDULED/);
    assert.doesNotMatch(html, /game-view-mini-status-dot|game-view-mini-period-token/);
  }
});

test("live games show the live dot and only an explicitly known period", () => {
  const unknown = renderScoreboard("In Progress", { homeShotsP3: 0, awayShotsP3: 0 });
  assert.match(unknown, /game-view-mini-status-dot/);
  assert.doesNotMatch(unknown, /game-view-mini-period-token/);

  for (const [period, label] of [[1, "1ST"], [3, "3RD"], [4, "OT"]]) {
    const html = renderScoreboard("In Progress", { currentPeriod: period, homeShotsP3: 0 });
    assert.match(html, new RegExp(`game-view-mini-period-token">${label}<`));
  }
  assert.equal(getScoreboardStatus("Live - 2nd period", null).periodLabel, "2ND");
  assert.equal(getScoreboardStatus("Live - overtime", null).periodLabel, "OT");
});

test("intermission and final do not show a live dot or invent a period", () => {
  for (const status of ["Intermission", "Final"]) {
    const unknown = renderScoreboard(status, { homeShotsP3: 0 });
    assert.doesNotMatch(unknown, /game-view-mini-status-dot|game-view-mini-period-token/);

    const known = renderScoreboard(status, { currentPeriod: 3 });
    assert.match(known, /game-view-mini-period-token">3RD</);
    assert.doesNotMatch(known, /game-view-mini-status-dot/);
  }
});

test("the detail notice appears only for a confirmed unmanaged game", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const [payload, expected] of [
      [{ isTipInManaged: false }, false],
      [{ IsTipInManaged: true }, true],
      [{}, undefined],
      [{ isTipInManaged: null }, undefined],
    ]) {
      globalThis.fetch = async () => new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
      const game = await getGameById("game");
      assert.equal(game.isTipInManaged, expected);
      const html = renderToStaticMarkup(React.createElement(GameManagementNotice, {
        isTipInManaged: game.isTipInManaged,
      }));
      if (expected === false) {
        assert.match(html, /Not managed by TipIn Scoring/);
        assert.match(html, /Live scores and statistics are not updated by TipIn/);
      } else {
        assert.equal(html, "");
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
