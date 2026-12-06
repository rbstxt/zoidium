"use strict";

// Text+ reference-frame edge cases that need no Three.js runtime.
//
// The frame is only attached when the runtime exposes a WorldUVGenerator, so
// the native UVs and the Material+ layout stay consistent on the same runtime.
// A runtime without one keeps per-glyph bounds, exactly as before the fix.

const assert = require("node:assert/strict");
const test = require("node:test");

const uvReference = require("../plugins/text-plus/text-plus-uv-reference.js");

test("no WorldUVGenerator means no shifting generator and no frame", () => {
  assert.equal(uvReference.worldUvGenerator(undefined), null);
  assert.equal(uvReference.worldUvGenerator({}), null);
  assert.equal(uvReference.usableUvGenerator({}, 3, 4), undefined);
});

test("a zero offset returns the runtime generator unchanged", () => {
  const base = { generateTopUV() {}, generateSideWallUV() {} };
  const THREE = { WorldUVGenerator: base };
  assert.equal(uvReference.usableUvGenerator(THREE, 0, 0), base);
  assert.notEqual(uvReference.usableUvGenerator(THREE, 1, 0), base);
});

test("the nested ExtrudeGeometry generator wins over the legacy alias", () => {
  const nested = { generateTopUV() {}, generateSideWallUV() {} };
  const legacy = { generateTopUV() {}, generateSideWallUV() {} };
  const THREE = { ExtrudeGeometry: { WorldUVGenerator: nested }, WorldUVGenerator: legacy };
  assert.equal(uvReference.worldUvGenerator(THREE), nested);
});

test("the shifting generator offsets caps on both axes and walls on one", () => {
  const base = {
    generateTopUV(_geometry, _vertices, ...corners) {
      return corners.map((index) => ({ x: index, y: index + 10 }));
    },
    generateSideWallUV(_geometry, vertices, a) {
      return [{ x: vertices[a * 3], y: 0 }];
    },
  };
  const generator = uvReference.usableUvGenerator(
    { WorldUVGenerator: base },
    5,
    7
  );
  assert.deepEqual(
    generator.generateTopUV(null, null, 1, 2, 3),
    [
      { x: 6, y: 18 },
      { x: 7, y: 19 },
      { x: 8, y: 20 },
    ]
  );
  // A wall whose first two vertices share y runs along x and takes the x
  // offset; a wall that changes y takes the y offset, as WorldUVGenerator
  // itself decides with its 0.01 comparison.
  const alongX = [0, 0, 0, 4, 0, 0];
  assert.deepEqual(
    generator.generateSideWallUV(null, alongX, 0, 1),
    [{ x: 5, y: 0 }]
  );
  const alongY = [0, 0, 0, 0, 2, 0];
  assert.deepEqual(
    generator.generateSideWallUV(null, alongY, 0, 1),
    [{ x: 7, y: 0 }]
  );
});

test("attachReference needs a valid unit and bounds", () => {
  const geometry = {};
  assert.equal(uvReference.attachReference(geometry, { x: 1, y: 2 }, null), false);
  assert.equal(
    uvReference.attachReference(geometry, null, { min: [0, 0, 0], max: [1, 1, 1] }),
    false
  );
  assert.equal(
    uvReference.attachReference(geometry, { x: 1, y: 2 }, { empty: true, min: [0, 0, 0], max: [1, 1, 1] }),
    false
  );
  assert.equal(geometry.__zoidiumUvReference, undefined);
  assert.equal(
    uvReference.attachReference(geometry, { x: 1, y: 2 }, { min: [0, 0, 0] }),
    false
  );
  assert.equal(
    uvReference.attachReference(geometry, { x: 1, y: 2 }, {
      min: [-1, -2, 0],
      max: [30, 40, 3],
    }),
    true
  );
  assert.deepEqual(geometry.__zoidiumUvReference, {
    offsetX: 1,
    offsetY: 2,
    bounds: { minX: -1, minY: -2, minZ: 0, maxX: 30, maxY: 40, maxZ: 3 },
  });
});
