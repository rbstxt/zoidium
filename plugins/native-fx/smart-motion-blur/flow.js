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

// Zoom (natural logarithm), turn (radians) and shift (frame heights) between two
// tries of the camera search. Each round looks closer around the last result.
const CAMERA_STEPS = [[0.28, 0.16, 0.09, 0.09], [0.1, 0.06, 0.035, 0.035], [0.04, 0.025, 0.014, 0.014], [0.015, 0.01, 0.005, 0.005]];
function candidates(...ranges) {
  const [zoom, turn, x, y] = ranges.map(range => Array.from({ length: 2 * range + 1 }, (_, index) => index - range));
  return Float32Array.from(zoom.flatMap(a => turn.flatMap(b => x.flatMap(c => y.flatMap(d => [a, b, c, d])))));
}

// Optical-flow motion blur on the GPU. Smart Motion Blur and ZSMB share it.
function create(THREE, api, getAsset) {
  const gl = utilities.create(THREE, api, getAsset);
  const pair = gl.pass("pair"), copy = gl.pass("copy"), flow = gl.pass("flow"), blur = gl.pass("blur", "blur-vertex");
  const [search, refine, report] = [[5, 3, 6, 4], [2, 2, 2, 2], [0, 0, 0, 0]]
    .map(ranges => gl.points("camera", "camera-vertex", candidates(...ranges)));
  let key, levels, fields, cameras, fits;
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
    cameras = [0, 1, 2, 3].map(() => gl.target(1, 1, THREE.HalfFloatType, true));
    fits = [0, 1].map(() => gl.target(1, 1, THREE.HalfFloatType, true));
  }
  function solve(renderer, input, tap, side, { scale, smoothing, limit }) {
    levels.forEach((level, index) => {
      if (index) return gl.draw(renderer, copy, level.pair, { uImage: levels[index - 1].pair.texture, uScale: [1, 1] });
      gl.draw(renderer, pair, level.pair, { uCurrent: input.texture, uOther: tap.texture,
        uScale: scale, uTexel: [1 / level.pair.width, 1 / level.pair.height] });
    });
    const aspect = levels[0].pair.width / levels[0].pair.height;
    // The camera's motion, then the motion of what does not follow the camera.
    const [first, second] = [0, 1].map(uRound => {
      let found = null;
      CAMERA_STEPS.forEach((uStep, index) => {
        const level = levels[Math.max(0, levels.length - 1 - index)], output = cameras[2 * uRound + index % 2];
        gl.draw(renderer, index > 1 ? refine : search, output, { uPair: level.pair.texture, uCenter: found,
          uFirst: uRound ? cameras[1].texture : null, uStep, uAspect: aspect, uRound });
        found = output.texture;
      });
      return found;
    });
    // How much of the picture neither explains. After a cut that is all of it.
    gl.draw(renderer, report, fits[side], { uPair: levels[Math.max(0, levels.length - 2)].pair.texture, uCenter: second,
      uFirst: first, uStep: [0, 0, 0, 0], uAspect: aspect, uRound: 2 });
    const active = levels.filter(level => level.steps);
    let result = null;
    for (let index = active.length - 1; index >= 0; index--) {
      const level = active[index];
      for (const step of [0, 1]) {
        const output = !index && step ? fields[side] : level.steps[step];
        gl.draw(renderer, flow, output, { uPair: level.pair.texture, uFlow: result && result.texture, uFirst: first, uSecond: second,
          uTexel: [1 / level.pair.width, 1 / level.pair.height], uReach: step ? 1 : 6, uSmoothing: smoothing, uLimit: limit });
        result = output;
      }
    }
    return { field: fields[side].texture, fit: fits[side].texture };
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
      before = after = solve(renderer, input, previous, 0, { scale, smoothing, limit });
      uReach = [reach(previous), -reach(previous)];
    }
    if (next) {
      after = solve(renderer, input, next, 1, { scale, smoothing, limit });
      if (!previous) { before = after; uReach[0] = -reach(next); }
      uReach[1] = reach(next);
    }
    gl.draw(renderer, blur, output, { uImage: input.texture, uBefore: before.field, uAfter: after.field, uFitBefore: before.fit, uFitAfter: after.fit,
      uSize: [width, height], uScale: scale, uReach, uView: view });
  }
  return { render, gpuOwner: gl.gpuOwner, dispose: gl.dispose };
}
module.exports = { create, neighbors };
