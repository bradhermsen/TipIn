const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("MSHSL PDF parser extracts player rows and ignores page content", async () => {
  const { parseMshslRosterLines } = await import("../js/pdf-roster.js");
  const rows = parseMshslRosterLines([
    "Mankato East Boys Hockey",
    "No. Name Pos. Grade",
    "1 Brady Olson G SR",
    "3 Keegan Marshall D 11",
    "Head Coach Pat Example",
    "Page 1 of 2",
    "No. Name Pos. Grade",
    "8 Aiden Brooks F SO",
    "1 Brady Olson G SR",
  ]);

  assert.deepEqual(rows, [
    { source: "1 Brady Olson G SR", fullName: "Brady Olson", jerseyNumber: "1", position: "G", grade: "12" },
    { source: "3 Keegan Marshall D 11", fullName: "Keegan Marshall", jerseyNumber: "3", position: "D", grade: "11" },
    { source: "8 Aiden Brooks F SO", fullName: "Aiden Brooks", jerseyNumber: "8", position: "F", grade: "10" },
  ]);
});

test("Admin and Coach sites use the same PDF roster parser", () => {
  const admin = fs.readFileSync(path.join(__dirname, "..", "js", "pdf-roster.js"), "utf8");
  const coach = fs.readFileSync(path.join(__dirname, "..", "..", "coach-site", "js", "pdf-roster.js"), "utf8");
  assert.equal(admin, coach);
});
