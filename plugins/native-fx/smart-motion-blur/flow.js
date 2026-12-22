"use strict";
const utilities = require("./gl.js");

// The nearest sampled frame on each side. The sampler clamps to the clip, so a
// tap at a boundary can repeat the current frame.
function neighbors(samples, current) {
  let previous = null, next = null;
  for (const tap of samples) {
    const delta = tap.frame - current;
    if (delta < -1e-7 && (!previous || tap.frame > previous.frame)) previous = tap;
    if (delta > 1e-7 && (!next || tap.frame < next.frame)) next = tap;
  }
  return { previous, next };
}

// Optical-flow motion blur on the GPU. Smart Motion Blur and ZSMB share it.
function create(THREE, api, getAsset) {
  const gl = utilities.create(THREE, api, getAsset);
  const pair = gl.pass("pair"), copy = gl.pass("copy"), flow = gl.pass("flow"), blur = gl.pass("blur", "blur-vertex");
  let key, levels, fields;
  // Levels go from fine to coarse. The field has the size of level `finest`,
  // where level n is the frame divided by 2^n.
  function allocate(width, height, finest) {
    const wanted = [width, height, finest].join();
    if (key === wanted) return;
    key = wanted;
    gl.clearTargets();
    levels = [];
    const target = level => gl.target(Math.ceil(width / 2 ** level), Math.ceil(height / 2 ** level), THREE.HalfFloatType);
    for (let level = Math.min(finest, 2); level <= finest || height / 2 ** level >= 16; level++) {
      levels.push({ pair: target(level), steps: level >= finest && [target(level), target(level)] });
    }
    fields = [target(finest), target(finest)];
  }
  function solve(renderer, input, tap, field, { scale, smoothing, limit }) {
    levels.forEach((level, index) => {
      if (index) return gl.draw(renderer, copy, level.pair, { uImage: levels[index - 1].pair.texture, uScale: [1, 1] });
      gl.draw(renderer, pair, level.pair, { uCurrent: input.texture, uOther: tap.texture,
        uScale: scale, uTexel: [1 / level.pair.width, 1 / level.pair.height] });
    });
    const active = levels.filter(level => level.steps);
    let result = null;
    for (let index = active.length - 1; index >= 0; index--) {
      const level = active[index];
      for (const step of [0, 1]) {
        const output = !index && step ? field : level.steps[step];
        gl.draw(renderer, flow, output, { uPair: level.pair.texture, uFlow: result && result.texture,
          uTexel: [1 / level.pair.width, 1 / level.pair.height], uReach: step ? 1 : 6, uSmoothing: smoothing, uLimit: limit });
        result = output;
      }
    }
    return field.texture;
  }
  // `detail` is the width of the field for a frame at the project width.
  // `limit` is the longest motion per frame as a fraction of the frame height.
  function render(renderer, output, input, samples, current, { scale, amount, detail, smoothing, limit, view = 0 }) {
    const width = Math.round(input.width * scale[0]), height = Math.round(input.height * scale[1]);
    const { previous, next } = neighbors(samples, current);
    // No distinct tap: copy the current image in every view, as before.
    if (!previous && !next) {
      return gl.draw(renderer, copy, output, { uImage: input.texture, uScale: scale });
    }
    allocate(width, height, Math.max(1, Math.round(Math.log2(width / detail))));
    const reach = tap => (view ? 1 : amount) / 2 / Math.abs(tap.frame - current);
    let before = null, after = null, uReach = [0, 0];
    if (previous) {
      before = after = solve(renderer, input, previous, fields[0], { scale, smoothing, limit });
      uReach = [reach(previous), -reach(previous)];
    }
    if (next) {
      after = solve(renderer, input, next, fields[1], { scale, smoothing, limit });
      if (!previous) { before = after; uReach[0] = -reach(next); }
      uReach[1] = reach(next);
    }
    gl.draw(renderer, blur, output, { uImage: input.texture, uBefore: before, uAfter: after,
      uSize: [width, height], uScale: scale, uReach, uView: view });
  }
  return { render, gpuOwner: gl.gpuOwner, dispose: gl.dispose };
}
module.exports = { create, neighbors };
