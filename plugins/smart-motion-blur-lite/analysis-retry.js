"use strict";

// Motion-field selection for one exact frame pair.
//
// The coarsest reduced level can place both frames on the same sample centres,
// so the analysis inputs look identical, every vector is zero, and the frame is
// reconstructed without blur. When that happens the caller retries once at the
// next finer level. The finer inputs are compared before the estimator runs, so
// a pair that is still at that level keeps its zero field and never pays for a
// second estimate. Both the worker preview path and the synchronous export path
// use the same rule.

function isZeroField(field) {
  const data = field && field.data;
  if (!data || !data.length) return true;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index] !== 0 || data[index + 1] !== 0) return false;
  }
  return true;
}

function sameBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

function identicalPair(pair) {
  return Boolean(pair) && sameBytes(pair.current, pair.previous);
}

// Two reads of two frame pairs are the same pair only when each image matches
// its own counterpart. Comparing a pair with itself would accept any fresh
// frame whose images differ from each other, which is exactly the moving pair
// the coarse level cannot tell apart.
function samePair(a, b) {
  return Boolean(a) && Boolean(b) && sameBytes(a.current, b.current) && sameBytes(a.previous, b.previous);
}

// `coarse` is the already sampled pair at `plan`. `sample(plan)` returns
// {current, previous} and `estimate(pair, plan)` returns a motion field.
function choose(plan, retry, coarse, sample, estimate) {
  const first = estimate(coarse, plan);
  if (!retry || !isZeroField(first)) return { field: first, plan, finer: null };
  const finer = sample(retry);
  if (identicalPair(finer)) return { field: first, plan, finer };
  return { field: estimate(finer, retry), plan: retry, finer };
}

async function chooseAsync(plan, retry, sample, estimate) {
  const coarse = await sample(plan);
  const first = await estimate(coarse, plan);
  if (!retry || !isZeroField(first)) return { field: first, plan, finer: null };
  const finer = await sample(retry);
  if (identicalPair(finer)) return { field: first, plan, finer };
  return { field: await estimate(finer, retry), plan: retry, finer };
}

module.exports = { choose, chooseAsync, identicalPair, isZeroField, sameBytes, samePair };
