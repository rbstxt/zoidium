"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { install } = require("../plugins/core/graph-keyframe-paste");

function makeFixture() {
  class KeyframesProp {
    constructor(name, address, frameOffset = 0) {
      this.definition = { name };
      this._address = address;
      this.frameOffset = frameOffset;
    }
    getAddress() { return this._address; }
  }
  class Package {
    constructor(data, baseType) { this.data = data; this.baseType = baseType; }
    toJSON() { return { baseType: this.baseType, assets: [], data: this.data }; }
  }
  class Graph {
    keydown() { return "native"; }
  }
  let clipboard = "";
  const host = {
    navigator: {
      clipboard: {
        writeText(text) { clipboard = text; },
        async readText() { return clipboard; },
      },
    },
  };
  const PZ = {
    package: Package,
    property: { dynamic: { keyframes: KeyframesProp } },
    ui: { graph: Graph },
  };
  assert.equal(install(PZ, host), true);
  return {
    PZ, KeyframesProp, Graph,
    readClipboard: () => clipboard,
    writeClipboard: text => { clipboard = text; },
  };
}

function row(prop, selected) {
  return {
    pz_object: prop,
    children: [{}, { getElementsByClassName: name => (name === "selected" ? selected : []) }],
  };
}

function graphFor(f, props) {
  const graph = new f.Graph();
  const pasted = [];
  graph.svg = { children: [{}, {}, ...props.map(prop => row(prop, graph._selected?.[prop] || [])), {}] };
  graph._rows = graph.svg.children.slice(2, -1);
  graph.editor = {
    playback: { currentFrame: 50 },
    history: { startOperation() {}, finishOperation() {} },
  };
  graph.propertyOps = { pasteKeyframes(prop, keys, offset) { pasted.push({ prop, keys, offset }); } };
  graph.pasted = pasted;
  return graph;
}

function select(graph, prop, keys) {
  const target = graph._rows.find(item => item.pz_object === prop);
  target.children[1] = { getElementsByClassName: name => (name === "selected" ? keys.map(key => ({ pz_object: key })) : []) };
}

test("graph paste sends duplicate-named keyframes to their source property address", async () => {
  const f = makeFixture();
  const propA = new f.KeyframesProp("X", [0, 1, 0, 0]);
  const propB = new f.KeyframesProp("X", [0, 1, 0, 1]);
  const graph = graphFor(f, [propA, propB]);
  const event = { ctrlKey: true, key: "c", stopPropagation() {} };
  select(graph, propB, [{ frame: 10, value: 77 }]);
  await graph.keydown(event);
  assert.ok(f.readClipboard().includes("0.1.0.1"));
  graph.pasted.length = 0;
  await graph.keydown({ ctrlKey: true, key: "v", stopPropagation() {} });
  assert.equal(graph.pasted.length, 1);
  assert.equal(graph.pasted[0].prop, propB);
  assert.equal(graph.pasted[0].offset, 40);

  // Copying both duplicate-named rows pastes both sets, each to its own row.
  select(graph, propA, [{ frame: 10, value: 11 }]);
  await graph.keydown(event);
  graph.pasted.length = 0;
  await graph.keydown({ ctrlKey: true, key: "v", stopPropagation() {} });
  assert.deepEqual(graph.pasted.map(item => [item.prop, item.keys[0].value]),
    [[propA, 11], [propB, 77]]);
});

test("graph paste keeps name matching for older clipboard payloads", async () => {
  const f = makeFixture();
  const propA = new f.KeyframesProp("X", [0, 1, 0, 0]);
  const graph = graphFor(f, [propA]);
  f.writeClipboard(JSON.stringify([{
    baseType: "propertyList",
    assets: [],
    data: { X: [{ frame: 4, value: 5 }] },
  }]));
  await graph.keydown({ ctrlKey: true, key: "v", stopPropagation() {} });
  assert.equal(graph.pasted.length, 1);
  assert.equal(graph.pasted[0].prop, propA);
  assert.equal(graph.pasted[0].offset, 46);
});

test("other graph keys still use the native handler", async () => {
  const f = makeFixture();
  const graph = graphFor(f, []);
  assert.equal(await graph.keydown({ key: "f", stopPropagation() {} }), "native");
});
