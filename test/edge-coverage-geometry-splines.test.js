"use strict";

// Geometry+ spline invariants: properties that every interpolation mode must
// keep for any control points, instead of sampled values of one curve.

const assert = require("node:assert/strict");
const test = require("node:test");

const spline = require("../plugins/geometry-plus/spline-math.js");
const helpers = require("../plugins/geometry-plus/geometry-helpers.js");

const MODES = ["Linear", "Catmull-Rom", "Akima", "B-Spline"];
const AMOUNTS = [0, 0.01, 0.25, 1 / 3, 0.5, 0.77, 0.999, 1];
const POINTS = [[-20, 3, 0], [0, 20, 5], [20, 0, -8], [26, -14, 2], [3, -30, 9], [-11, -6, 4]];
const close = (a, b, epsilon, label) => a.forEach((value, i) =>
  assert.ok(Math.abs(value - b[i]) <= epsilon, `${label}: ${a} and ${b}`));
const sample = (points, mode, amount, closed, tension = 1) =>
  spline.sampleSplineCurve(points, mode, amount, closed, tension);

test("closed curves end where they start for every mode and point count", () => {
  for (const mode of MODES) for (let count = 2; count <= POINTS.length; count++) {
    const points = POINTS.slice(0, count);
    close(sample(points, mode, 0, true), sample(points, mode, 1, true), 1e-9, `${mode} ${count}`);
    close(sample(points, mode, 1 - 1e-9, true), sample(points, mode, 0, true), 1e-5, `${mode} ${count} seam`);
  }
});

test("a closed curve has the same shape from every first control point", () => {
  const count = POINTS.length, rotated = [...POINTS.slice(1), POINTS[0]];
  for (const mode of MODES) for (let step = 0; step < count * 4; step++) {
    const amount = step / (count * 4);
    close(sample(rotated, mode, amount, true), sample(POINTS, mode, (amount + 1 / count) % 1, true), 1e-9,
      `${mode} ${amount}`);
  }
});

test("open curves start and end at the outer control points", () => {
  for (const mode of MODES) for (let count = 2; count <= POINTS.length; count++) {
    const points = POINTS.slice(0, count);
    close(sample(points, mode, 0, false), points[0], 1e-9, `${mode} ${count} start`);
    close(sample(points, mode, 1, false), points.at(-1), 1e-5, `${mode} ${count} end`);
  }
});

test("moving all control points moves the curve by the same amount", () => {
  const offset = [100, -40, 7], moved = POINTS.map(point => point.map((value, i) => value + offset[i]));
  for (const mode of MODES) for (const closed of [false, true]) for (const amount of AMOUNTS) {
    close(sample(moved, mode, amount, closed),
      sample(POINTS, mode, amount, closed).map((value, i) => value + offset[i]), 1e-9, `${mode} ${closed} ${amount}`);
  }
});

test("coincident control points keep the curve on that point", () => {
  const points = Array.from({ length: 5 }, () => [4, -2, 9]);
  for (const mode of MODES) for (const closed of [false, true]) for (const tension of [0, 1, 2]) {
    for (const amount of AMOUNTS) close(sample(points, mode, amount, closed, tension), points[0], 1e-9, mode);
  }
});

test("sampling never changes the control points", () => {
  const points = POINTS.map(point => Object.freeze(point.slice()));
  Object.freeze(points);
  for (const mode of MODES) for (const closed of [false, true]) {
    const first = sample(points, mode, 0, closed);
    first[0] += 1;
    assert.deepEqual(points, POINTS);
  }
});

test("thickness gradients do not depend on the stored stop order", () => {
  const stops = [{ position: 0.2, color: "rgba(255,0,0,1)" }, { position: 0.5, color: "rgba(51,0,0,1)" },
    { position: 0.9, color: "rgba(255,0,0,0.5)" }];
  for (const amount of [-1, ...AMOUNTS, 2, NaN]) {
    const value = spline.sampleThicknessGradient(stops, amount);
    assert.ok(value >= 0 && value <= 1);
    assert.equal(spline.sampleThicknessGradient(stops.slice().reverse(), amount), value);
  }
  const step = [{ position: 0.5, color: "rgba(0,0,0,1)" }, { position: 0.5, color: "rgba(255,0,0,1)" }];
  assert.equal(spline.sampleThicknessGradient(step, 0.49), 0);
  assert.equal(spline.sampleThicknessGradient(step, 0.51), 1);
  for (const empty of [null, undefined, {}, []]) assert.equal(spline.sampleThicknessGradient(empty, 0.5), 1);
});

test("vector normalization falls back to an independent copy", () => {
  const fallback = [0, 1, 0];
  for (const value of [[0, 0, 0], [1e-12, 0, 0], [NaN, 0, 0], [Infinity, 0, 0]]) {
    const result = spline.normalize3(value, fallback);
    assert.deepEqual(result, fallback);
    assert.notEqual(result, fallback);
  }
  assert.ok(Math.abs(Math.hypot(...spline.normalize3([3e150, 4e150, 0], fallback)) - 1) < 1e-12);
});

test("integer settings stay inside their limits for non-finite values", () => {
  for (const value of [NaN, Infinity, -Infinity, undefined, "x", {}]) {
    assert.equal(helpers.integerValue(value, 8, 3, 32), 8);
  }
  for (const [value, expected] of [[null, 3], ["12.6", 13], [1e9, 32], [-1e9, 3], [[], 3]]) {
    assert.equal(helpers.integerValue(value, 8, 3, 32), expected, String(value));
  }
  assert.equal(helpers.integerValue(1e9, 8, 3, NaN), 1e9, "an unusable maximum is ignored");
});

test("a detached property change does not throw", () => {
  const detached = Object.defineProperty({}, "parentObject", { get() { throw new Error("detached"); } });
  for (const receiver of [undefined, null, {}, detached]) {
    assert.doesNotThrow(() => helpers.markGeometryDirty.call(receiver));
  }
});
