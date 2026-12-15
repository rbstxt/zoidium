"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = path.resolve(__dirname, "..");

function load() {
  const sandbox = { module: { exports: {} }, console, PZ: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, "zoidium/plugin-apis.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, "plugins/graph-plus/graph-plus.js"), "utf8"), sandbox);
  const plugin = sandbox.module.exports;
  if (plugin.__test.loadDependencies) plugin.__test.loadDependencies({
    apis: sandbox.ZoidiumPluginApis,
    getAsset: (_kind, file) => fs.readFileSync(path.join(root, file), "utf8"),
  });
  return plugin;
}

function graph() {
  const PZ = {
    ui: { panel: function () {}, splitPanel: function () {} },
    tween: { correctCurve: () => 0.5, easingList: [{}, { fn: (u) => u }, { fn: (u) => u * u }] },
  };
  return load().__test.gpDefineGraphEditor(PZ).graph.prototype;
}

test("graph shortcuts leave editable targets and composition alone", () => {
  let frames = 0;
  const instance = { frameSelected() { frames++; } };
  const event = extra => ({ key: "f", stopPropagation() {}, ...extra });
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    graph().keydown.call(instance, event(composition));
    assert.equal(frames, 0);
  }
  const target = { closest: () => ({}) };
  graph().keydown.call(instance, event({ target }));
  assert.equal(frames, 0);
  graph().keydown.call(instance, event({ target: { closest: () => null } }));
  assert.equal(frames, 1);
});

test("window space listener ignores text editing and still clears on keyup", () => {
  const listeners = {}, win = { addEventListener(type, fn) { listeners[type] = fn; } };
  const instance = { _win: () => win, _spaceDown: false };
  graph()._ensureSpaceListeners.call(instance);
  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { target: { closest: () => ({}) } }]) {
    listeners.keydown({ code: "Space", ...extra });
    assert.equal(instance._spaceDown, false);
  }
  listeners.keydown({ code: "Space" });
  assert.equal(instance._spaceDown, true);
  listeners.keyup({ code: "Space", isComposing: true });
  assert.equal(instance._spaceDown, false);
});

function curve(right, left = { frame: 2, value: 3, controlPoints: [[-2, 1], [4, 6]] }) {
  const attributes = {};
  const group = { pz_valueScale: 2, pz_frameOffset: 5, pz_color: "red", style: { display: "none" } };
  graph().updateCurve.call({ options: { curveLineWidth: 2.5 } }, {
    parentElement: { parentElement: group },
    setAttributeNS: (_ns, name, value) => { attributes[name] = value; },
  }, left, right);
  return attributes;
}

const right = { frame: 12, value: 8, controlPoints: [[-4, 2], [2, 3]] };
test("Graph+ curve rendering pins linear, hold and corrected Bezier paths", () => {
  assert.deepEqual(curve({ ...right, tween: 1 }), {
    stroke: "red", "stroke-width": "2.5px", opacity: "0.15", d: "M 2 -6 L 12 -16",
  });
  assert.equal(curve({ ...right, tween: 0 }).d, "M 2 -6 L 12 -6 L 12 -16");
  assert.equal(curve({ ...right, tween: 257 }).d, "M 2 -6 C 4 -12, 10 -18, 12 -16");
  assert.equal(curve({ ...right, tween: 1, value: "text" }, { frame: NaN, value: 1 }).d, "M 0 0");
});

test("Graph+ adaptive easing vertices use the playback function", () => {
  const values = curve({ ...right, tween: 2 }).d.match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.ok(values.length > 40);
  for (let i = 0; i < values.length; i += 2) {
    const u = (values[i] - 2) / 10;
    assert.ok(Math.abs(values[i + 1] + (3 + 5 * u * u) * 2) < 1e-10);
  }
});

test("Graph+ curves and handles stay finite when bezier control points are missing or non-finite", () => {
  assert.equal(curve({ ...right, tween: 257, controlPoints: [[NaN, 0], [10, 0]] }).d, "M 2 -6 L 12 -16");
  assert.equal(curve({ ...right, tween: 257, controlPoints: undefined }).d, "M 2 -6 L 12 -16");
  const attrs = [];
  const makeChild = () => ({ style: {}, setAttributeNS: (_ns, key, value) => attrs.push([key, value]) });
  const gel = { pz_valueScale: 1, _keys: { children: [] }, style: {} };
  const handle = {
    pz_object: { value: 3, frame: 10, tween: 257, continuousTangent: true,
      controlPoints: [[NaN, 0], [10, Infinity]] },
    style: {},
    setAttributeNS() {},
    children: [makeChild(), makeChild(), makeChild(), makeChild()],
    parentElement: { parentElement: gel },
  };
  assert.doesNotThrow(() => graph().updateHandles.call({ options: { handleSize: 9 }, zoomX: 1, zoomY: 1 }, handle));
  for (const [key, value] of attrs) {
    if (["cx", "cy", "rx", "ry", "x1", "y1", "x2", "y2"].includes(key)) {
      assert.ok(Number.isFinite(Number(value)), key + " must be finite but was " + value);
    }
  }
  const missing = { ...handle, pz_object: { ...handle.pz_object, controlPoints: undefined } };
  assert.doesNotThrow(() => graph().updateHandles.call({ options: { handleSize: 9 }, zoomX: 1, zoomY: 1 }, missing));
});

test("Graph+ curve coordinates remain finite at extreme anisotropic zoom", () => {
  const attributes = {};
  const group = { pz_valueScale: 2, pz_frameOffset: 5, style: {} };
  graph().updateCurve.call({ options: { curveLineWidth: 2 }, centerX: 10, centerY: 0, zoomX: 1.91, zoomY: 0.007 }, {
    parentElement: { parentElement: group },
    setAttributeNS: (_ns, name, value) => { attributes[name] = value; },
  }, { frame: 2, value: 3 }, { frame: 12, value: 8, tween: 1 });
  const numbers = attributes.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.ok(numbers.every(Number.isFinite));
  assert.ok(Math.abs(numbers[0] * 1.91 + 5 - 2) < 1e-10);
  assert.ok(Math.abs(numbers[1] * 0.007 + 6) < 1e-10);
  assert.equal(attributes.transform, "translate(5 0) scale(1.91 0.007)");
});
