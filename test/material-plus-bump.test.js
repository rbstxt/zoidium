"use strict";
require("./migrate-test-apis.js").ensureMainRealmApis();
const test = require("node:test");
const assert = require("node:assert/strict");
const graph = require("../plugins/material-plus/graph-runtime.js")({}, null);

test("Bump wraps height gradients, reverses slopes and retains the base normal at zero strength", () => {
  const height = new Uint8ClampedArray(4 * 4 * 4);
  height.fill(255, 12, 16);
  height.fill(255, 16, 20);
  const params = graph.createNode("bump", "b").params;
  const bake = (settings, normal) => graph.types.bump.evaluate(4, { height, normal }, { ...params, ...settings });
  const pixel = buffer => Array.from(buffer.slice(0, 4));
  assert.deepEqual(pixel(bake({ distance: .5 })), [201, 201, 201, 255]);
  assert.deepEqual(pixel(bake({ distance: .5, invert: 1 })), [54, 54, 201, 255]);
  assert.deepEqual(pixel(bake({ distance: 0 })), [128, 128, 255, 255]);
  const base = bake({ distance: .5 });
  assert.deepEqual(pixel(bake({ strength: 0 }, base)), pixel(base));
});

test("Bump links survive serialization and Output honors linked normal strength", () => {
  const nodes = ["noise", "bump", "float", "output"].map(type => graph.createNode(type, type));
  const link = (from, to, toPort) => ({ from, fromPort: "out", to, toPort });
  const links = [link("noise", "bump", "height"), link("bump", "output", "normal"),
    link("float", "output", "normalStrength")];
  const bake = () => graph.evaluate(JSON.stringify({ nodes, links }), 16, 0, {});
  nodes[2].params.value = 0;
  const flat = bake();
  assert.deepEqual(Object.keys(flat), ["normal"]);
  assert.ok(flat.normal.every((v, i) => v === (i % 4 < 2 ? 128 : 255)));
  nodes[2].params.value = 1;
  assert.notDeepEqual(bake().normal, flat.normal);
  links[2] = link("float", "bump", "strength");
  nodes[2].params.value = 0;
  assert.deepEqual(bake().normal, flat.normal);
});

test("Output samples a linked normal strength mask per pixel", () => {
  const nodes = ["color", "checker", "output"].map(type => graph.createNode(type, type));
  nodes[0].params.color = [.8, .5, 1];
  const links = ["normal", "normalStrength"].map((toPort, index) =>
    ({ from: nodes[index].id, fromPort: "out", to: "output", toPort }));
  const data = { nodes, links };
  const mask = graph.evaluate(data, 16, 0, {}, "checker");
  const { normal } = graph.evaluate(data, 16, 0, {});
  assert.ok(mask.includes(0) && mask.includes(255));
  for (let i = 0; i < mask.length; i += 4) {
    if (mask[i]) assert.ok(normal[i] > 180);
    else assert.equal(normal[i], 128);
  }
});
