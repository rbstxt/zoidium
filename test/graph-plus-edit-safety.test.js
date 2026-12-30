"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { loadModule, makeHistory, makeFakePZ, keyEl } = require("./graph-plus-harness.js");

function proto() {
  const { GraphPlus } = loadModule({
    navigator: {},
    console: { warn() {}, error() {}, log() {} },
  });
  const PZ = makeFakePZ();
  return GraphPlus.__test.gpDefineGraphEditor(PZ).graph.prototype;
}

test("failed Graph+ operations still finish their history operation", () => {
  const graph = proto();
  for (const [key, method] of [
    ["Delete", "deleteKeyframes"],
    ["t", "toggleContinuousTangents"],
    ["i", "toggleInterpolation"],
    ["r", "resetHandles"],
  ]) {
    const history = makeHistory();
    const self = {
      editor: { history },
      selectedKeys: () => [keyEl(1, 1, "a")],
      [method]: () => { throw new Error(method + " failed"); },
    };
    assert.throws(() => graph.keydown.call(self, { key, stopPropagation() {} }), new RegExp(method + " failed"));
    assert.equal(history.ops, 1);
    assert.equal(history.finished, 1, key + " closes its history operation");
  }

  const history = makeHistory();
  let calls = 0;
  const self = {
    editor: { history },
    selectedKeys: () => [keyEl(1, 1, "a"), keyEl(2, 2, "b")],
    propertyOps: {
      setTween() {
        calls += 1;
        if (calls === 2) throw new Error("easing failed");
      },
    },
    updateStatus() {},
  };
  assert.throws(() => graph.applyEasingToSelected.call(self, 7), /easing failed/);
  assert.equal(history.finished, 1, "easing closes its history operation");

  const nudgeHistory = makeHistory();
  const nudge = {
    editor: { history: nudgeHistory },
    selectedKeys: () => [keyEl(1, 1, "a")],
    zoomY: 1,
    refreshAdjacentCurves() {},
    finishMovingKeyframes() { throw new Error("move failed"); },
    updateStatus() {},
  };
  assert.throws(() => graph.keydown.call(nudge, {
    key: "ArrowRight", stopPropagation() {}, preventDefault() {},
  }), /move failed/);
  assert.equal(nudgeHistory.finished, 1, "arrow nudge closes its history operation");
});

test("malformed Graph+ clipboard data is ignored without throwing", () => {
  const graph = proto();
  const malformed = [
    "null",
    "[null]",
    "[]",
    '[{"baseType":"propertyList","data":null}]',
    '[{"baseType":"propertyList","data":{"Position.X":[null]}}]',
    '[{"baseType":"propertyList","data":{"Position.X":"bad"}}]',
    '[{"baseType":"propertyList","data":{"Position.X":[{"frame":null}]}}]',
    '{"baseType":"propertyList","data":{}}',
  ];
  for (const clipboard of malformed) {
    const history = makeHistory();
    let pasted = 0;
    const self = {
      editor: { history, playback: { currentFrame: 10 } },
      propGroups: () => [{ style: { display: "" }, pz_object: { definition: { name: "Position.X" } } }],
      propertyOps: { pasteKeyframes: () => { pasted += 1; } },
      ensureAnimated() {},
      updateStatus() {},
      _clipCache: clipboard,
    };
    assert.doesNotThrow(() => graph.pasteAtPlayhead.call(self), clipboard);
    assert.equal(pasted, 0, clipboard);
    assert.equal(history.ops, 0, clipboard);
  }
});

test("valid Graph+ clipboard data still pastes and a detached target closes history", () => {
  const graph = proto();
  const history = makeHistory();
  const writes = [];
  const prop = { definition: { name: "Position.X" }, animated: true };
  const self = {
    editor: { history, playback: { currentFrame: 10 } },
    propGroups: () => [{ style: { display: "" }, pz_object: prop, pz_frameOffset: 0 }],
    propertyOps: { pasteKeyframes: (target, list, shift) => writes.push([target, list, shift]) },
    ensureAnimated() {},
    updateStatus() {},
    _clipCache: '[{"baseType":"propertyList","data":{"Position.X":[{"frame":2,"value":3}]}}]',
  };
  graph.pasteAtPlayhead.call(self);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], prop);
  assert.equal(writes[0][2], 8);
  assert.equal(history.finished, 1);

  const brokenHistory = makeHistory();
  const detached = {
    get definition() { throw new TypeError("detached property"); },
  };
  const broken = {
    editor: { history: brokenHistory, playback: { currentFrame: 10 } },
    propGroups: () => [{ style: { display: "" }, pz_object: detached, pz_frameOffset: 0 }],
    propertyOps: { pasteKeyframes() { throw new Error("must not paste"); } },
    ensureAnimated() {},
    updateStatus() {},
    _clipCache: '[{"baseType":"propertyList","data":{"Position.X":[{"frame":2,"value":3}]}}]',
  };
  assert.doesNotThrow(() => graph.pasteAtPlayhead.call(broken));
  assert.equal(brokenHistory.ops, 1);
  assert.equal(brokenHistory.finished, 1);
});

test("failed toolbar, handle and double-click edits finish their history operation", () => {
  const graph = proto();

  const tangentHistory = makeHistory();
  const tangent = {
    editor: { history: tangentHistory },
    selectedKeys: () => [keyEl(1, 1, "a")],
    setContinuousTangentExact() { throw new Error("tangent failed"); },
    updateStatus() {},
  };
  assert.throws(() => graph.setTangentsOnSelected.call(tangent, false), /tangent failed/);
  assert.equal(tangentHistory.finished, 1);

  const handleHistory = makeHistory();
  const kfEl = keyEl(1, 2, "a");
  const handleEl = { addEventListener() {} };
  const handleSelf = {
    editor: { history: handleHistory },
    propertyOps: { setControlPoints() { throw new Error("handle failed"); } },
  };
  graph.attachHandleHandlers.call(handleSelf, handleEl, 0, kfEl);
  assert.throws(() => handleEl._g2double({
    stopPropagation() {}, preventDefault() {},
  }), /handle failed/);
  assert.equal(handleHistory.finished, 1);

  const clickHistory = makeHistory();
  const prop = {
    animated: true,
    expression: null,
    get: () => 0,
    hasKeyframe() { throw new Error("probe failed"); },
  };
  const gel = { pz_object: prop, pz_valueScale: 1, pz_frameOffset: 0, style: { display: "" } };
  const clickSelf = {
    editor: { history: clickHistory, playback: { currentFrame: 0 } },
    propGroups: () => [gel],
    selectedKeys: () => [],
    _selectedAxes: null,
    svg: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) },
    centerX: 0, centerY: 0, zoomX: 1, zoomY: 1, width: 100, height: 100,
    screenToGraph: (x, y) => ({ x, y }),
    snapFrame: frame => frame,
    updateStatus() {},
  };
  assert.throws(() => graph.onSvgDoubleClick.call(clickSelf, {
    button: 0, target: null, clientX: 50, clientY: 50,
  }), /probe failed/);
  assert.equal(clickHistory.finished, 1);
});

test("detached keyframe elements are skipped by Graph+ key edits", () => {
  const graph = proto();
  const detached = { parentElement: null, pz_object: { frame: 1, value: 1, tween: 1, controlPoints: [] } };
  const self = {
    propertyOps: {
      deleteKeyframe() { throw new Error("must not delete"); },
      setContinuousTangent() { throw new Error("must not link"); },
      setTween() { throw new Error("must not tween"); },
      setControlPoints() { throw new Error("must not set handles"); },
    },
    updateLegend() {},
  };
  for (const name of ["deleteKeyframes", "toggleContinuousTangents", "toggleInterpolation", "resetHandles"]) {
    assert.doesNotThrow(() => graph[name].call(self, [detached]), name);
  }
  const history = makeHistory();
  const easing = {
    editor: { history },
    selectedKeys: () => [detached],
    propertyOps: self.propertyOps,
    updateStatus() {},
  };
  assert.doesNotThrow(() => graph.applyEasingToSelected.call(easing, 7));
  assert.equal(history.finished, 1);
});

test("Graph+ copy pastes duplicate-named curves by property address", () => {
  const { GraphPlus } = loadModule({ navigator: {} });
  const PZ = makeFakePZ();
  PZ.package = class Package {
    constructor(data, baseType) { this.data = data; this.baseType = baseType; }
    toJSON() { return { data: this.data, baseType: this.baseType, assets: [] }; }
  };
  const proto = GraphPlus.__test.gpDefineGraphEditor(PZ).graph.prototype;
  const history = makeHistory();
  const keyB = { frame: 2, value: 7 };
  const makeProp = (address, selected) => {
    const _keys = { getElementsByClassName: name => (name === "selected" ? selected.map(key => ({ pz_object: key })) : []) };
    return { definition: { name: "Position.X" }, animated: true, expression: null, getAddress: () => address.split("."), _keys };
  };
  const propA = makeProp("0.1.0.0", []);
  const propB = makeProp("0.1.0.1", [keyB]);
  const groups = [propA, propB].map(prop => ({ pz_object: prop, style: { display: "" }, _keys: prop._keys, pz_frameOffset: 0 }));
  const writes = [];
  const self = {
    editor: { history, playback: { currentFrame: 10 } },
    propGroups: () => groups,
    axisInfo: () => ({ axis: "X" }),
    updateStatus() {},
    ensureAnimated() {},
    propertyOps: { pasteKeyframes: (target, list, shift) => writes.push([target, list, shift]) },
  };
  proto.copySelected.call(self);
  const copied = JSON.parse(self._clipCache);
  assert.equal(copied[0].baseType, "propertyList");
  assert.equal(copied[0].tracks[0].address, "0.1.0.1");
  proto.pasteAtPlayhead.call(self);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], propB, "copy paste keeps the source property address");
  assert.equal(writes[0][1][0].value, 7);
  assert.equal(writes[0][2], 8);

  // A keyframe payload copied from the native timeline carries tracks too.
  writes.length = 0;
  self._clipCache = JSON.stringify([{
    baseType: "propertyList", assets: [],
    data: { "Position.X": [{ frame: 4, value: 3 }] },
    tracks: [{ name: "Position.X", address: "0.1.0.1", keyframes: [{ frame: 4, value: 3 }] }],
  }]);
  proto.pasteAtPlayhead.call(self);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], propB, "pasted native tracks keep their source property address");

  // Point 1 of another mask takes the keys, although its curve has another name.
  writes.length = 0;
  propA.definition.name = "a X";
  propA.getAddress = () => ["0", "zoidiumMasks", "m1", "0", "path", "0", "0"];
  propB.definition.name = "a Y";
  propB.getAddress = () => ["0", "zoidiumMasks", "m1", "0", "path", "0", "1"];
  const track = (name, place) => ({ name, address: "0.zoidiumMasks.m2.0.path.0." + place, keyframes: [{ frame: 0, value: place }] });
  self._clipCache = JSON.stringify([{ baseType: "propertyList", assets: [], data: {}, tracks: [track("e Y", 1), track("e X", 0)] }]);
  proto.pasteAtPlayhead.call(self);
  assert.deepEqual(writes.map(([target, list]) => [target.definition.name, list[0].value]), [["a Y", 1], ["a X", 0]]);
});
