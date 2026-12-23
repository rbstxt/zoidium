"use strict";
// GPU coverage helpers: cache keys, coverage-space scaling and the blur plan.
// The WebGL render itself is browser-tested (tolerance probe against the
// CPU reference); these pins keep the key and kernel logic exact in Node.
const test = require("node:test"),
  assert = require("node:assert/strict");
const { scaleEvaluated, signatureOf, blurPlan, MAX_TAP } = require("../plugins/shape-plus/mask-gpu.js");

function entry(extra = {}) {
  return { vertices: [{ point: [10, 20], in: [0, 0], out: [0, 0] }], closed: true, mode: "add", feather: 5, opacity: 1, invert: 0, enabled: true, ...extra };
}

test("scaling maps vertices and feather to coverage pixels", () => {
  const [scaled] = scaleEvaluated([entry()], 0.5);
  assert.deepEqual(scaled.vertices[0].point, [5, 10]);
  assert.deepEqual(scaled.vertices[0].in, [0, 0]);
  assert.equal(scaled.feather, 2.5);
  assert.equal(scaled.mode, "add");
});

test("signatures change with every pixel-affecting input", () => {
  const base = signatureOf(scaleEvaluated([entry()], 1), 100, 80);
  assert.equal(signatureOf(scaleEvaluated([entry()], 1), 100, 80), base);
  assert.notEqual(signatureOf(scaleEvaluated([entry({ feather: 6 })], 1), 100, 80), base);
  assert.notEqual(signatureOf(scaleEvaluated([entry({ mode: "subtract" })], 1), 100, 80), base);
  assert.notEqual(signatureOf(scaleEvaluated([entry({ invert: 1 })], 1), 100, 80), base);
  assert.notEqual(signatureOf(scaleEvaluated([entry({ opacity: 0.5 })], 1), 100, 80), base);
  assert.notEqual(signatureOf(scaleEvaluated([entry({ enabled: false })], 1), 100, 80), base);
  assert.notEqual(signatureOf(scaleEvaluated([entry()], 1), 101, 80), base);
  assert.notEqual(signatureOf(scaleEvaluated([entry()], 0.5), 50, 40), base);
  const moved = entry();
  moved.vertices = [{ point: [11, 20], in: [0, 0], out: [0, 0] }];
  assert.notEqual(signatureOf(scaleEvaluated([moved], 1), 100, 80), base);
  // Names and ids do not affect pixels.
  assert.equal(signatureOf(scaleEvaluated([{ ...entry(), name: "b", id: "x" }], 1), 100, 80),
    signatureOf(scaleEvaluated([{ ...entry(), name: "a", id: "y" }], 1), 100, 80));
});

test("a feather runs as an exact box or on a smaller copy", () => {
  assert.deepEqual(blurPlan(0, 1920, 1080), { level: 0, half: 0.5 });
  assert.deepEqual(blurPlan(3, 1920, 1080), { level: 0, half: 3.5 });
  assert.deepEqual(blurPlan(8, 1920, 1080), { level: 0, half: 8.5 });
  for (const radius of [9, 40, 200, 500, 5000]) {
    const { level, half } = blurPlan(radius, 1920, 1080);
    assert.ok(level > 0 && half <= MAX_TAP + 0.5, `${radius} px stays inside the loop`);
    // The box keeps its width, clamped to the picture like the reference.
    assert.equal(half * 2 ** level, Math.min(radius, 1920) + 0.5);
  }
});
