"use strict";

// The fixture from the reproduction: a 14 x 37 rectangle at y 51..88 moves from
// x 22 to x 32 in a 320 x 180 frame. At 1/8 the 10 x 6 analysis input samples
// both positions on the same centres, so the analysis inputs are identical and
// every motion vector is zero. At 1/4 the 20 x 11 input keeps 12 differing bytes
// and a nonzero field. A still rectangle must keep the zero field at both.

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  analysisPlan,
  retryAnalysisPlan,
} = require("../plugins/smart-motion-blur-lite/analysis-mode.js");
const {
  choose,
  chooseAsync,
  isZeroField,
  sameBytes,
} = require("../plugins/smart-motion-blur-lite/analysis-retry.js");
const { createSmoothEstimator } = require("../plugins/smart-motion-blur-lite/estimator.js");

const FRAME = { width: 320, height: 180, projectWidth: 320, projectHeight: 180, exporting: true };

function planFor(quality, extra = {}) {
  return analysisPlan({ ...FRAME, ...extra, quality });
}

function retryFor(quality, extra = {}) {
  return retryAnalysisPlan({ ...FRAME, ...extra, quality });
}

function frameAt({ width, height }, left) {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = (x + 0.5) * FRAME.width / width;
      const sy = (y + 0.5) * FRAME.height / height;
      const inside = sx >= left && sx < left + 14 && sy >= 51 && sy < 88;
      pixels.set(inside ? [220, 80, 30, 255] : [12, 30, 50, 255], (y * width + x) * 4);
    }
  }
  return pixels;
}

function sampleAt(plan, previousLeft, currentLeft) {
  return { current: frameAt(plan, currentLeft), previous: frameAt(plan, previousLeft) };
}

function countingEstimator() {
  const estimator = createSmoothEstimator();
  const sizes = [];
  return {
    sizes,
    estimate(current, previous, width, height, sensitivity, nativeWidth, nativeHeight) {
      sizes.push([width, height]);
      return estimator.estimate(current, previous, width, height, sensitivity, nativeWidth, nativeHeight);
    },
  };
}

function maxVector(field) {
  let max = 0;
  for (let index = 0; index < field.data.length; index += 4) {
    max = Math.max(max, Math.hypot(field.data[index], field.data[index + 1]));
  }
  return max;
}

function sampler(pairs) {
  const sizes = [];
  return {
    sizes,
    sample(plan) {
      sizes.push([plan.width, plan.height]);
      const pair = pairs.get(plan.width + "x" + plan.height);
      assert.ok(pair, "no fixture for the " + plan.width + " x " + plan.height + " analysis input");
      return pair;
    },
  };
}

function estimatePair(estimator) {
  return (pair, size) => estimator.estimate(pair.current, pair.previous, size.width, size.height, 1, FRAME.width, FRAME.height);
}

test("1/8 samples the moving rectangle identically and retries once at 1/4", () => {
  const plan = planFor(3);
  const retry = retryFor(3);
  assert.deepEqual([plan.width, plan.height, plan.level], [10, 6, 3]);
  assert.deepEqual([retry.width, retry.height, retry.level], [20, 11, 2]);

  // The premise: the coarse inputs are identical, so the coarse field is zero.
  const coarse = sampleAt(plan, 22, 32);
  assert.ok(sameBytes(coarse.current, coarse.previous), "the 1/8 inputs must sample the two positions alike");
  const estimator = countingEstimator();
  assert.equal(isZeroField(estimator.estimate(coarse.current, coarse.previous, plan.width, plan.height, 1, FRAME.width, FRAME.height)), true,
    "the 1/8 field for the moving pair is zero");
  estimator.sizes.length = 0;

  // The same pair through the production selection must recover the motion.
  const pairs = new Map([[plan.width + "x" + plan.height, coarse]]);
  const source = sampler(pairs);
  pairs.set(retry.width + "x" + retry.height, sampleAt(retry, 22, 32));
  const result = choose(plan, retry, coarse, size => source.sample(size), estimatePair(estimator));

  assert.deepEqual(result.plan, retry, "the field comes from the 1/4 analysis");
  assert.ok(maxVector(result.field) > 0, "the retried field keeps the motion");
  assert.equal(result.field.width, 10);
  assert.equal(result.field.height, 5);
  assert.deepEqual(estimator.sizes, [[10, 6], [20, 11]], "one estimate per analysis size");
  assert.deepEqual(source.sizes, [[20, 11]], "only the retry input is sampled again");
  assert.ok(result.finer, "the selection reports the finer pair it kept");
});

test("a still pair keeps the zero field and never estimates the finer input", () => {
  const plan = planFor(3);
  const retry = retryFor(3);
  const coarse = sampleAt(plan, 32, 32);
  const pairs = new Map([
    [plan.width + "x" + plan.height, coarse],
    [retry.width + "x" + retry.height, sampleAt(retry, 32, 32)],
  ]);
  const source = sampler(pairs);
  const estimator = countingEstimator();
  const result = choose(plan, retry, coarse, size => source.sample(size), estimatePair(estimator));

  assert.deepEqual(result.plan, plan, "a still pair keeps the coarse plan");
  assert.equal(isZeroField(result.field), true, "a still pair stays unblurred");
  assert.deepEqual(estimator.sizes, [[10, 6]], "the finer input is compared, never estimated");
  assert.deepEqual(source.sizes, [[20, 11]], "the finer inputs are still compared before estimating");
});

test("a nonzero coarse field never samples the finer input", () => {
  const plan = planFor(1);
  assert.equal(retryFor(1), null);
  const coarse = sampleAt(plan, 22, 32);
  let sampled = 0;
  const estimator = countingEstimator();
  const result = choose(plan, null, coarse, () => { sampled++; return coarse; }, estimatePair(estimator));
  assert.deepEqual(result.plan, plan);
  assert.ok(maxVector(result.field) > 0);
  assert.equal(sampled, 0);
  assert.deepEqual(estimator.sizes, [[40, 22]]);
});

test("the worker path selects the same field and keeps the same dimensions", async () => {
  const plan = planFor(3);
  const retry = retryFor(3);
  const pairs = new Map([
    [plan.width + "x" + plan.height, sampleAt(plan, 22, 32)],
    [retry.width + "x" + retry.height, sampleAt(retry, 22, 32)],
  ]);
  const source = sampler(pairs);
  const estimator = countingEstimator();
  const estimate = estimatePair(estimator);

  const moving = await chooseAsync(plan, retry, async size => source.sample(size),
    async (pair, size) => estimate(pair, size));
  assert.deepEqual(moving.plan, retry);
  assert.ok(maxVector(moving.field) > 0);
  assert.deepEqual(estimator.sizes, [[10, 6], [20, 11]]);

  estimator.sizes.length = 0;
  const still = new Map([
    [plan.width + "x" + plan.height, sampleAt(plan, 32, 32)],
    [retry.width + "x" + retry.height, sampleAt(retry, 32, 32)],
  ]);
  const stillSource = sampler(still);
  const stillResult = await chooseAsync(plan, retry, async size => stillSource.sample(size),
    async (pair, size) => estimate(pair, size));
  assert.deepEqual(stillResult.plan, plan);
  assert.equal(isZeroField(stillResult.field), true);
  assert.deepEqual(estimator.sizes, [[10, 6]], "a still pair never estimates the finer input in the worker path");
});

test("only 1/8 retries, and only when the finer level analyses more pixels", () => {
  for (const quality of [0, 1, 2]) assert.equal(retryFor(quality), null, `quality ${quality}`);
  // A short frame clamps both levels to the frame size, so the retry cannot help.
  const small = { width: 100, height: 60, projectWidth: 100, projectHeight: 60, exporting: true };
  assert.deepEqual(planFor(3, small), { level: 3, divisor: 32, exact: false, width: 6, height: 6 });
  assert.equal(retryFor(3, small), null);
  // A preview whose buffer caps the level also has nothing finer to offer.
  const capped = { width: 320, height: 180, projectWidth: 1920, projectHeight: 1080, exporting: false };
  assert.deepEqual(planFor(3, capped), { level: 3, divisor: 32, exact: false, width: 60, height: 33 });
  assert.deepEqual(retryFor(3, capped), { level: 2, divisor: 16, exact: false, width: 120, height: 67 });
});
