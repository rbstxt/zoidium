"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildEnv } = require("./optical-flares-fixture.js");
const { resourceCounter } = require("./helpers/resource-counter.js");

test("Optical Flares releases its render resources on unload", () => {
  const counter = resourceCounter();
  const { PZ } = buildEnv(counter);
  const flare = new PZ.object3d.optflares();
  flare.load({ objectType: 0 });
  flare.update(0);
  const matrix = { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };
  flare.quad.onBeforeRender({}, null, { matrixWorldInverse: matrix, projectionMatrix: matrix });
  flare.unload();
  flare.unload();
  counter.assertDisposed();
});

test("an unloaded flare still saves its elements", () => {
  const { PZ } = buildEnv(resourceCounter());
  const flare = new PZ.object3d.optflares();
  flare.load({ objectType: 0 });
  const saved = JSON.stringify(flare);
  flare.unload();
  assert.ok(JSON.parse(saved).stack.length > 0);
  assert.equal(JSON.stringify(flare), saved, "Undo of a deleted clip reloads this data");
});
