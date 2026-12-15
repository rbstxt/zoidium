"use strict";
// Resolve Fonts keeps a refused replacement's choice and reports a thrown
// replacement instead of leaving an unhandled rejection behind the button.
const assert = require("node:assert/strict");
const test = require("node:test");
const { createResolveFonts } = require("../plugins/asset-manager/assets-fonts.js");

function open(replace) {
  const history = { operation: null,
    startOperation() { this.operation = []; }, pushCommand() {}, finishOperation() { this.operation = null; } };
  const editor = { project: {}, history };
  const items = ["a", "b"].map(id => ({ id, name: id, kind: "font", status: "missing", usages: [{}] }));
  const registry = { snapshot: () => ({ items }), builtInFonts: () => [] };
  const selects = [], notes = [];
  const controls = {
    note: () => ({ element: {} }), section: () => ({ element: {}, body: { appendChild() {} } }),
    select: options => { selects.push(options); return { element: {} }; }, button: () => ({ element: {} }),
  };
  let footer;
  const session = { document: {}, editor: () => editor, kit: { controls }, registry: () => registry,
    context: { ui: { getWindow: () => null, openWindow(options) { footer = options.footer; options.mount({ textContent: "", appendChild() {} }); return { close() {}, reveal() {} }; } } },
    notify: detail => notes.push(detail), actions: { replace } };
  createResolveFonts(session).open();
  return { selects, notes, history, apply: () => footer[0].onClick() };
}

test("a refused replacement keeps its choice for another try", async () => {
  const { selects, apply } = open(async item => item.id !== "a");
  selects[0].onChange("new-a"); selects[1].onChange("new-b");
  await apply();
  // The window re-renders; "a" still shows the font the user picked.
  assert.equal(selects.length, 4);
  assert.equal(selects[2].value, "new-a");
});

test("a replacement that throws is reported and closes the undo step", async () => {
  const { selects, notes, history, apply } = open(async () => { throw new Error("disk read failed"); });
  selects[0].onChange("new-a");
  await assert.doesNotReject(apply());
  assert.deepEqual(notes.map(note => note.message), ["disk read failed"]);
  assert.equal(history.operation, null);
});
