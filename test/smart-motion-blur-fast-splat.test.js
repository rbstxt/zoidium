"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fastFilter = require("../plugins/smart-motion-blur-lite/fast-filter.js");
const fastScore = require("../plugins/smart-motion-blur-lite/fast-score.js");
const math = require("../plugins/native-fx/smart-motion-blur/math.js");
const splatting = require("../plugins/native-fx/smart-motion-blur/splat.js");

function referenceFilter(a, w, h, kernel, channels, indices) {
  const { xs, ys } = indices;
  const temp = new Float32Array(a.length), out = new Float32Array(a.length);
  const ks = kernel.length, row = w * channels;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < channels; c++) {
    let value = 0;
    const base = y * row + c, offset = x * ks;
    for (let k = 0; k < ks; k++) value += a[base + xs[offset + k]] * kernel[k];
    temp[(y * w + x) * channels + c] = value;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < channels; c++) {
    let value = 0;
    const base = x * channels + c, offset = y * ks;
    for (let k = 0; k < ks; k++) value += temp[ys[offset + k] + base] * kernel[k];
    out[(y * w + x) * channels + c] = value;
  }
  return out;
}

function filterIndices(w, h, kernel, channels) {
  const radius = (kernel.length - 1) / 2, ks = kernel.length;
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const xs = new Int32Array(w * ks), ys = new Int32Array(h * ks);
  for (let x = 0; x < w; x++) for (let k = 0; k < ks; k++) xs[x * ks + k] = clamp(x + k - radius, 0, w - 1) * channels;
  for (let y = 0; y < h; y++) for (let k = 0; k < ks; k++) ys[y * ks + k] = clamp(y + k - radius, 0, h - 1) * w * channels;
  return { xs, ys };
}

test("fast-filter matches the strict JS reference for supported kernels and grows memory", () => {
  const filter = fastFilter.create();
  assert.ok(filter, "WebAssembly filter compiles");
  let seed = 0x12345678;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (const kernelLength of [5, 11, 15]) {
    for (const [w, h, channels] of [[1, 1, 1], [3, 5, 2], [7, 4, 3], [8, 8, 4], [9, 3, 1]]) {
      const n = w * h * channels;
      const input = new Float32Array(n);
      for (let i = 0; i < n; i++) input[i] = (random() * 2 - 1) * 500;
      const kernel = new Float32Array(kernelLength);
      for (let i = 0; i < kernelLength; i++) kernel[i] = random() * 2 - 1;
      const indices = filterIndices(w, h, kernel, channels);
      const expected = referenceFilter(input, w, h, kernel, channels, indices);
      const actual = filter.filter(input, w, h, kernel, channels, indices);
      assert.equal(actual.length, n);
      assert.deepEqual(Array.from(actual), Array.from(expected), `${w}x${h} channels ${channels} kernel ${kernelLength}`);
    }
  }
  const w = 300, h = 200, channels = 4;
  const n = w * h * channels;
  const input = new Float32Array(n);
  for (let i = 0; i < n; i++) input[i] = Math.sin(i * 0.01) * 1000;
  const kernel = new Float32Array(15);
  for (let i = 0; i < 15; i++) kernel[i] = 1 / 15;
  const indices = filterIndices(w, h, kernel, channels);
  const expected = referenceFilter(input, w, h, kernel, channels, indices);
  const first = filter.filter(input, w, h, kernel, channels, indices);
  assert.deepEqual(Array.from(first), Array.from(expected));
  const second = filter.filter(input, w, h, kernel, channels, indices);
  assert.deepEqual(Array.from(second), Array.from(expected), "repeated filter after memory growth stays stable");
});

function sampleBilinear(a, w, h, x, y) {
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const jx = Math.min(ix + 1, w - 1), jy = Math.min(iy + 1, h - 1);
  return (1 - fy) * ((1 - fx) * a[iy * w + ix] + fx * a[iy * w + jx]) +
    fy * ((1 - fx) * a[jy * w + ix] + fx * a[jy * w + jx]);
}

function referenceScore(current, previous, w, h, x, y, vx, vy) {
  const qx = x + vx, qy = y + vy;
  if (!(qx >= 1 && qy >= 1 && qx < w - 1 && qy < h - 1)) return Infinity;
  let sum = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const difference = current[(y + dy) * w + x + dx] - sampleBilinear(previous, w, h, qx + dx, qy + dy);
    sum += difference * difference;
  }
  return sum;
}

function referenceSweeps(current, previous, w, h, value) {
  const scores = new Float64Array(w * h); scores.fill(NaN);
  const propose = (x, y, nx, ny) => {
    const i = 2 * (y * w + x), j = 2 * (ny * w + nx);
    if (value[i] === value[j] && value[i + 1] === value[j + 1]) return;
    const pixel = y * w + x;
    let before = scores[pixel];
    if (Number.isNaN(before)) before = referenceScore(current, previous, w, h, x, y, value[i], value[i + 1]);
    const after = referenceScore(current, previous, w, h, x, y, value[j], value[j + 1]);
    if (after < before) { value[i] = value[j]; value[i + 1] = value[j + 1]; scores[pixel] = after; }
    else scores[pixel] = before;
  };
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) propose(x, y, x - 1, y);
  for (let y = 1; y < h - 1; y++) for (let x = w - 2; x >= 1; x--) propose(x, y, x + 1, y);
  for (let x = 1; x < w - 1; x++) for (let y = 1; y < h - 1; y++) propose(x, y, x, y - 1);
  for (let x = 1; x < w - 1; x++) for (let y = h - 2; y >= 1; y--) propose(x, y, x, y + 1);
}

test("fast-score evaluates bilinear patch SSD like the JS reference", () => {
  const score = fastScore.create();
  assert.ok(score, "WebAssembly score compiles");
  let seed = 0xabcdef;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let trial = 0; trial < 20; trial++) {
    const w = 3 + Math.floor(random() * 7), h = 3 + Math.floor(random() * 7);
    const current = new Float32Array(w * h), previous = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) { current[i] = random() * 2 - 1; previous[i] = random() * 2 - 1; }
    const bound = score.bind(current, previous, w, h);
    for (let x = 1; x < w - 1; x++) for (let y = 1; y < h - 1; y++) {
      for (let sample = 0; sample < 8; sample++) {
        const vx = (random() * 2 - 1) * 3, vy = (random() * 2 - 1) * 3;
        const actual = bound(x, y, vx, vy), expected = referenceScore(current, previous, w, h, x, y, vx, vy);
        if (expected === Infinity) assert.equal(actual, Infinity);
        else assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, expected), `${actual} != ${expected}`);
      }
    }
    for (const [vx, vy, expected] of [[10, 0, Infinity], [0, 10, Infinity], [-3, 0, Infinity]]) {
      assert.equal(bound(1, 1, vx, vy), expected);
    }
  }
});

test("fast-score dependent sweeps match the JS scans and preserve borders", () => {
  const score = fastScore.create();
  let seed = 0x5eed;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (const [w, h] of [[3, 3], [6, 5], [9, 7], [100, 60]]) {
    const current = new Float32Array(w * h), previous = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) { current[i] = Math.sin(i * 0.17); previous[i] = Math.cos(i * 0.11); }
    const vector = new Float32Array(w * h * 2);
    for (let i = 0; i < vector.length; i++) vector[i] = ((i % 13) - 6) * 0.25;
    const expected = vector.slice();
    const before = vector.slice();
    score.sweeps(current, previous, w, h, vector);
    referenceSweeps(current, previous, w, h, expected);
    for (let i = 0; i < vector.length; i++) {
      assert.ok(Math.abs(vector[i] - expected[i]) <= 1e-5 * Math.max(1, Math.abs(expected[i])), `index ${i}`);
    }
    for (let x = 0; x < w; x++) for (const y of [0, h - 1]) {
      const i = 2 * (y * w + x);
      assert.equal(vector[i], before[i]);
      assert.equal(vector[i + 1], before[i + 1]);
    }
    for (let y = 0; y < h; y++) for (const x of [0, w - 1]) {
      const i = 2 * (y * w + x);
      assert.equal(vector[i], before[i]);
      assert.equal(vector[i + 1], before[i + 1]);
    }
  }
});

test("fast modules return null without WebAssembly", () => {
  const saved = globalThis.WebAssembly;
  try {
    globalThis.WebAssembly = undefined;
    assert.equal(fastFilter.create(), null);
    assert.equal(fastScore.create(), null);
  } finally {
    globalThis.WebAssembly = saved;
  }
});

function splatHarness() {
  class Vector2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; } }
  class Vector3 extends Vector2 {}
  class Vector4 extends Vector2 {}
  class BufferGeometry {
    constructor() { this.attributes = {}; this.disposals = 0; }
    addAttribute(name, attribute) { this.attributes[name] = attribute; }
    dispose() { this.disposals++; }
  }
  class BufferAttribute { constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; } }
  class ShaderMaterial { constructor(options) { Object.assign(this, options); this.uniforms = options.uniforms; this.disposed = false; } dispose() { this.disposed = true; } }
  class ShaderPass {
    constructor(material) {
      this.material = material; this.uniforms = material.uniforms; this.scene = {}; this.camera = {};
      this.quad = { geometry: new BufferGeometry() };
    }
  }
  const THREE = {
    Vector2, Vector3, Vector4, BufferGeometry, BufferAttribute, ShaderMaterial, ShaderPass,
    DoubleSide: 2, CustomBlending: 3, OneFactor: 1, OneMinusSrcAlphaFactor: 2, AddEquation: 3,
  };
  const passes = [], targets = [], draws = [];
  const gl = {
    THREE,
    pass(name, values) {
      const uniforms = Object.fromEntries(Object.entries(values).map(([key, value]) => [key,
        { value: Array.isArray(value) ? new Vector2(...value) : value }]));
      uniforms.uProject = { value: new Vector2(1, 1) };
      uniforms.uLimit = { value: 256 };
      const pass = new ShaderPass(new ShaderMaterial({ uniforms }));
      pass.name = name;
      passes.push(pass);
      return pass;
    },
    target(width, height, field = false, nearest = false, depth = false) {
      const target = { width, height, texture: { width, height, field, nearest, depth } };
      targets.push(target);
      return target;
    },
    draw(renderer, pass, output, values) {
      draws.push({ name: pass.name, output, values });
    },
  };
  const renderer = {
    autoClear: false,
    renders: [],
    render(scene, camera, target, clear) {
      if (renderer.fail) throw new Error("renderer failure");
      this.renders.push({ scene, camera, target, clear, autoClear: this.autoClear });
    },
  };
  return { splat: splatting.create(gl), THREE, passes, targets, draws, gl, renderer };
}

test("splat allocates shutter targets and routes every sample through the four batch means", () => {
  const h = splatHarness();
  const [warp, base, accumulate, combine] = h.passes;
  assert.deepEqual(h.passes.map(pass => pass.name), ["splat", "background", "accumulate", "combine"]);
  assert.equal(warp.material.side, h.THREE.DoubleSide);
  assert.equal(warp.material.transparent, true);
  assert.equal(warp.material.depthTest, true);
  assert.equal(warp.material.depthWrite, true);
  assert.equal(warp.material.blending, h.THREE.CustomBlending);
  assert.equal(accumulate.uniforms.uPrevious.value, null);
  h.splat.allocate(8, 6);
  assert.equal(h.targets.length, 9);
  assert.deepEqual(h.targets.map(target => [target.width, target.height]), Array(9).fill([8, 6]));
  assert.equal(h.targets[0].texture.depth, true);
  assert.ok(h.targets.slice(1).every(target => target.texture.field && target.texture.nearest === false));

  const fields = [{ id: "wrong" }, { id: "next" }];
  const sources = [{ id: "before" }, { id: "after" }];
  h.splat.render(h.renderer, { name: "output" }, { name: "input" }, fields, [1, 1], [8, 6], [16, 12],
    [32, 24], [0.5, 0.25], { quality: 0, amount: 0.5, registration: null }, 100, sources);
  const count = math.sampleCount(0.5, 100, 0);
  assert.equal(count, 25);
  const partition = math.sampleBatches(count);
  const background = h.draws.filter(draw => draw.name === "background");
  const accumulation = h.draws.filter(draw => draw.name === "accumulate");
  const combines = h.draws.filter(draw => draw.name === "combine");
  assert.equal(background.length, count);
  assert.equal(accumulation.length, count);
  assert.equal(combines.length, 1);
  assert.equal(h.renderer.renders.length, count);
  assert.ok(background.every(draw => draw.values.uDirection === 0 || draw.values.uDirection === 1));
  assert.ok(background.some(draw => draw.values.uDirection === 0 && draw.values.uOther === sources[0]));
  assert.ok(background.some(draw => draw.values.uDirection === 1 && draw.values.uOther === sources[1]));
  assert.ok(background.every(draw => Array.from(draw.values.uScale).join(",") === "0.5,0.25"));
  assert.ok(h.renderer.renders.every(render => render.autoClear === false));
  assert.equal(h.draws.at(-1).name, "combine");
  const combined = combines[0].values;
  assert.ok(Math.abs(combined.uFirstWeight - partition[0].weight) < 1e-12);
  assert.ok(Math.abs(combined.uFourthWeight - partition[3].weight) < 1e-12);
  assert.ok(Math.abs(combined.uFirstWeight + combined.uSecondWeight + combined.uThirdWeight + combined.uFourthWeight - 1) < 1e-12);
  for (const key of ["uFirst", "uSecond", "uThird", "uFourth"]) assert.ok(combined[key] && combined[key].width === 8);
  const weights = accumulation.map(draw => draw.values.uWeight);
  assert.equal(weights[0], 1);
  assert.equal(weights[1], 1 / 2);
  for (let batch = 0; batch < 4; batch++) {
    const { start } = partition[batch];
    assert.equal(weights[start], 1, "each batch restarts its incremental mean");
    assert.equal(accumulation[start].values.uPrevious, null);
    for (let index = start + 1; index < partition[batch].end; index++) {
      assert.ok(accumulation[index].values.uPrevious !== null);
    }
  }
  assert.equal(h.renderer.autoClear, false, "caller autoClear is restored");
});

test("splat mesh geometry follows quality, disposes replaced geometry, and restores autoClear on errors", () => {
  const h = splatHarness();
  const warp = h.passes[0];
  h.splat.allocate(8, 6);
  const args = [h.renderer, { name: "output" }, { name: "input" }, [{}, {}], [1, 1], [8, 6], [16, 12],
    [32, 24], [0.5, 0.25], { quality: 0, amount: 0.5, registration: null }, 100, [{}, {}]];
  h.splat.render(...args);
  const low = warp.quad.geometry;
  assert.equal(low.attributes.position.array.length, 24 * 3);
  assert.equal(low.attributes.otherA.array.length, 24 * 2);
  assert.equal(low.attributes.otherB.array.length, 24 * 2);
  const positions = low.attributes.position.array, otherA = low.attributes.otherA.array, otherB = low.attributes.otherB.array;
  for (let vertex = 0; vertex < 24; vertex += 3) {
    const points = [0, 1, 2].map(offset => [positions[(vertex + offset) * 3], positions[(vertex + offset) * 3 + 1]]);
    for (let offset = 0; offset < 3; offset++) {
      assert.deepEqual([otherA[(vertex + offset) * 2], otherA[(vertex + offset) * 2 + 1]], points[(offset + 1) % 3]);
      assert.deepEqual([otherB[(vertex + offset) * 2], otherB[(vertex + offset) * 2 + 1]], points[(offset + 2) % 3]);
    }
  }
  h.splat.render(...args);
  assert.equal(warp.quad.geometry, low, "same quality reuses the mesh");
  h.splat.render(...args.slice(0, 9), { ...args[9], quality: 1 }, ...args.slice(10));
  const high = warp.quad.geometry;
  assert.notEqual(high, low);
  assert.equal(low.disposals, 1);
  assert.equal(high.attributes.position.array.length, 72 * 3);
  h.splat.render(...args.slice(0, 9), { ...args[9], quality: 1 }, ...args.slice(10));
  assert.equal(warp.quad.geometry, high);
  assert.equal(high.disposals, 0);

  h.renderer.autoClear = true;
  h.renderer.fail = true;
  assert.throws(() => h.splat.render(...args), /renderer failure/);
  assert.equal(h.renderer.autoClear, true);
});
