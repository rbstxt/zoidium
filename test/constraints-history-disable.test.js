"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { createRequire } = require("node:module");
const { nativeHost, cache, core } = require("./expressions-plus-harness");
const constraints = require("../plugins/constraints/constraints");

function fixture() {
  const native = nativeHost(), { PZ, THREE, context } = native;
  Object.assign(context, { DOMAIN: "", fetch: async () => ({ text: async () => "" }), Image: class {},
    CSS: { supports: () => true }, window: { addEventListener() {} }, navigator: {} });
  vm.runInContext(fs.readFileSync(path.join(cache, "ui-1.0.72.js"), "utf8"), context);
  let editor = null;
  const api = { propertyControls: { register: () => () => {} }, modules: {
    createRequire(_getAsset, { root }) { return createRequire(path.resolve(__dirname, "..", root, "entry.js")); },
  } };
  constraints.activate({ PZ, window: { THREE, get CM() { return editor; } }, apis: api });
  editor = {};
  PZ.observable.defineObservableProp(editor, "project", "onProjectChanged");
  editor.history = new PZ.ui.history(editor);
  const edit = Object.create(PZ.ui.edit.prototype); edit.editor = editor;
  edit.propertyOps = new PZ.ui.properties(editor);
  const project = new PZ.project(); project.ui = { onChanged: new PZ.observable() }; editor.project = project;
  project.load({ assets: {}, media: [], sequence: { length: 100, properties: { resolution: [128, 72] },
    videoTracks: [0, 10].map(start => ({ type: 0, clips: [{ start, length: 60,
      object: { type: 4, properties: {}, effects: [], objects: [{ type: 5, properties: {}, objects: [] }] } }] })), audioTracks: [] } });
  const scene = project.sequence.videoTracks[0].clips[0].object;
  const a = scene.objects[0];
  function operation(fn) { editor.history.startOperation(); fn(); editor.history.finishOperation(); }
  function set(property, value) { operation(() => edit.propertyOps.setValue({ property: property.getAddress(), value })); }
  return { PZ, THREE, editor, project, scene, a, set, operation };
}

test("disabling Constraints drops detached property history so undo and redo still work", { skip: !fs.existsSync(core) }, () => {
  const { editor, a, set } = fixture();
  try {
    set(a.properties.zoidiumTrackTo, "target");
    set(a.properties.position, [1, 2, 3]);
    assert.equal(editor.history.undoStack.length, 2);
    editor.history.undo();
    assert.deepEqual(Array.from(a.properties.position.get(0)), [0, 0, 0]);
    constraints.deactivate();
    assert.equal(a.properties.zoidiumTrackTo, undefined);
    assert.doesNotThrow(() => editor.history.undo());
    assert.equal(editor.history.operation, null);
    assert.equal(editor.history.undoStack.length, 0);
    assert.doesNotThrow(() => editor.history.redo());
    assert.equal(editor.history.operation, null);
    assert.deepEqual(Array.from(a.properties.position.get(0)), [1, 2, 3]);
  } finally { constraints.deactivate(); }
});

test("disabling Constraints drops detached redo entries", { skip: !fs.existsSync(core) }, () => {
  const { editor, a, set } = fixture();
  try {
    set(a.properties.zoidiumTrackTo, "target");
    editor.history.undo();
    assert.equal(editor.history.redoStack.length, 1);
    constraints.deactivate();
    assert.doesNotThrow(() => editor.history.redo());
    assert.equal(editor.history.operation, null);
    assert.equal(editor.history.redoStack.length, 0);
  } finally { constraints.deactivate(); }
});
