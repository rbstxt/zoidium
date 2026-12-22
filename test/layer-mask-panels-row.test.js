"use strict";
// The mask rows in the layer properties, on the real mask model and history.
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture, mask, vertex } = require("./helpers/path-editor-fixture.cjs");
const { watchPathSelection } = require("../plugins/shape-plus/mask-panels.js");

function setup(t, count = 1, flags = {}) {
  const masks = Array.from({ length: count }, (_, i) =>
    mask("m" + (i + 1), [vertex([30, 40 + i]), vertex([90, 40 + i])], flags));
  const h = fixture(t, { phase3: true, masks });
  const panel = h.editRow(h.layer);
  const rows = () => panel.querySelectorAll(".mask-row-view");
  const press = (selector, index = 0) => h.fire(rows()[index].querySelector(selector), "click");
  return { ...h, panel, rows, press,
    steps: () => h.editor.history.undoStack.length,
    choose(selector, value) {
      const control = rows()[0].querySelector(selector);
      control.value = value;
      h.fire(control, "change");
    },
    item(label, index = 0) {
      press(".mask-row-more", index);
      return h.menu().find(entry => entry.label === label);
    },
  };
}

test("a single mask starts expanded", t => {
  assert.equal(setup(t).panel.querySelectorAll(".mask-row-mode").length, 1);
});

test("a list of masks starts collapsed, and a caret opens one row", t => {
  const h = setup(t, 2);
  assert.equal(h.panel.querySelectorAll(".mask-row-mode").length, 0);
  h.press(".mask-row-expander", 1);
  assert.equal(h.rows()[1].querySelectorAll(".mask-row-mode").length, 1);
  assert.equal(h.steps(), 0);
});

test("mode, invert, enable and outline color each record one undo step", t => {
  const h = setup(t);
  const before = h.snapshot();
  h.choose(".mask-row-mode", "subtract");
  h.choose(".mask-row-invert", "1");
  h.press(".mask-row-enable");
  h.choose(".mask-row-color", "#ff0000");
  const [saved] = h.snapshot();
  assert.deepEqual([saved.mode, saved.invert, saved.properties.enabled, saved.outlineColor], ["subtract", 1, 0, "#ff0000"]);
  assert.equal(h.steps(), 4);
  for (let i = 0; i < 4; i++) h.editor.history.undo();
  assert.deepEqual(h.snapshot(), before);
});

test("number controls edit live, clamp, and record one undo step", t => {
  const h = setup(t);
  h.rows()[0].querySelector(".mask-row-feather").pz_input.type(12);
  h.rows()[0].querySelector(".mask-row-opacity").pz_input.type(40);
  h.rows()[0].querySelector(".mask-row-expansion").pz_input.type(-500);
  const [saved] = h.snapshot();
  assert.deepEqual([saved.feather, saved.opacity, saved.expansion], [12, .4, -128]);
  assert.equal(h.steps(), 3);
  assert.equal(h.editor.history.operation, null);
});

test("rename keeps the id, and Escape or a blank name keeps the old name", t => {
  const h = setup(t);
  const rename = (value, key) => {
    h.item("Rename").action();
    const input = h.panel.querySelector(".mask-row-name-input");
    assert.equal(h.document.activeElement, input);
    input.value = value;
    h.fire(input, "keydown", { key });
  };
  rename("Sky", "Enter");
  rename("Other", "Escape");
  rename("  ", "Enter");
  const [saved] = h.snapshot();
  assert.deepEqual([saved.id, saved.properties.name], ["m1", "Sky"]);
  assert.equal(h.steps(), 1);
});

test("duplicate, move and delete keep a sensible selection", t => {
  const h = setup(t, 2);
  h.item("Duplicate").action();
  const [, copy] = h.snapshot();
  assert.equal(h.snapshot().length, 3);
  assert.equal(h.controller.activePathId, copy.id);
  assert.equal(new Set(h.snapshot().flatMap(item => [item.id, ...item.vertexIds])).size, 9);
  h.item("Move down", 1).action();
  assert.deepEqual(h.snapshot().map(item => item.id), ["m1", "m2", copy.id]);
  h.press(".mask-row-delete", 0);
  assert.deepEqual(h.snapshot().map(item => item.id), ["m2", copy.id]);
  assert.equal(h.controller.activePathId, copy.id, "deleting another mask keeps the active one");
  assert.equal(h.steps(), 3);
});

test("a locked mask can only be selected, unlocked, duplicated and reordered", t => {
  const h = setup(t, 1, { locked: true });
  const [row] = h.rows();
  assert.equal(row.querySelector(".mask-row-delete"), null);
  assert.equal(row.querySelector(".mask-row-mode").disabled, true);
  assert.equal(row.querySelector(".mask-row-enable").disabled, true);
  assert.equal(h.item("Rename").disabled, true);
  assert.equal(h.item("Delete").disabled, true);
  h.press(".mask-row-lock");
  assert.equal(h.snapshot()[0].locked, false);
  assert.ok(h.rows()[0].querySelector(".mask-row-delete"));
});

test("keyboard focus stays on the same control after an edit rebuilds the rows", t => {
  const h = setup(t, 2);
  const eye = h.rows()[1].querySelector(".mask-row-more");
  eye.focus();
  h.item("Lock", 0).action();
  const now = h.document.activeElement;
  assert.notEqual(now, eye);
  assert.equal(now, h.rows()[1].querySelector(".mask-row-more"));
});

test("path activation refreshes the rows, a vertex selection does not", () => {
  let calls = 0;
  const session = { s: { activeId: "m1", maskSelection: { getSelected: () => [] } } };
  const dispose = watchPathSelection(session, () => { calls++; });
  session.s.onPathSelection();
  assert.equal(calls, 0);
  session.s.activeId = "m2";
  session.s.onPathSelection();
  session.s.onPathSelection();
  assert.equal(calls, 1);
  dispose();
  assert.equal(session.s.onPathSelection, undefined);
});
