"use strict";
const utilities = require("./gl.js");

function neighbors(samples, current) {
  let previous = null, next = null;
  for (const tap of samples) {
    const delta = tap.frame - current;
    if (delta < -1e-7 && (!previous || tap.frame > previous.frame)) previous = tap;
    if (delta > 1e-7 && (!next || tap.frame < next.frame)) next = tap;
  }
  return { previous, next };
}

const CAMERA_STEPS = [[0.28, 0.16, 0.09, 0.09]];
const SPLIT = 50, ROUNDS = 3, LOWEST = 9, FIT = 0.75;
function candidates(...ranges) {
  const [zoom, turn, x, y] = ranges.map(range => Array.from({ length: 2 * range + 1 }, (_, index) => index - range));
  return Float32Array.from(zoom.flatMap(a => turn.flatMap(b => x.flatMap(c => y.flatMap(d => [a, b, c, d])))));
}

function create(THREE, api, getAsset) {
  const gl = utilities.create(THREE, api, getAsset);
  const pass = Object.fromEntries(["copy", "shrink", "pair", "band", "match", "relax", "sharpen", "tile", "near", "vote", "order", "keep", "blur", "camera-refine"]
    .map(name => [name, gl.pass(name)]));
  pass.track = gl.pass("track", "track-vertex");
  const scan = gl.points("camera", "camera-vertex", candidates(4, 2, 5, 3));
  let key, levels, pyramid, detail, own;
  function allocate(width, height, finest) {
    const wanted = [width, height, finest].join();
    if (key === wanted) return;
    key = wanted;
    gl.clearTargets();
    const target = (level, options) => gl.target(Math.ceil(width / 2 ** level), Math.ceil(height / 2 ** level), options);
    const flow = level => ({ flow: target(level), spare: target(level) });
    levels = [];
    let x = 1, y = 1;
    for (let level = finest; level === finest || height / 2 ** level >= LOWEST; level++) {
      const size = [Math.ceil(width / 2 ** level), Math.ceil(height / 2 ** level)];
      levels.unshift({ size, corner: [x, y], pair: level > finest ? target(level) : null, ...flow(level) });
      if (level === finest) x += size[0] + 2;
      else y += size[1] + 2;
    }
    detail = { current: target(finest), other: target(finest), ...flow(finest) };
    for (const level of [...levels, detail]) level.texel = [1 / level.flow.width, 1 / level.flow.height];
    const first = levels[levels.length - 1].size, uAtlas = [first[0] + Math.ceil(first[0] / 2) + 4, Math.max(first[1] + 2, y)];
    pyramid = { band: gl.target(...uAtlas), boxes: [] };
    for (let i = 0; i < 6; i++) {
      const lv = levels[levels.length - 1 - i];
      pyramid.boxes.push(lv ? [...lv.corner, ...lv.size] : [-10, -10, 1, 1]);
    }
    for (const level of levels) {
      level.cell = [...level.size, ...level.corner].map((v, i) => v / uAtlas[i % 2]);
      level.bandArg = { uBand: pyramid.band.texture, uCell: level.cell };
    }
    const tile = Math.max(8, Math.round(height / 54)), tiles = () => gl.target(Math.ceil(width / tile), Math.ceil(height / tile), { nearest: true });
    own = { field: target(1, { nearest: true }), both: target(1, { nearest: true }),
      cameras: [0, 1].map(() => gl.target(1, 1, { depthBuffer: true })), keep: gl.target(1, 1, {}),
      tile: tiles(), near: tiles(), vote: tiles(), order: tiles() };
  }
  function solve(renderer, output, input, tap, { scale, smoothing, limit, base, rate }) {
    const draw = (name, target, values) => gl.draw(renderer, typeof name === "string" ? pass[name] : name, target, values);
    const step = (name, level, flow, values) => {
      if (level.flow.texture === flow) [level.flow, level.spare] = [level.spare, level.flow];
      draw(name, level.flow, { uFlow: flow, uTexel: level.texel, ...values });
      return level.flow.texture;
    };
    if (!base) draw("shrink", detail.current, { uImage: input.texture, uScale: scale, uTexel: detail.texel });
    draw("shrink", detail.other, { uImage: tap.texture, uScale: scale, uTexel: detail.texel });
    const last = levels.length - 1;
    for (let index = last - 1; index >= 0; index--) {
      const { pair, texel } = levels[index], finer = levels[index + 1];
      draw("pair", pair, { uCurrent: (finer.pair || detail.current).texture, uOther: detail.other.texture, uTexel: texel, uFrames: finer.pair ? 0 : 1 });
    }
    const bands = levels, uAspect = detail.texel[1] / detail.texel[0];
    const pAt = i => (levels[last - i]?.pair || detail.current).texture;
    draw("band", pyramid.band, { uCurrent: detail.current.texture, uOther: detail.other.texture,
      uP1: pAt(1), uP2: pAt(2), uP3: pAt(3), uP4: pAt(4), uP5: pAt(5),
      uBox0: pyramid.boxes[0], uBox1: pyramid.boxes[1], uBox2: pyramid.boxes[2],
      uBox3: pyramid.boxes[3], uBox4: pyramid.boxes[4], uBox5: pyramid.boxes[5], uLevels: Math.min(6, levels.length) });
    let uCenter = null;
    const tall = Math.max(0, bands.findIndex(level => level.flow.height >= 16));
    const b0 = bands[Math.min(bands.length - 1, tall)], b1 = bands[Math.min(bands.length - 1, tall + 1)], b2 = bands[Math.min(bands.length - 1, tall + 2)];
    draw(scan, own.cameras[0], { ...b0.bandArg, uCenter: null, uStep: CAMERA_STEPS[0], uAspect });
    draw("camera-refine", own.cameras[1], { uCenter: own.cameras[0].texture, uBand: pyramid.band.texture, uCell0: b0.cell, uCell1: b1.cell, uCell2: b2.cell, uTexel0: b0.texel, uTexel1: b1.texel, uTexel2: b2.texel, uAspect });
    uCenter = own.cameras[1].texture;
    const middle = Math.max(1, bands.findIndex(level => level.flow.height > SPLIT)), join = Math.max(0, middle - 2);
    const camera = { uCamera: uCenter, uLook: pyramid.band.texture, uLookCell: bands[Math.min(bands.length - 1, tall + 1)].cell, uAspect, uFit: FIT };
    let flow = null, starts = null;
    bands.forEach((level, index) => {
      if (index === middle) starts = flow;
      const rounds = index === bands.length - 1 ? 1 : 2;
      for (let round = 0; round < rounds; round++) {
        flow = step("track", level, flow, { ...level.bandArg, uOther: starts, ...camera, uCoarse: round || !index ? level.texel : bands[index - 1].texel,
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
  function render(renderer, output, input, samples, current, { scale, amount, detail: wide, smoothing, limit, view = 0 }) {
    const width = Math.round(input.width * scale[0]), height = Math.round(input.height * scale[1]);
    const taps = Object.values(neighbors(samples, current)).filter(Boolean);
    if (!taps.length) return gl.draw(renderer, pass.copy, output, { uImage: input.texture, uScale: scale });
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
