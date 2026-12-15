"use strict";

// CCFX Voronoi Cell Pattern wraps cell ids by the Tiling cell count. The count
// defaults to 0, so ticking Enable Tiling wrapped by zero and filled the layer
// with NaN. A zero period now leaves the value unwrapped, as uCycle = 0 already
// does for Cycle Evolution, and the CCFX builder applies the same fix.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const shader = read("plugins/ccfx/shaders/part-1-backgrounds-voronoi-cell-pattern.glsl")
  .replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const preset = JSON.parse(read("plugins/ccfx/effects/part-1-backgrounds-voronoi-cell-pattern.json"));

// JS mirrors of the shader's fmod, before and after the guard.
const wrap = (x, y) => x - y * Math.floor(x / y);
const guardedWrap = (x, y) => (y === 0 ? x : wrap(x, y));

test("Voronoi tiling with a zero cell count stays finite", () => {
  const row = preset.customProperties.find((entry) => entry.properties?.name === "uCellsTiling");
  assert.deepEqual(row.objects.map((axis) => axis.keyframes[0].value), [0, 0], "the preset starts at 0 cells");
  assert.ok(Number.isNaN(wrap(-1, 0)), "wrapping a neighbour cell by 0 is NaN");
  assert.equal(guardedWrap(-1, 0), -1);
  for (const [x, y] of [[-1, 4], [5, 4], [2.5, 3]]) assert.equal(guardedWrap(x, y), wrap(x, y));
  assert.match(shader, /float fmod\(float x, float y\) \{\s*if \(y == 0\.0\) return x;/);
  assert.match(shader, /vec2 fmod2\(vec2 x, vec2 y\) \{\s*return vec2\(fmod\(x\.x, y\.x\), fmod\(x\.y, y\.y\)\);/);
  assert.doesNotMatch(shader, /vec2 fmod2\([^)]*\) \{\s*return x - y \* floor/);
});

test("the CCFX builder writes the same Voronoi guard", () => {
  const builder = read("tools/build-ccfx-plugin.js");
  assert.ok(builder.includes("\"part-1-backgrounds-voronoi-cell-pattern\": (source) => source"));
  assert.ok(builder.includes("\"$1    if (y == 0.0) return x;\\n\""));
  assert.ok(builder.includes("\"$1    return vec2(fmod(x.x, y.x), fmod(x.y, y.y));\""));
  assert.match(builder, /writeShader\(shaderFile, fixedShader\(id, normalizedShader\(/);
});
