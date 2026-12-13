const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadSettings() {
  const context = vm.createContext({
    window: { ROLES: { SuperAdmin: "SuperAdmin", OrgAdmin: "OrgAdmin" } },
    document: {
      addEventListener() {},
      getElementById() { return null; },
    },
    Auth: { hasRole: () => true },
    console,
  });
  const source = fs.readFileSync(
    path.join(__dirname, "../js/settings.js"),
    "utf8",
  );
  vm.runInContext(
    `${source}
     window.testMediaScopes = {
       normalizeMediaOutlets,
       general: MEDIA_SCOPE_GENERAL,
       mshslBoysVarsity: MEDIA_SCOPE_MSHSL_BOYS_VARSITY,
     };`,
    context,
  );
  return context.window.testMediaScopes;
}

test("media recipient scopes default existing rows and preserve strict rows", () => {
  const helpers = loadSettings();
  const rows = Array.from(helpers.normalizeMediaOutlets([
    { name: "Existing", email: "existing@example.com" },
    {
      name: "MSHSL",
      email: "mshsl@example.com",
      scope: helpers.mshslBoysVarsity,
    },
  ]));

  assert.equal(rows[0].scope, helpers.general);
  assert.equal(rows[1].scope, helpers.mshslBoysVarsity);
});

test("the same address can be configured independently by scope", () => {
  const helpers = loadSettings();
  const rows = Array.from(helpers.normalizeMediaOutlets([
    { name: "General", email: "desk@example.com", scope: helpers.general },
    {
      name: "Strict",
      email: "desk@example.com",
      scope: helpers.mshslBoysVarsity,
    },
  ]));

  assert.equal(rows.length, 2);
});

test("settings page exposes a separate strict MSHSL Boys Varsity section", () => {
  const page = fs.readFileSync(
    path.join(__dirname, "../js/page-content.js"),
    "utf8",
  );
  assert.match(page, /MSHSL Boys Varsity Recipients/);
  assert.match(page, /id="mshsl-boys-varsity-add"/);
  assert.match(page, /id="settings-save-mshsl-boys-varsity"/);
});
