const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function rosterHarness() {
  const context = vm.createContext({
    Auth: { canManageRosters: () => true },
    RosterApi: {},
    SeasonContext: {},
    window: {
      location: { href: "" },
      addEventListener() {},
    },
    document: {
      addEventListener() {},
      getElementById() { return null; },
      querySelectorAll() { return []; },
      createElement() {
        return {
          classList: { add() {}, remove() {} },
          appendChild() {},
          remove() {},
          style: {},
        };
      },
      body: { appendChild() {} },
    },
    setTimeout() {},
    clearTimeout() {},
    console,
    URL,
    Blob,
  });

  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "..", "js", "rosters.js"), "utf8"),
    context,
  );
  return context;
}

test("multi-team roster import only offers matching organization, season, and team type", () => {
  const context = rosterHarness();
  vm.runInContext(`
    allTeams = [
      { teamId: "jv", organizationId: "org", seasonId: "season", teamType: "Boys", name: "West", levelName: "JV" },
      { teamId: "varsity", organizationId: "org", seasonId: "season", teamType: "Boys", name: "West", levelName: "Varsity" },
      { teamId: "girls", organizationId: "org", seasonId: "season", teamType: "Girls", name: "West", levelName: "Varsity" },
      { teamId: "old", organizationId: "org", seasonId: "old-season", teamType: "Boys", name: "West", levelName: "JV" },
      { teamId: "other", organizationId: "other-org", seasonId: "season", teamType: "Boys", name: "East", levelName: "JV" }
    ];
    result = getRosterImportEligibleTeams(allTeams[0]).map(team => team.teamId);
  `, context);

  assert.deepEqual([...context.result].sort(), ["jv", "varsity"]);
});

test("CSV import rows are converted to typed API values", () => {
  const context = rosterHarness();
  vm.runInContext(`
    result = buildRosterImportPlayers([
      { fullname: "Alex Smith", position: "Forward", jerseynumber: "12", grade: "10" },
      { fullname: "Jordan Lee", position: "", jerseynumber: "", grade: "" }
    ]);
  `, context);

  assert.deepEqual(JSON.parse(JSON.stringify(context.result)), [
    {
      fullName: "Alex Smith",
      position: "F",
      jerseyNumber: 12,
      grade: 10,
    },
    {
      fullName: "Jordan Lee",
      position: null,
      jerseyNumber: null,
      grade: null,
    },
  ]);
});

test("CSV import converts school-year grade names and abbreviations", () => {
  const context = rosterHarness();
  vm.runInContext(`
    result = buildRosterImportPlayers([
      { fullname: "Fresh Player", position: "F", jerseynumber: "1", grade: "FR" },
      { fullname: "Soph Player", position: "F", jerseynumber: "2", grade: "sophomore" },
      { fullname: "Junior Player", position: "D", jerseynumber: "3", grade: "jr." },
      { fullname: "Senior Player", position: "G", jerseynumber: "4", grade: "Senior" }
    ]);
  `, context);

  assert.deepEqual(JSON.parse(JSON.stringify(context.result.map(player => player.grade))), [9, 10, 11, 12]);
});

test("CSV import rows default to every selected team", () => {
  const context = rosterHarness();
  vm.runInContext(`
    result = buildRosterImportPlayers(
      [{ fullname: "Alex Smith", position: "Forward", jerseynumber: "12", grade: "10" }],
      ["jv", "varsity"]
    );
  `, context);

  assert.deepEqual(JSON.parse(JSON.stringify(context.result)), [
    {
      fullName: "Alex Smith",
      position: "F",
      jerseyNumber: 12,
      grade: 10,
      teamIds: ["jv", "varsity"],
    },
  ]);
});

test("import preview uses compact team and result labels", () => {
  const context = rosterHarness();
  vm.runInContext(`
    labels = [
      getRosterImportTeamLabel({ name: "Mankato East", levelName: "JV" }, "team-1"),
      getRosterImportTeamLabel({ name: "Mankato East", levelName: "Varsity" }, "team-2")
    ];
    results = ["new", "existing", "alreadyAssigned", "excluded", "gradeConflict"]
      .map(getRosterImportResultLabel);
  `, context);

  assert.deepEqual(JSON.parse(JSON.stringify(context.labels)), ["JV", "Varsity"]);
  assert.deepEqual(JSON.parse(JSON.stringify(context.results)), ["New", "Add", "Skip", "Skip", "Fix"]);
});

test("inline import edits update the preview payload values", () => {
  const context = rosterHarness();
  vm.runInContext(`
    player = { fullName: "Old Name", jerseyNumber: 1, position: "F", grade: 9 };
    setRosterImportPlayerField(player, "fullName", "  New Name  ");
    setRosterImportPlayerField(player, "jerseyNumber", "22");
    setRosterImportPlayerField(player, "position", "D");
    setRosterImportPlayerField(player, "grade", "12");
    result = player;
  `, context);

  assert.deepEqual(JSON.parse(JSON.stringify(context.result)), {
    fullName: "New Name",
    jerseyNumber: 22,
    position: "D",
    grade: 12,
  });
});

test("roster API sends the same additive payload for preview and import", async () => {
  const calls = [];
  const context = vm.createContext({
    window: {},
    authFetch: async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        json: async () => ({ canImport: true }),
      };
    },
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "..", "api", "roster-api.js"), "utf8"),
    context,
  );

  const teamIds = ["jv", "varsity"];
  const players = [{ fullName: "Alex Smith", position: "F", jerseyNumber: 12, grade: 10 }];
  await context.window.RosterApi.previewPlayerImport(teamIds, players);
  await context.window.RosterApi.importPlayers(teamIds, players);
  await context.window.RosterApi.assignPlayersToTeams(["player-1"], teamIds);

  assert.deepEqual(
    calls.map(call => call.url),
    ["/players/import-preview", "/players/import", "/players/team-assignments"],
  );
  for (const call of calls.slice(0, 2)) {
    assert.equal(call.options.method, "POST");
    assert.deepEqual(JSON.parse(call.options.body), { teamIds, players });
  }
  assert.deepEqual(JSON.parse(calls[2].options.body), {
    playerIds: ["player-1"],
    teamIds,
  });
});
