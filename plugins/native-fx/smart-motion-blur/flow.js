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
// The height of the level up to which the two starts are tracked apart.
const SPLIT = 50, ROUNDS = 3, LOWEST = 9, FIT = 0.75;
function candidates(...ranges) {
  const [zoom, turn, x, y] = ranges.map(range => Array.from({ length: 2 * range + 1 }, (_, index) => index - range));
  return Float32Array.from(zoom.flatMap(a => turn.flatMap(b => x.flatMap(c => y.flatMap(d => [a, b, c, d])))));
}

// Optical-flow motion blur on the GPU. Smart Motion Blur and ZSMB share it.
function create(THREE, api, getAsset) {
  const gl = utilities.create(THREE, api, getAsset);
  const pass = Object.fromEntries(["copy", "shrink", "pair", "band", "track", "start", "match", "relax", "sharpen", "tile", "near", "vote", "order", "keep", "blur"]
    .map(name => [name, gl.pass(name)]));
  const [scan, refine] = [[5, 3, 6, 4], [2, 2, 2, 2]].map(ranges => gl.points("camera", "camera-vertex", candidates(...ranges)));
  let key, levels, detail, own;
  // Level n is the frame divided by 2^n, from coarse to fine. The motion is
  // followed up to level `finest`.
  function allocate(width, height, finest) {
    const wanted = [width, height, finest].join();
    if (key === wanted) return;
    key = wanted;
    gl.clearTargets();
    const target = (level, options) => gl.target(Math.ceil(width / 2 ** level), Math.ceil(height / 2 ** level), options);
    const flow = level => ({ flow: target(level), spare: target(level) });
    levels = [];
    for (let level = Math.min(2, finest); level <= finest || height / 2 ** level >= LOWEST; level++) {
      levels.unshift({ pair: target(level), band: target(level), scale: 2 ** -level, ...level >= finest && flow(level) });
    }
    detail = { current: target(finest), other: target(finest), ...flow(finest) };
    for (const level of [...levels, detail]) level.texel = [1 / (level.pair || level.flow).width, 1 / (level.pair || level.flow).height];
    const tile = Math.max(8, Math.round(height / 54)), tiles = () => gl.target(Math.ceil(width / tile), Math.ceil(height / tile), { nearest: true });
    own = { camera: target(4), field: target(1, { nearest: true }), both: target(1, { nearest: true }),
      cameras: [0, 1].map(() => gl.target(1, 1, { depthBuffer: true })), keep: gl.target(1, 1, {}),
      tile: tiles(), near: tiles(), vote: tiles(), order: tiles() };
  }
  // Fills `output` with the motion to the other frame.
  function solve(renderer, output, input, tap, { scale, smoothing, limit, base, rate }) {
    const draw = (name, target, values) => gl.draw(renderer, typeof name === "string" ? pass[name] : name, target, values);
    // Each step reads the field and writes the other target of its level.
    const step = (name, level, flow, values) => {
      if (level.flow.texture === flow) [level.flow, level.spare] = [level.spare, level.flow];
      draw(name, level.flow, { uFlow: flow, uTexel: level.texel, ...values });
      return level.flow.texture;
    };
    draw("shrink", detail.current, { uImage: input.texture, uScale: scale, uTexel: detail.texel });
    draw("shrink", detail.other, { uImage: tap.texture, uScale: scale, uTexel: detail.texel });
    const last = levels.length - 1;
    for (let index = last; index >= 0; index--) {
      const { pair, texel } = levels[index], finer = levels[index + 1];
      draw("pair", pair, { uCurrent: finer ? finer.pair.texture : input.texture, uOther: tap.texture, uScale: finer ? [1, 1] : scale, uTexel: texel, uFrames: finer ? 0 : 1 });
    }
    const bands = levels.filter(level => level.flow), uAspect = detail.texel[1] / detail.texel[0];
    bands.forEach((level, index) => {
      draw("band", level.band, { uPair: level.pair.texture, uCoarse: index ? levels[index - 1].pair.texture : null, uTexel: level.texel });
    });
    // The motion of the camera.
    let uCenter = null;
    const tall = Math.max(0, bands.findIndex(level => level.flow.height >= 16));
    CAMERA_STEPS.forEach((uStep, index) => {
      const target = own.cameras[index % 2];
      draw(index > 1 ? refine : scan, target, { uBand: bands[Math.min(bands.length - 1, tall + index)].band.texture, uCenter, uStep, uAspect });
      uCenter = target.texture;
    });
    const middle = Math.max(1, bands.findIndex(level => level.flow.height > SPLIT)), join = Math.max(0, middle - 2);
    draw("start", own.camera, { uCamera: uCenter, uBand: bands[Math.min(bands.length - 1, tall + 1)].band.texture, uAspect, uFit: FIT });
    // Follows the motion from coarse to fine, once from rest and once from the
    // motion of the camera. The finer levels go on with the better one.
    let flow = null, starts = null;
    bands.forEach((level, index) => {
      if (index === middle) starts = flow;
      const rounds = index === bands.length - 1 ? 2 : ROUNDS;
      for (let round = 0; round < rounds; round++) {
        flow = step("track", level, flow, { uBand: level.band.texture, uOther: starts || own.camera.texture, uCamera: own.camera.texture, uCoarse: round || !index ? level.texel : bands[index - 1].texel,
          uDamp: index ? 0.00002 + Math.min(0.008, 0.5 * level.scale ** 3) : 0.00002,
          uStarts: starts || index < join ? 0 : index === join && !round ? 1 : 2, uChoose: starts && round === rounds - 1 ? [0.7, 0.4] : [0, 0] });
      }
    });
    const uCurrent = detail.current.texture, uOther = detail.other.texture;
    flow = step("match", detail, flow, { uCurrent, uOther, uStep: detail.texel.map(size => 3 * size) });
    flow = step("relax", detail, flow, { uCurrent, uOther, uSmoothing: 0.002 * smoothing, uLimit: limit });
    draw("sharpen", output, { uCurrent: input.texture, uOther: tap.texture, uGuide: uCurrent, uFlow: flow, uBase: base,
      uScale: scale, uCoarse: detail.texel, uRate: rate, uBoth: base ? 1 : 0 });
    return output.texture;
  }
  // `detail` is the width of the field for a frame at the project width.
  // `limit` is the longest motion per frame as a fraction of the frame height.
  function render(renderer, output, input, samples, current, { scale, amount, detail: wide, smoothing, limit, view = 0 }) {
    const width = Math.round(input.width * scale[0]), height = Math.round(input.height * scale[1]);
    const taps = Object.values(neighbors(samples, current)).filter(Boolean);
    // No distinct tap: copy the current image in every view, as before.
    if (!taps.length) return gl.draw(renderer, pass.copy, output, { uImage: input.texture, uScale: scale });
    // Windows need some room: small pictures are analysed in more detail.
    allocate(width, height, Math.max(1, Math.min(Math.round(Math.log2(width / wide)), Math.floor(Math.log2(height / 64)))));
    let uField = null;
    taps.forEach((tap, index) => {
      uField = solve(renderer, index ? own.both : own.field, input, tap, { scale, smoothing, limit, base: uField, rate: 1 / (current - tap.frame) });
    });
    const uSize = [width, height], uTiles = [own.tile.width, own.tile.height], uReach = amount / 2, tap = taps[0];
    gl.draw(renderer, pass.tile, own.tile, { uField, uSize, uTiles });
    gl.draw(renderer, pass.near, own.near, { uTile: own.tile.texture, uSize, uTiles, uReach });
    gl.draw(renderer, pass.vote, own.vote, { uCurrent: input.texture, uOther: tap.texture, uField, uNear: own.near.texture, uSize, uScale: scale, uTiles, uFrames: current - tap.frame });
    gl.draw(renderer, pass.order, own.order, { uVote: own.vote.texture, uNear: own.near.texture, uSize, uTiles });
    gl.draw(renderer, pass.keep, own.keep, { uTile: own.tile.texture, uCut: [0.33, 0.42] });
    gl.draw(renderer, pass.blur, output, { uImage: input.texture, uField, uNear: own.order.texture, uKeep: own.keep.texture, uSize, uScale: scale, uTiles, uReach, uView: view });
  }
  return { render, gpuOwner: gl.gpuOwner, dispose: gl.dispose };
}
module.exports = { create, neighbors };
