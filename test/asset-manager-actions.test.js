"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createActions } = require("../plugins/asset-manager/assets-actions.js");

function setup(precomp = null, overrides = {}) {
  const calls = [], notices = [];
  const registry = { capabilities: () => ({ reload: true, locate: true, exportFile: true }),
    reload() {}, locate() {}, replace() {}, exportFile() {}, removeUnused() {}, removeItems() {}, ...overrides };
  const editor = {};
  const actions = createActions({
    document: {}, registry: () => registry, notify: (detail) => notices.push(detail), confirm: async () => true,
    reveal() {}, resolveFonts() {}, editor: () => editor, precomp: () => precomp,
    rename: (item, commit) => calls.push(["rename", item.id, commit("Renamed")]),
    select: (id) => calls.push(["select", id]),
  });
  return { actions, calls, notices, editor };
}
const ids = (commands, menu) => commands.filter((command) => !menu || !command.hidden).map((command) => command.id);

test("an unused file can still be replaced, downloaded and deleted; inapplicable commands leave the menu", () => {
  const { actions } = setup();
  const item = { id: "a", kind: "image", source: "file", status: "ready", usages: [] };
  const commands = actions.list(item);
  assert.deepEqual(ids(commands, true), ["reload", "replace", "export", "delete"]);
  assert.deepEqual(ids(commands), ["reveal", "reload", "locate", "replace", "export", "delete"], "the icon bar keeps its places");
  for (const command of commands.filter((entry) => !entry.hidden)) assert.equal(command.enabled, true, command.id);
  const missing = actions.list({ ...item, status: "missing", usages: [{ revealable: true }] });
  assert.deepEqual(ids(missing, true), ["reveal", "reload", "locate", "replace", "export", "delete"]);
});

test("composition items open, rename, duplicate and delete through Precomp+", () => {
  const precomp = {
    openComp: (editor, id) => ({ ok: id === "intro" }),
    renameComp: (editor, id, name) => ({ ok: name === "Renamed" }),
    duplicateComp: () => ({ ok: true, id: "intro-copy" }),
  };
  const { actions, calls, notices } = setup(precomp);
  const item = { id: "comp:intro", kind: "composition", source: "composition", name: "Intro", usages: [] };
  const commands = actions.list(item);
  assert.deepEqual(ids(commands, true), ["open", "rename", "duplicate", "delete"]);
  assert.ok(commands.filter((command) => !command.hidden).every((command) => command.enabled));
  const run = (id) => commands.find((command) => command.id === id).run();
  run("open"); run("rename"); run("duplicate");
  assert.deepEqual(calls, [["rename", "comp:intro", true], ["select", "comp:intro-copy"]]);
  assert.equal(notices.length, 0);
  const used = actions.list({ ...item, usages: [{ revealable: true }] });
  assert.deepEqual(ids(used, true), ["open", "reveal", "rename", "duplicate", "delete"]);
  assert.equal(used.find((command) => command.id === "delete").enabled, false, "Precomp+ refuses to delete a used composition");
});

test("Consolidate All Footage reports skipped closed-composition uses even when zero duplicates merge", async () => {
  const { actions, notices } = setup(null, {
    consolidate: async () => ({ ok: true, consolidated: 0, groups: [], skipped: [{ id: "dup", compId: "c1" }] }),
  });
  await actions.consolidateCommand().run();
  assert.deepEqual(notices, [{
    title: "0 duplicates consolidated",
    message: "1 duplicate use stays in closed compositions.",
  }]);
});

test("composition commands report a detached editor or precomp instead of throwing", () => {
  const precomp = {
    openComp() { throw new TypeError("no editor"); },
    renameComp() { throw new TypeError("no editor"); },
    duplicateComp() { throw new TypeError("no editor"); },
  };
  const { actions, calls, notices } = setup(precomp);
  const item = { id: "comp:intro", kind: "composition", source: "composition", name: "Intro", usages: [] };
  const commands = actions.list(item);
  for (const id of ["open", "rename", "duplicate"]) {
    const command = commands.find((entry) => entry.id === id);
    assert.doesNotThrow(() => command.run());
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2], false, "the failed rename commit is refused");
  assert.equal(notices.length, 3);
  for (const notice of notices) assert.match(notice.message, /no editor/);

  const broken = createActions({
    document: {}, registry: () => ({}), notify() {}, confirm: async () => true,
    reveal() {}, resolveFonts() {}, editor: () => ({}),
    precomp: () => { throw new TypeError("precomp detached"); },
    rename() {}, select() {},
  });
  assert.doesNotThrow(() => broken.list(item));
});
