"use strict";

// The Smart Motion Blur Lite estimator receives Motion Sensitivity from the
// effect and from the analysis worker. A value that is not a finite number
// must estimate no motion, the same as 0, instead of throwing from the
// pyramid loop. Finite values keep their existing fields.

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  estimate,
  createSmoothEstimator,
} = require("../plugins/smart-motion-blur-lite/estimator.js");

const W = 48;
const H = 32;

function frame(left) {
  const pixels = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = 4 * (y * W + x);
      const inside = x >= left && x < left + 10 && y >= 10 && y < 22;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = inside ? 230 : 20;
      pixels[i + 3] = 255;
    }
  }
  return pixels;
}

function motion(field) {
  let total = 0;
  for (let i = 0; i < field.data.length; i += 4) total += Math.abs(field.data[i]) + Math.abs(field.data[i + 1]);
  return total;
}

function allFinite(field) {
  return Array.from(field.data).every(Number.isFinite);
}

test("a non-finite sensitivity estimates no motion instead of throwing", () => {
  const current = frame(20);
  const previous = frame(14);
  const still = estimate(current, previous, W, H, 0);
  for (const value of [NaN, Infinity, -Infinity, undefined]) {
    const field = estimate(current, previous, W, H, value);
    assert.equal(field.width, still.width, String(value));
    assert.equal(field.height, still.height, String(value));
    assert.ok(allFinite(field), String(value));
    assert.equal(motion(field), 0, String(value));
  }
});

test("the smooth estimator treats a non-finite sensitivity as 0", () => {
  const current = frame(20);
  const previous = frame(14);
  for (const value of [NaN, Infinity, -Infinity, undefined]) {
    const field = createSmoothEstimator().estimate(current, previous, W, H, value);
    assert.ok(allFinite(field), String(value));
    assert.equal(motion(field), 0, String(value));
  }
});

test("finite sensitivities keep their fields", () => {
  const current = frame(20);
  const previous = frame(14);
  assert.ok(motion(estimate(current, previous, W, H, 0.7)) > 0);
  assert.ok(motion(createSmoothEstimator().estimate(current, previous, W, H, 0.7)) > 0);
  assert.equal(motion(createSmoothEstimator().estimate(current, previous, W, H, 0)), 0);
});
