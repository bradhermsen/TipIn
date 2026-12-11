const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function harness({ external, editing, failSave = false, teamActive = true, notes = "Existing notes" }) {
  const calls = [];
  const classes = new Set(["hidden"]);
  const nodes = {
    teamsGroupedList: {},
    teamModalOverlay: {
      dataset: {},
      classList: {
        add: value => classes.add(value),
        remove: value => classes.delete(value),
      },
    },
    teamModalTitle: {},
    "team-org": { value: "org", addEventListener() {} },
    "team-type": { value: "Girls" },
    "team-head-coach": { value: "Head Coach" },
    "team-head-coach-email": { value: "head@example.test" },
    "team-active": { checked: false },
    "team-notes": { value: "" },
  };
  for (let n = 1; n <= 4; n++) {
    nodes[`team-asst${n}`] = { value: `Assistant ${n}` };
    nodes[`team-asst${n}-email`] = { value: `assistant${n}@example.test` };
  }
  const unexpectedApi = name => new Proxy({}, {
    get: (_, method) => async () => {
      calls.push([name, method]);
      throw Error(`Team save unexpectedly called ${name}.${method}`);
    },
  });
  const context = vm.createContext({
    URLSearchParams,
    window: {
      location: { search: "" },
      addEventListener() {},
      showMessage: message => calls.push(["error", message]),
    },
    document: {
      getElementById(id) {
        assert.doesNotMatch(id, /has-login/);
        return nodes[id] ?? { value: "", checked: false };
      },
      addEventListener() {},
    },
    console,
    alert: message => assert.fail(message),
    ConferenceDistrictApi: { getAll: async () => [] },
    SectionRegionApi: { getAll: async () => [] },
    Auth: { canManageTeams: () => true, canGenerateAccessCodes: () => false },
    AdminPage: {
      editingId: editing ? "existing-team" : null,
      init(config) { this.config = config; },
      closeModal: () => calls.push(["close"]),
      loadData: () => calls.push(["reload"]),
    },
    TeamApi: {
      getById: async id => ({
        teamId: id, organizationId: "org", seasonId: "season",
        teamType: "Girls", name: "Test team", headCoachName: "Listed Coach",
        isActive: teamActive, notes,
      }),
      update: async (id, body) => {
        calls.push(["update", id, body]);
        if (failSave) throw Error("Team save failed");
      },
      create: async body => calls.push(["create", body]),
    },
    UsersAPI: unexpectedApi("UsersAPI"),
    CoachTeamsApi: unexpectedApi("CoachTeamsApi"),
    CoachAccessApi: unexpectedApi("CoachAccessApi"),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "teams.js"), "utf8"), context);
  vm.runInContext(`teamOrganizationState.byId.set("org", { organizationType: "${external ? "External" : "Managed"}" });`, context);
  context.initTeamsPage();
  return { context, calls, nodes, classes };
}

for (const external of [false, true]) {
  test(`${external ? "external" : "managed"} team create and update save contacts without changing coach access`, async () => {
    for (const editing of [false, true]) {
      const { context, calls } = harness({ external, editing });
      await context.saveTeam();
      assert.deepEqual(calls.map(call => call[0]), [editing ? "update" : "create", "close", "reload"]);
      if (editing) assert.equal(calls[0][1], "existing-team");
      const saved = calls[0].at(-1);
      assert.equal(saved.isExternal, external);
      assert.equal(saved.headCoachName, "Head Coach");
      assert.equal(saved.headCoachEmail, "head@example.test");
      for (let n = 1; n <= 4; n++) {
        assert.equal(saved[`assistantCoach${n}Name`], `Assistant ${n}`);
        assert.equal(saved[`assistantCoach${n}Email`], `assistant${n}@example.test`);
        assert.equal(Object.hasOwn(saved, `assistantCoach${n}HasLogin`), false);
      }
    }
  });
}

test("failed team writes report the error without changing coach access or closing the editor", async () => {
  const { context, calls } = harness({ editing: true, failSave: true });
  await assert.rejects(() => context.saveTeam(), /Team save failed/);
  assert.deepEqual(calls.map(call => call[0]), ["update", "error"]);
});

test("the Teams modal opens for add and edit without the removed login controls", async () => {
  const { context, nodes, classes } = harness({});
  await context.AdminPage.config.addHandler();
  assert.equal(nodes.teamModalTitle.textContent, "Add Team");
  assert.equal(classes.has("active"), true);
  assert.equal(classes.has("hidden"), false);
  assert.equal(nodes["team-head-coach"].value, "");

  classes.delete("active");
  classes.add("hidden");
  assert.equal(context.AdminPage.config.editHandler, context.openEditTeam);
  await context.AdminPage.config.editHandler("existing-team");
  assert.equal(nodes.teamModalTitle.textContent, "Edit Team");
  assert.equal(classes.has("active"), true);
  assert.equal(classes.has("hidden"), false);
  assert.equal(nodes.teamModalOverlay.dataset.teamId, "existing-team");
  assert.equal(nodes["team-head-coach"].value, "Listed Coach");
});

for (const teamActive of [true, false]) {
  test(`editing an ${teamActive ? "active" : "inactive"} team preserves its status and notes`, async () => {
    const { context, calls, nodes } = harness({ editing: true, teamActive, notes: "Keep this note" });

    await context.openEditTeam("existing-team");
    assert.equal(nodes["team-active"].checked, teamActive);
    assert.equal(nodes["team-notes"].value, "Keep this note");

    nodes["team-head-coach"].value = "Updated Coach";
    await context.saveTeam();

    const saved = calls.find(call => call[0] === "update").at(-1);
    assert.equal(saved.isActive, teamActive);
    assert.equal(saved.notes, "Keep this note");
    assert.equal(saved.headCoachName, "Updated Coach");
  });
}
