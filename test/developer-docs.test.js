"use strict";

// Developer guides state limits and build behavior that live in code. Each test
// reads the code that sets the fact and checks the English and Japanese text.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Project saving guides state the archive limits that the archive reader enforces", () => {
  const archive = read("plugins/core/project-archive.js");
  const jsonMiB = Number(/const MAX_JSON_BYTES = (\d+) \* 1024 \* 1024;/.exec(archive)?.[1]);
  const entries = Number(/const MAX_ENTRIES = (\d+);/.exec(archive)?.[1]);
  assert.ok(jsonMiB > 0 && entries > 0);
  // Nesting is deliberately unlimited (an explicit stack walks the document).
  assert.match(archive, /must not hit a recursion or nesting limit/);
  const entryCount = entries.toLocaleString("en-US");
  for (const file of ["docs/project-saving.md", "docs/ja/project-saving.md",
    "docs/project-saving-internals.md", "docs/ja/project-saving-internals.md"]) {
    const page = read(file);
    assert.ok(page.includes(jsonMiB + " MB"), file + " states the " + jsonMiB + " MB JSON entry limit");
    assert.ok(page.includes(entryCount), file + " states the " + entryCount + " entry limit");
    assert.doesNotMatch(page, /32 MB/, file + " has no stale JSON entry limit");
    assert.doesNotMatch(page, /128 (?:nesting )?levels|入れ子 ?128|128 レベル/, file + " states no nesting limit");
  }
});

test("Japanese README matches the desktop build's snapshot use and the release workflow triggers", () => {
  const readme = read("README.ja.md");
  const build = read("tools/build-electron.js");
  assert.match(build, /process\.env\.ZOIDIUM_CM3_SNAPSHOT/);
  assert.match(build, /force: !snapshot/);
  const desktop = readme.split("\n").filter(line => line.includes("デスクトップビルドは")).join("\n");
  assert.match(desktop, /ZOIDIUM_CM3_SNAPSHOT/, "the desktop build paragraph names the snapshot condition");
  const triggers = /^on:\n((?: {2}.*\n)+)/m.exec(read(".github/workflows/release.yml"))?.[1] || "";
  assert.match(triggers, /push:/);
  assert.doesNotMatch(triggers, /pull_request/);
  assert.doesNotMatch(readme, /Pull Requestでは検証/, "no claim that release.yml verifies pull requests");
  assert.match(readme, /`release\.yml`はPull Requestでは実行されない/);
});

test("Compatibility notes describe the context-loss ceiling that the frame store sets", () => {
  const store = read("plugins/core/output-frame-store.js");
  // The first loss caps the ceiling at half of the bytes retained when the
  // context was lost; the starting ceiling is unlimited, so "halving" it
  // would leave caching unlimited.
  assert.match(store, /this\.ceiling = Infinity;/);
  assert.match(store, /Math\.min\(this\.ceiling, Math\.floor\(this\.bytes \/ 2\)\)/);
  const page = read("docs/project-compatibility.md").replace(/\s+/g, " ");
  assert.doesNotMatch(page, /halves the ceiling/, "no claim that context loss halves the ceiling");
  assert.match(page, /lowers the ceiling to half of the retained usage/);
  const jaPage = read("docs/ja/project-compatibility.md");
  assert.doesNotMatch(jaPage, /上限を半減します/);
  assert.match(jaPage, /保持使用量の半分に下げます/);
  const readmeEn = read("README.md").replace(/\s+/g, " ");
  assert.match(readmeEn, /ZOIDIUM_CM3_SNAPSHOT/);
  assert.doesNotMatch(readmeEn, /Pull requests run verification/);
});
