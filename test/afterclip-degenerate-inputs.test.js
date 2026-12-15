"use strict";

// AfterClip shaders whose own code gives 0 a meaning must not divide by it.
// Line Wave's pixelateY() treats Step <= 0 as no stepping, and Polygon draws a
// circle for N = 0; Line Wave's half-step offset and Shockwave's polygon used
// to divide by those zeros and fill the layer with NaN. The builder applies
// the same guards, so a rebuild keeps them.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const shader = (name) => read("plugins/afterclip/shaders/" + name + ".glsl")
  .replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const builder = read("tools/build-afterclip-plugin.js");

// JS mirror of the Line Wave row choice: the half-step offset, then pixelateY.
function lineWaveRow(y, step, guarded) {
  const h = guarded ? (step > 0 ? 1 / step : 0) : 1 / step;
  const yOffset = y + h * 0.5;
  if (step <= 0) return yOffset;
  return 0.5 + Math.floor((yOffset - 0.5) * step) / step;
}

test("Line Wave keeps Step = 0 finite, as pixelateY intends", () => {
  assert.ok(!Number.isFinite(lineWaveRow(0.3, 0, false)), "the unguarded offset is not finite");
  assert.equal(lineWaveRow(0.3, 0, true), 0.3);
  assert.equal(lineWaveRow(0.3, 11, true), lineWaveRow(0.3, 11, false));
  for (const name of ["afterclip-shape-line-wave", "afterclip-shape-line-wave-mask"]) {
    const source = shader(name);
    assert.match(source, /if \(steps <= 0\.0\) \{\s*return y;/, name + " skips stepping at 0");
    assert.match(source, /float h = Step > 0\.0 \? 1\.0 \/ Step : 0\.0;/, name + " guards the half step");
    assert.doesNotMatch(source, /=\s*1\.0\s*\/\s*Step\s*;/, name + " has no bare 1.0 / Step");
  }
  assert.ok(builder.includes("\"float h = Step > 0.0 ? 1.0 / Step : 0.0;\""), "the builder writes the same guard");
});

test("Shockwave draws a circle for N = 0, like Polygon", () => {
  const guard = /float polygonDistance\(vec2 point, int sides, float radius[^)]*\) \{\s*if \(sides == 0\) \{\s*return length\(point\) - radius;\s*\}/;
  for (const name of ["afterclip-shape-polygon", "afterclip-shape-polygon-echo", "afterclip-shape-shockwave"]) {
    assert.match(shader(name), guard, name + " guards N = 0 before dividing by it");
  }
  assert.ok(builder.includes("normalizedName === \"Shockwave\""), "the builder patches Shockwave");
  assert.ok(builder.includes("if (sides == 0) {\\n        return length(point) - radius;\\n    }"),
    "the builder writes the same guard");
});
