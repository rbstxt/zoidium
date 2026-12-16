"use strict";

// Optical Flares: projection input that is not finite, and repeated load and
// unload of flares without a project.

const assert = require("node:assert/strict");
const test = require("node:test");

const math = require("../plugins/optical-flares/optflares-math.js");
const { buildEnv } = require("./optical-flares-fixture.js");
const { resourceCounter } = require("./helpers/resource-counter.js");

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const PERSPECTIVE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1.002, -1, 0, 0, -0.2002, 0];
const plain = value => JSON.parse(JSON.stringify(value));
const state = overrides => math.screenState({ world: [0, 0, -10], view: IDENTITY, proj: PERSPECTIVE,
  margin: 0.25, aspect: 16 / 9, reference: 10, falloff: 1, ...overrides });

function createFlare(PZ, data) {
  const flare = new PZ.object3d.optflares();
  flare.type = 13;
  flare.load(data);
  return flare;
}

test("sources and matrices that are not finite hide the flare", () => {
  assert.ok(state({}));
  for (const world of [[NaN, 0, -10], [0, NaN, -10], [0, 0, NaN], [Infinity, 0, -10], [0, 0, -Infinity]]) {
    assert.equal(state({ world }), null, String(world));
  }
  assert.equal(state({ view: IDENTITY.map(() => NaN) }), null);
  assert.equal(state({ view: IDENTITY.map(() => 0) }), null, "a collapsed camera sees nothing");
});

test("the edge fade falls from one to zero and stays in range", () => {
  for (const margin of [0.25, 2]) {
    let previous = 1;
    for (let x = 0; x <= 4; x += 0.05) {
      const fade = math.sourceFade({ x, y: 0, z: 0 }, margin);
      assert.ok(fade >= 0 && fade <= previous, `${margin} at ${x}`);
      assert.equal(math.sourceFade({ x: 0, y: -x, z: 0 }, margin), fade, "all edges act the same");
      previous = fade;
    }
    assert.equal(previous, 0);
  }
  for (const margin of [0, -1, NaN, undefined]) {
    assert.equal(math.sourceFade({ x: 1, y: 0, z: 0 }, margin), 1);
    assert.equal(math.sourceFade({ x: 1.0001, y: 0, z: 0 }, margin), 0, "no margin is a hard edge");
  }
});

test("distance scaling stays in its limits at zero and extreme distances", () => {
  for (const [distance, reference, falloff] of [[0, 10, 2], [1e30, 10, 2], [10, 0, 2], [0, 0, 1],
    [1e-30, 1e30, 2], [5, 10, -2]]) {
    const scale = math.distanceScale(distance, reference, falloff);
    assert.ok(scale >= 0.05 && scale <= 20, `${distance} ${reference} ${falloff}: ${scale}`);
  }
  assert.equal(math.distanceScale(0, 0, 0), 1);
  assert.ok(math.offsetToLayout([5, 5], 0).every(Number.isFinite));
});

test("a flare survives repeated unload, save and reload", () => {
  const counter = resourceCounter(), { PZ } = buildEnv(counter);
  const flare = createFlare(PZ, { objectType: 1 }), saved = plain(flare);
  flare.unload();
  counter.assertDisposed();
  flare.unload();
  counter.assertDisposed();
  assert.deepEqual(plain(flare), saved, "Undo reads the saved data after the unload");
  flare.load(saved);
  assert.deepEqual(plain(flare), saved);
  assert.equal(flare.isLive(), true);
  flare.unload();
  counter.assertDisposed();
  assert.equal(flare.isLive(), false);
});

test("a second load replaces the stack and creates no extra GPU resources", () => {
  const counter = resourceCounter(), { PZ } = buildEnv(counter);
  const flare = createFlare(PZ, { objectType: 1 });
  const quad = flare.quad, material = flare.material;
  flare.load({ objectType: 1, stack: [] });
  assert.equal(flare.stack.length, 0);
  assert.equal(flare.quad, quad);
  assert.equal(flare.material, material);
  flare.unload();
  counter.assertDisposed();
});

test("missing and damaged flare data load as a usable flare", () => {
  const { PZ } = buildEnv();
  for (const data of [undefined, null, {}, "text", { objectType: "1" }, { objectType: 999 }, { properties: null },
    { stack: null }, { stack: {} }]) {
    const flare = createFlare(PZ, data);
    assert.ok(flare.stack.length > 0, JSON.stringify(data));
    const reloaded = createFlare(PZ, plain(flare));
    assert.deepEqual(plain(reloaded), plain(flare));
    flare.unload();
    reloaded.unload();
  }
});

test("a world position needs a live three.js object", () => {
  const read = require("../plugins/optical-flares/optflares-world.js")({});
  for (const object of [null, undefined, {}, { threeObj: null }]) {
    assert.equal(read(object, false), null);
    assert.equal(read(object, true), null);
  }
});
