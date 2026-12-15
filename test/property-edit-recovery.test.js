"use strict";

// Property edits must not strand the editor when the write fails. CM3's
// editFinish writes the value and then closes the history operation; a throw
// in the write leaves the operation open, so every later edit joins it and
// undo/redo stop working. The same throw skips the cursor reset in the number
// input's dragEnd, which leaves the "move" cursor behind.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { host } = require("./helpers/editor-identity-host.cjs");

function setup() {
  const context = host();
  context.document.body = { style: {} };
  context.console = { error() {}, log() {}, warn() {} };
  vm.runInContext(fs.readFileSync("plugins/core/property-history.js", "utf8"), context);
  return context;
}

test("a failed property write still closes the open history operation", () => {
  const { PZ } = setup();
  let discarded = 0;
  const history = {
    operation: [],
    discardOperation() { this.operation = null; discarded += 1; },
    finishOperation() { this.operation = null; },
  };
  const controls = {
    editor: { history },
    propertyOps: { setValue() { throw new Error("Cannot read properties of undefined (reading 'addressLookup')"); } },
  };
  const row = { pz_frame: 0, pz_oldValue: 1 };
  row.parentElement = { closest: (selector) => (selector === "ul" ? { pz_controls: controls } : null) };

  assert.doesNotThrow(() => {
    PZ.ui.controls.editFinish.call(row, { getAddress: () => [-1] }, false);
  });
  assert.equal(history.operation, null, "the operation does not stay open");
  assert.equal(discarded, 1, "the failed edit is discarded, not recorded");
});

test("a successful property write is left to CM3", () => {
  const { PZ } = setup();
  const calls = [];
  const history = {
    operation: [],
    discardOperation() { calls.push("discard"); this.operation = null; },
    finishOperation() { calls.push("finish"); this.operation = null; },
  };
  const controls = { editor: { history }, propertyOps: { setValue() { calls.push("set"); } } };
  const row = { pz_frame: 0, pz_oldValue: 1 };
  row.parentElement = { closest: () => ({ pz_controls: controls }) };

  PZ.ui.controls.editFinish.call(row, { getAddress: () => [] }, false);
  assert.deepEqual(calls, ["set", "finish"]);
});

test("the number input clears the drag cursor even when editFinish throws", () => {
  const { PZ, document } = setup();
  const input = Object.create(PZ.ui.input.prototype);
  input.ctx = {
    editFinish() { throw new Error("edit failed"); },
    el: { focus() {} },
  };
  input.moved = false;
  input.value = 1;
  input.initialValue = 1;
  document.body.style.cursor = "move";

  assert.throws(() => input.dragEnd({ altKey: false }), /edit failed/);
  assert.equal(document.body.style.cursor, "", "the move cursor is cleared");
});

test("a successful drag still ends through the input's own handler", () => {
  const { PZ, document } = setup();
  const calls = [];
  const input = Object.create(PZ.ui.input.prototype);
  input.ctx = {
    editFinish(unchanged) { calls.push(["finish", unchanged]); },
    el: { focus() { calls.push(["focus"]); } },
    noLink: false,
  };
  input.moved = true;
  input.value = 1;
  input.initialValue = 1;
  document.body.style.cursor = "move";

  input.dragEnd({ altKey: true });
  assert.deepEqual(calls, [["finish", true]]);
  assert.equal(document.body.style.cursor, "");
});

test("an input bound before installation still discards history and clears cursor on throw", () => {
  const context = host();
  context.document.body = { style: {} };
  context.console = { error() {}, log() {}, warn() {} };
  const preBoundFinish = context.PZ.ui.controls.editFinish;
  vm.runInContext(fs.readFileSync("plugins/core/property-history.js", "utf8"), context);

  let discarded = 0;
  const history = {
    operation: [],
    discardOperation() { this.operation = null; discarded += 1; },
    finishOperation() { this.operation = null; },
  };
  const controls = {
    editor: { history },
    propertyOps: { setValue() { throw new Error("stale-bound edit failed"); } },
  };
  const row = { pz_frame: 0, pz_oldValue: 1, focus() {} };
  row.parentElement = { closest: (selector) => (selector === "ul" ? { pz_controls: controls } : null) };

  const input = Object.create(context.PZ.ui.input.prototype);
  input.ctx = {
    editFinish: preBoundFinish.bind(row, { getAddress: () => [-1] }),
    el: row,
  };
  input.moved = true;
  input.value = 0.5;
  input.initialValue = 1;
  context.document.body.style.cursor = "move";

  assert.throws(() => input.dragEnd({ altKey: false }), /stale-bound edit failed/);
  assert.equal(history.operation, null, "dragEnd discards the leaked operation for pre-bound inputs");
  assert.equal(discarded, 1);
  assert.equal(context.document.body.style.cursor, "", "the move cursor is cleared");
});

// A change handler may rebuild the panel while the edit is open. The row that
// CM3 bound is then detached, and closest("ul") no longer finds the panel.
function detachable({ project = {}, propertyProject = project } = {}) {
  const context = setup(), calls = [];
  const history = {
    operation: null,
    startOperation() { this.operation = []; calls.push(["start"]); },
    discardOperation() { this.operation = null; calls.push(["discard"]); },
    finishOperation() { this.operation = null; calls.push(["finish"]); },
  };
  const controls = {
    editor: { history, project, playback: { currentFrame: 7 } },
    propertyOps: { startEdit() {}, setValue(command) { calls.push(["set", command.frame, command.oldValue]); } },
  };
  const row = { attached: true, closest() { return this.attached ? { pz_controls: controls } : null; } };
  const property = { frameOffset: 2, definition: {}, get: () => "old", getAddress: () => [1], parentProject: propertyProject };
  return { controls: context.PZ.ui.controls, input: { parentElement: row }, row, property, history, calls, editor: controls.editor };
}

test("an edit whose row is rebuilt by its own change handler is still recorded", () => {
  const f = detachable();
  f.controls.editStart.call(f.input, f.property);
  f.row.attached = false;
  f.controls.editFinish.call(f.input, f.property);
  assert.deepEqual(f.calls, [["start"], ["set", 5, "old"], ["finish"]]);
  assert.equal(f.history.operation, null);
  assert.equal("pz_oldValue" in f.row, false);
});

test("a cancelled edit on a rebuilt row discards its operation", () => {
  const f = detachable();
  f.controls.editStart.call(f.input, f.property);
  f.row.attached = false;
  f.controls.editFinish.call(f.input, f.property, true);
  assert.deepEqual(f.calls, [["start"], ["set", 5, "old"], ["discard"]]);
});

test("a rebuilt row whose property was detached discards without throwing", () => {
  const errors = [], error = console.error;
  console.error = (...args) => errors.push(args);
  try {
    const f = detachable();
    Object.defineProperty(f.property, "parentProject", {
      configurable: true,
      get() { throw new TypeError("Cannot read properties of null (reading 'parentObject')"); },
    });
    f.controls.editStart.call(f.input, f.property);
    f.row.attached = false;
    assert.doesNotThrow(() => f.controls.editFinish.call(f.input, f.property));
    assert.deepEqual(f.calls, [["start"], ["discard"]]);
    assert.equal(errors.length, 0);
  } finally { console.error = error; }
});

test("a rebuilt row never writes to another property or another project", () => {
  const replaced = detachable({ propertyProject: { other: true } });
  replaced.controls.editStart.call(replaced.input, replaced.property);
  replaced.row.attached = false;
  replaced.controls.editFinish.call(replaced.input, replaced.property);
  assert.deepEqual(replaced.calls, [["start"], ["discard"]]);

  const other = detachable();
  other.controls.editStart.call(other.input, other.property);
  other.row.attached = false;
  other.controls.editFinish.call(other.input, { ...other.property });
  assert.deepEqual(other.calls, [["start"], ["discard"]]);

  const stale = detachable();
  stale.controls.editStart.call(stale.input, stale.property);
  stale.controls.editFinish.call(stale.input, stale.property);
  stale.calls.length = 0;
  stale.row.attached = false;
  stale.controls.editFinish.call(stale.input, stale.property);
  assert.deepEqual(stale.calls, [], "a finished edit is not replayed");
});

function historyFixture() {
  const { PZ } = setup();
  const editor = { project: { ui: { onChanged: { update() {} } } }, onProjectChanged: { watch() {} } };
  const history = new PZ.ui.history(editor);
  history.projectChanged();
  const state = { a: 0, b: 0, broken: 0 };
  const set = command => {
    if (command.key === "b" && state.broken > 0) { state.broken -= 1; throw new Error("still loading"); }
    history.pushCommand(set, { key: command.key, value: state[command.key] });
    state[command.key] = command.value;
  };
  const edit = values => {
    history.startOperation();
    for (const [key, value] of Object.entries(values)) set({ key, value });
    history.finishOperation();
  };
  return { history, state, edit };
}

test("an undo that throws is rolled back and works on the next try", () => {
  const { history, state, edit } = historyFixture();
  edit({ b: 1, a: 1 });
  state.broken = 1;
  history.undo();
  assert.equal(history.operation, null);
  assert.deepEqual([state.a, state.b], [1, 1], "no half-finished step stays");
  assert.equal(history.undoStack.length, 1);
  assert.equal(history.redoStack.length, 0);
  history.undo();
  assert.deepEqual([state.a, state.b], [0, 0]);
  state.broken = 1;
  history.redo();
  assert.deepEqual([state.a, state.b], [0, 0]);
  history.redo();
  assert.deepEqual([state.a, state.b], [1, 1]);
});

test("an undo that always throws does not block the steps before it", () => {
  const { history, state, edit } = historyFixture();
  edit({ a: 5 });
  edit({ b: 1 });
  state.broken = 2;
  history.undo();
  history.undo();
  assert.equal(history.undoStack.length, 1, "the failing entry is dropped after two tries");
  history.undo();
  assert.equal(state.a, 0);
});
