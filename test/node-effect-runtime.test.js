"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { nativeHost } = require("./expressions-plus-harness.js");
const model = require("../plugins/node-effect/model.js");
const { compile } = require("../plugins/node-effect/compiler.js");
const params = require("../plugins/node-effect/parameters.js");

function observable() {
  const callbacks = new Set();
  return { watch(fn) { callbacks.add(fn); }, unwatch(fn) { callbacks.delete(fn); },
    update(value) { for (const fn of [...callbacks]) fn(value); } };
}
function graph(value) {
  return { nodes: [{ id: "n", type: "parameter", params: { name: "P", value } }, { id: "o", type: "output" }],
    links: [{ from: { node: "n", port: "out" }, to: { node: "o", port: "color" } }] };
}
function runtime() {
  const { PZ } = nativeHost();
  const project = {
    ui: { onChanged: observable() },
    addressLookup(address, index = 0) {
      if (address.length === index) return project;
      if (effect.parent) return effect;
      return { parent: {}, parentProject: project, children: [] };
    },
  };
  const effect = {
    type: 1, parent: {}, parentProject: project, customProperties: [], fragmentShaderNeedsUpdate: false,
    properties: { fragShader: {
      value: compile(graph(.2)).shader,
      get() { return this.value; },
      set(value) { const previous = this.value; this.value = value; this.onChanged.update(previous); },
      onChanged: observable(),
    } },
    getAddress() { return effect.parent ? [0] : []; },
  };
  params.install(PZ, effect, params.records(compile(graph(.2))));
  let operation = null;
  const undoStack = [], redoStack = [];
  const history = {
    get operation() { return operation; },
    undoStack, redoStack,
    startOperation() { operation = []; },
    pushCommand(fn, data) { operation.push({ fn, data }); },
    finishOperation(undo) {
      if (operation.length) {
        if (undo === true) redoStack.push(operation);
        else undoStack.push(operation);
        operation = null;
      } else operation = null;
    },
    discardOperation() {
      for (let i = operation.length - 1; i >= 0; i--) operation[i].fn(operation[i].data);
      operation = null;
    },
    undo() {
      if (!undoStack.length || operation !== null) return;
      const pending = undoStack.pop();
      this.startOperation();
      for (let i = pending.length - 1; i >= 0; i--) pending[i].fn(pending[i].data);
      this.finishOperation(true);
    },
    redo() {
      if (!redoStack.length || operation !== null) return;
      const pending = redoStack.pop();
      this.startOperation();
      for (let i = pending.length - 1; i >= 0; i--) pending[i].fn(pending[i].data);
      this.finishOperation(false);
    },
  };
  const CM = { project, mainViewport: { requestRender() {} }, history };
  const win = { ZoidiumUI: {} };
  const disposers = [];
  const context = {
    PZ, editor: CM, window: win, document: { createElement: () => ({ getContext: () => null }) },
    apis: { modules: { createRequire: () => name => require("../plugins/node-effect/" + name.slice(2)) } },
    getAsset() {}, lifecycle: { onDispose: fn => disposers.push(fn) },
    ui: { registerEditor: () => () => {}, refreshEditors() {}, openWindow() {},
      controls: { note: () => ({ element: { setAttribute() {} } }) } },
  };
  require("../plugins/node-effect/node-effect.js").activate(context);
  return { api: win.ZoidiumNodeEffect, effect, project, history, win, dispose: () => disposers.reverse().forEach(fn => fn()) };
}

test("commit ignores a detached effect and stale undo commands stay harmless", () => {
  const { api, effect, history, dispose } = runtime();
  try {
    api.commit(effect, compile(graph(.8)));
    assert.equal(effect.customProperties[0].get(0), .8);
    assert.equal(history.undoStack.length, 1);
    effect.parent = null;
    const shader = effect.properties.fragShader.get();
    api.commit(effect, compile(graph(.4)));
    assert.equal(effect.customProperties[0].get(0), .8, "a detached effect keeps its shader properties");
    assert.equal(effect.properties.fragShader.get(), shader);
    assert.equal(history.undoStack.length, 1, "a detached commit records no history step");
    assert.equal(history.operation, null);
    assert.doesNotThrow(() => history.undo());
    assert.equal(history.operation, null);
  } finally { dispose(); }
});

test("malformed, unknown and truncated graph metadata never opens the Node Editor", () => {
  const { api, win, dispose } = runtime();
  try {
    const base = compile(model.initialGraph()).shader;
    const effectWith = shader => ({ type: 1, properties: { fragShader: { get: () => shader } } });
    assert.equal(api.graphOf(effectWith("void main(){}")), null, "a plain shader has no graph");
    const marker = base.lastIndexOf("\n" + model.MARKER);
    const plainShader = base.slice(0, marker);
    assert.equal(api.graphOf(effectWith(plainShader + "\n// @zoidium-node-effect {broken\n")), null);
    const unknown = JSON.parse(JSON.stringify(model.initialGraph()));
    unknown.nodes[0].type = "missing";
    const unknownShader = plainShader + "\n" + model.MARKER + JSON.stringify(unknown) + "\n";
    assert.equal(api.graphOf(effectWith(unknownShader)), null);
    assert.equal(api.graphOf(effectWith(base.slice(0, -10))), null);
    assert.ok(win.ZoidiumNodeEffect);
  } finally { dispose(); }
});

test("node commits undo and redo the shader and parameters as one history step", () => {
  const { api, effect, history, win, dispose } = runtime();
  try {
    const initialShader = effect.properties.fragShader.get();
    api.commit(effect, compile(graph(.8)));
    assert.equal(effect.customProperties[0].get(0), .8);
    assert.notEqual(effect.properties.fragShader.get(), initialShader);
    assert.equal(history.undoStack.length, 1);
    assert.equal(history.operation, null);
    api.commit(effect, compile(graph(.8)));
    assert.equal(history.undoStack.length, 1, "an unchanged graph adds no history step");
    history.startOperation();
    assert.throws(() => api.commit(effect, compile(graph(.5))), /Finish the current edit/);
    history.discardOperation();
    assert.equal(effect.customProperties[0].get(0), .8);
    history.undo();
    assert.equal(effect.customProperties[0].get(0), .2);
    assert.equal(effect.properties.fragShader.get(), initialShader);
    assert.equal(history.operation, null);
    history.redo();
    assert.equal(effect.customProperties[0].get(0), .8);
    assert.equal(history.operation, null);
    dispose();
    assert.equal(win.ZoidiumNodeEffect, undefined, "plugin disposal removes the authoring API");
  } finally { dispose(); }
});

test("node position edits skip shader recompilation and property reinstallation", () => {
  const { api, effect, dispose } = runtime();
  try {
    effect.fragmentShaderNeedsUpdate = false;
    const originalProp = effect.customProperties[0];
    const moved = api.graphOf(effect);
    moved.nodes[0].x += 50;
    api.commit(effect, compile(moved));
    assert.equal(effect.fragmentShaderNeedsUpdate, false, "layout-only edit does not trigger shader recompile");
    assert.equal(effect.customProperties[0], originalProp, "unchanged custom properties are not torn down");
  } finally { dispose(); }
});
