"use strict";

// The sketches in the designer block tiles: every block of the three objects
// has one, it draws with finite coordinates, and it draws again only when a
// value or a theme color changed.

const assert = require("node:assert/strict");
const test = require("node:test");
const { loadSuite, readSource } = require("./trapcode-env");

const COLORS = { on: "#fff", off: "#888", back: "#000" };

// Records every canvas call and rejects coordinates that are not numbers.
function fakeCanvas(log) {
  const context = new Proxy({}, {
    get(target, name) {
      if (name in target) return target[name];
      return (...args) => {
        for (const value of args) if (typeof value === "number") assert.ok(Number.isFinite(value), `${String(name)}(${args})`);
        log.push([name, ...args]);
        return { addColorStop() {} };
      };
    },
    set(target, name, value) { target[name] = value; if (/Style$/.test(name)) log.push([name, value]); return true; },
  });
  return { width: 0, height: 0, setAttribute() {}, getContext: (type) => { assert.equal(type, "2d"); return context; } };
}

function withSuite(run) {
  const saved = globalThis.document, log = [];
  globalThis.document = { createElement: () => fakeCanvas(log) };
  try {
    const { PZ, THREE } = loadSuite(["trapcode-common.js", "designer-tiles.js", "designer.js", "particular.js", "form.js", "plexus.js"]);
    THREE.Material = class {};
    run(PZ, PZ.trapcode.designerTiles, log);
  } finally {
    if (saved === undefined) delete globalThis.document; else globalThis.document = saved;
  }
}

function pictures(tiles, log, key, group) {
  log.length = 0;
  assert.equal(tiles.create(key).update(group, 0, COLORS), true);
  return JSON.stringify(log);
}

test("every designer block has a sketch that draws", () => withSuite((PZ, tiles, log) => {
  const targets = [new PZ.object3d.particular.system(), new PZ.object3d.form.instance()];
  for (const kind of [0, 1, 2]) {
    const object = new PZ.object3d.plexus.object();
    object.load({ objectKind: kind, subType: 0, properties: {} });
    targets.push(object);
  }
  const configs = [PZ.object3d.particular, PZ.object3d.form, PZ.object3d.plexus, PZ.object3d.plexus, PZ.object3d.plexus];
  targets.forEach((target, index) => {
    const { blocks, groupFor } = configs[index].designer;
    for (const { key } of blocks(target)) {
      assert.ok(JSON.parse(pictures(tiles, log, key, groupFor(target, key))).length > 6, key);
    }
  });
  assert.equal(tiles.create("unknown"), null);
  assert.equal(tiles.create("toString"), null);
}));

test("every option of a type selector draws its own sketch", () => withSuite((PZ, tiles, log) => {
  const form = new PZ.object3d.form.instance().properties, object = new PZ.object3d.plexus.object().properties;
  const cases = [["base", form.base, "baseFormType", 8], ["geometry", object.geometry, "geometryType", 6],
    ["geometry", object.geometry, "primitiveShape", 5, () => object.geometry.geometryType.set(3)],
    ["effector", object.effector, "effectorType", 7], ["renderer", object.renderer, "rendererType", 5]];
  for (const [key, group, option, count, prepare] of cases) {
    prepare?.();
    const seen = new Set();
    for (let value = 0; value < count; value++) { group[option].set(value); seen.add(pictures(tiles, log, key, group)); }
    // Two sphere bases look the same, and so do primitives and instances.
    assert.ok(seen.size >= count - 1, `${key}.${option}: ${seen.size} of ${count}`);
  }
}));

test("a sketch shows its values and draws again only after a change", () => withSuite((PZ, tiles, log) => {
  const { particle, disperse } = new PZ.object3d.form.instance().properties;
  const tile = tiles.create("particle");
  assert.equal(tile.update(particle, 0, COLORS), true);
  const plain = JSON.stringify(log);
  log.length = 0;
  assert.equal(tile.update(particle, 0, COLORS), false);
  assert.deepEqual(log, [], "an unchanged tile is not drawn");
  particle.sizeRandom.set(100);
  assert.equal(tile.update(particle, 0, COLORS), true);
  assert.notEqual(JSON.stringify(log), plain, "Size Random is visible");
  assert.equal(tile.update(particle, 0, { ...COLORS, on: "#0f0" }), true, "a new theme color");
  const off = pictures(tiles, log, "disperse", disperse);
  assert.ok(off.includes("#888") && !off.includes("#fff"), "muted without an effect");
  disperse.disperse.set(20);
  assert.ok(pictures(tiles, log, "disperse", disperse).includes("#fff"));
}));

test("the tiles use no WebGL context", () => {
  assert.equal(/webgl/i.test(readSource("designer-tiles.js").replace(/\/\*[^]*?\*\//, "")), false);
});
