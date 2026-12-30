"use strict";

// The reproduction fixture from `probe-zsmb-retry-before.cjs`: a 14 x 37
// rectangle at y 51..88 in a 320 x 180 frame. At 1/8 the 10 x 6 analysis input
// samples the rectangle at x 22 and at x 32 identically, so a still pair and
// that moving pair have the same coarse bytes. These tests drive the real
// synchronous draw and the real worker coordinator, not just the selection
// helper.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const PLUGIN = path.join(__dirname, "../plugins/smart-motion-blur-lite");
const { analysisPlan, retryAnalysisPlan } = require(path.join(PLUGIN, "analysis-mode.js"));
const { createSmoothEstimator } = require(path.join(PLUGIN, "estimator.js"));
const { sameBytes } = require(path.join(PLUGIN, "analysis-retry.js"));
const effectSource = fs.readFileSync(path.join(PLUGIN, "effect.js"), "utf8");

const FRAME = { width: 320, height: 180, projectWidth: 320, projectHeight: 180, exporting: true };
const RECT = { width: 14, top: 51, height: 37 };

function inside(left, x, y) {
  return x >= left && x < left + RECT.width && y >= RECT.top && y < RECT.top + RECT.height;
}

// One frame as bytes at the requested analysis size: the copy pass samples at
// pixel centres, which is what a linear-filtered downsample does.
function frameBytes(left, width, height) {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = (x + 0.5) * FRAME.width / width;
      const sy = (y + 0.5) * FRAME.height / height;
      const colour = inside(left, sx, sy) ? [220, 80, 30, 255] : [12, 30, 50, 255];
      pixels.set(colour, (y * width + x) * 4);
    }
  }
  return pixels;
}

function maxVector(field) {
  let max = 0;
  for (let index = 0; index < field.data.length; index += 4) {
    max = Math.max(max, Math.hypot(field.data[index], field.data[index + 1]));
  }
  return max;
}

function planFor(quality, extra = {}) {
  return analysisPlan({ ...FRAME, ...extra, quality });
}

function retryFor(quality, extra = {}) {
  return retryAnalysisPlan({ ...FRAME, ...extra, quality });
}

// ---------------------------------------------------------------------------
// Synchronous draw path: the real `draw` from effect.js
// ---------------------------------------------------------------------------

const UNSIGNED_BYTE = 1009;

function makeTHREE() {
  class Vector2 {
    constructor(x = 1, y = 1) { this.x = x; this.y = y; }
    set(x, y) { this.x = x; this.y = y; return this; }
    copy(other) { return this.set(other.x, other.y); }
  }
  class Vector4 {
    constructor(x = 0, y = 0, z = 0, w = 0) { this.x = x; this.y = y; this.z = z; this.w = w; }
    set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; }
  }
  class ShaderMaterial {
    constructor(options) { Object.assign(this, options); }
    dispose() {}
  }
  class ShaderPass {
    constructor(material) { this.material = material; this.uniforms = material.uniforms; }
    render() {}
  }
  class DataTexture {
    constructor(data, width, height) {
      this.image = { data, width, height };
      this.needsUpdate = false;
    }
    dispose() {}
  }
  return {
    Vector2, Vector4, ShaderMaterial, ShaderPass, DataTexture,
    NoBlending: 0, RGBAFormat: 1023, FloatType: 1015,
    UnsignedByteType: UNSIGNED_BYTE, LinearFilter: 1006,
  };
}

function propertyCollection(initial = {}) {
  const values = { quality: 3, qualityPresetVersion: 2, enabled: 1, trackFrame: 0, amount: 0.5, sensitivity: 0.7, name: "ZSMB", ...initial };
  const properties = {};
  for (const key of Object.keys(values)) {
    properties[key] = { animated: false, definition: {}, get: () => values[key], set: (value) => { values[key] = value; } };
  }
  properties.load = (data) => {
    for (const [key, value] of Object.entries(data || {})) {
      if (Object.prototype.hasOwnProperty.call(values, key)) values[key] = value;
    }
  };
  properties.values = values;
  return properties;
}

function makeDrawHarness({ quality = 3 } = {}) {
  const THREE = makeTHREE();
  const sizeLog = [], reads = [], estimates = [];
  let allocations = 0, samples = [];
  const atlases = [];

  // Each atlas keeps real byte content, so the readback can ask for any
  // sub-rectangle the way WebGL does (a copy pass writes one viewport block at
  // a time; the read asks for the two blocks it just wrote).
  function newAtlas(width, height) {
    const atlas = {
      width, height, scissorTest: false,
      __pixels: new Uint8Array(width * height * 4),
      viewport: new THREE.Vector4(), scissor: new THREE.Vector4(),
      texture: { type: UNSIGNED_BYTE },
      dispose() { atlas.disposed = true; },
    };
    atlases.push(atlas);
    return atlas;
  }

  // Paints the downsample of `frameBytes(frame)` into a viewport of the target.
  function paint(target, frame, x, y, width, height) {
    const source = frameBytes(frame, width, height);
    for (let row = 0; row < height; row++) {
      const to = ((y + row) * target.width + x) * 4;
      target.__pixels.set(source.subarray(row * width * 4, (row + 1) * width * 4), to);
    }
  }

  const renderer = {
    readRenderTargetPixels(target, x, y, width, height, storage) {
      reads.push([width, height]);
      storage.fill(0);
      if (!target.__pixels) {
        // A plain colour target: its whole image is the recorded frame.
        storage.set(frameBytes(target.__frame, x, y, width, height));
        return;
      }
      for (let row = 0; row < height; row++) {
        const from = ((y + row) * target.width + x) * 4;
        storage.set(target.__pixels.subarray(from, from + width * 4), row * width * 4);
      }
    },
  };

  const gl = {
    createCopyPass() {
      return {
        material: { blending: 0 },
        uniforms: {
          uvScale: { value: new THREE.Vector2() },
          uvOffset: { value: new THREE.Vector2() },
          opacity: { value: 1 },
        },
        render(_renderer, write, source) {
          const view = write.viewport;
          paint(write, source.__frame, view.x, view.y, view.z, view.w);
        },
      };
    },
    createRenderTarget(_THREE, width, height) {
      allocations++;
      sizeLog.push([width, height]);
      return newAtlas(width, height);
    },
    disposePass() {},
  };

  const api = {
    gl,
    modules: {
      createRequire: () => (name) => require(path.join(PLUGIN, name.slice(2))),
    },
    installFrameSamplerContext() {},
    defineFrameSampler(spec) { api.definition = spec; },
  };

  const sandbox = {
    console, THREE,
    PZ: {
      property: { type: { NUMBER: 0, OPTION: 10 } },
      zoidium: { temporal: { resolveFrameSamples: () => samples, contexts: [] } },
    },
    ZoidiumPluginApis: api,
    parentProject: { sequence: { properties: { resolution: { get: () => [FRAME.width, FRAME.height] } } } },
    _zoidiumGetAsset: () => "",
    _smbExporting: true,
    properties: propertyCollection({ quality }),
  };
  vm.createContext(sandbox);
  new vm.Script(effectSource, { filename: "smart-motion-blur-lite/effect.js" }).runInContext(sandbox);

  const definition = api.definition;
  definition.lifecycle.load.call(sandbox, { properties: { quality, qualityPresetVersion: 2 } });
  sandbox._smbSettings = { enabled: true, quality, trackFrame: 0, sensitivity: 1, strength: 0.5, radius: 1270, debugVectors: 0 };
  // Count the real estimator calls without changing its results.
  for (const key of ["_smbEstimator", "_smbHalfEstimator"]) {
    const estimator = sandbox[key];
    sandbox[key] = {
      estimate(current, previous, width, height, ...rest) {
        estimates.push([width, height]);
        return estimator.estimate(current, previous, width, height, ...rest);
      },
    };
  }
  sandbox.pass.uniforms.uvScale.value.set(1, 1);

  function frameTarget(left, index) {
    const stamp = { frame: left, index };
    return { width: FRAME.width, height: FRAME.height, __frame: left, inputStamp: stamp, stamp, texture: { type: UNSIGNED_BYTE } };
  }

  return {
    sandbox, definition, estimates, reads, sizeLog, atlases,
    get allocations() { return allocations; },
    // One rendered frame: the tracked frame in `samples[0]` and the current
    // image as the pass read target.
    draw({ previousLeft, currentLeft, frame, stamp }) {
      const read = frameTarget(currentLeft, stamp);
      const previous = frameTarget(previousLeft, stamp + "p");
      samples = [{ target: previous, stamp: previous.stamp }];
      sandbox._zoidiumFrameSamplerFrame = frame;
      const write = { width: FRAME.width, height: FRAME.height, texture: { type: UNSIGNED_BYTE } };
      const before = { reads: reads.length, estimates: estimates.length, allocations };
      sandbox.pass.render(renderer, write, read);
      return {
        reads: reads.length - before.reads,
        estimates: estimates.length - before.estimates,
        allocations: allocations - before.allocations,
      };
    },
    field() {
      const texture = sandbox._smbLite?.texture;
      return texture ? { data: texture.image.data, width: texture.image.width, height: texture.image.height } : null;
    },
    levelSize() {
      const value = sandbox._smbLite?.reconstruct?.uniforms?.levelSize?.value;
      return [value?.x, value?.y];
    },
    unload() { definition.lifecycle.unload.call(sandbox); },
  };
}

test("a warm still pair cannot serve its zero field to a pair that only moves at 1/4", () => {
  const coarse = planFor(3), retry = retryFor(3);
  const harness = makeDrawHarness({ quality: 3 });
  try {
    // The premise from the reproduction.
    assert.deepEqual([coarse.width, coarse.height, retry.width, retry.height], [10, 6, 20, 11]);
    assert.equal(sameBytes(frameBytes(32, 10, 6), frameBytes(22, 10, 6)), true,
      "the 1/8 inputs sample x 32 and x 22 alike");
    assert.equal(sameBytes(frameBytes(32, 20, 11), frameBytes(22, 20, 11)), false,
      "the 1/4 inputs still differ");

    const still = harness.draw({ previousLeft: 32, currentLeft: 32, frame: 10, stamp: 1 });
    assert.equal(harness.field().width, 5, "the still pair keeps the coarse field");
    assert.equal(maxVector(harness.field()), 0, "a still pair is unblurred");
    assert.equal(still.estimates, 1, "a still pair estimates the coarse input once and the finer never");

    // The warm cache holds the still pair with a zero field whose finer pair
    // was also sampled. The moving pair shares the coarse bytes, so only the
    // finer comparison can tell them apart.
    const moving = harness.draw({ previousLeft: 22, currentLeft: 32, frame: 11, stamp: 2 });
    assert.equal(harness.field().width, 10, "the moving pair reconstructs from the 1/4 field");
    assert.equal(harness.field().height, 5);
    assert.deepEqual(harness.levelSize(), [10, 5]);
    assert.ok(maxVector(harness.field()) > 0, "the moving pair is blurred");
    assert.equal(moving.estimates, 2, "the retry estimates the coarse and the finer input once each");
  } finally {
    harness.unload();
  }
});

test("a cached retried field is reused only for the same frame pair", () => {
  const harness = makeDrawHarness({ quality: 3 });
  try {
    harness.draw({ previousLeft: 22, currentLeft: 32, frame: 20, stamp: 1 });
    assert.ok(maxVector(harness.field()) > 0, "the moving pair is blurred");

    const again = harness.draw({ previousLeft: 22, currentLeft: 32, frame: 21, stamp: 2 });
    assert.equal(again.estimates, 0, "the same pair reuses the cached field");
    assert.ok(maxVector(harness.field()) > 0);

    harness.draw({ previousLeft: 32, currentLeft: 32, frame: 22, stamp: 3 });
    assert.equal(maxVector(harness.field()), 0, "the still pair has no motion");

    const remeasured = harness.draw({ previousLeft: 22, currentLeft: 32, frame: 23, stamp: 4 });
    assert.ok(maxVector(harness.field()) > 0, "the moving pair keeps its motion after a still frame");
    assert.equal(remeasured.estimates, 2, "the moving pair is estimated again instead of reusing the still cache");
  } finally {
    harness.unload();
  }
});

test("the atlas grows only when a retry samples the finer input", () => {
  // x 2 to x 6 keeps three differing bytes at 1/8, so the coarse field is
  // nonzero and no retry runs.
  const coarseOnly = makeDrawHarness({ quality: 3 });
  try {
    coarseOnly.draw({ previousLeft: 2, currentLeft: 6, frame: 5, stamp: 1 });
    assert.ok(maxVector(coarseOnly.field()) > 0, "the coarse field keeps the motion");
    assert.deepEqual(coarseOnly.sizeLog, [[10, 12]], "one atlas at the coarse size");
  } finally {
    coarseOnly.unload();
  }

  const retried = makeDrawHarness({ quality: 3 });
  try {
    retried.draw({ previousLeft: 22, currentLeft: 32, frame: 5, stamp: 1 });
    assert.deepEqual(retried.sizeLog, [[10, 12], [20, 22]], "the atlas grows once, for the retry");
  } finally {
    retried.unload();
  }

  // 1/2 has no retry plan, so nothing ever grows.
  const half = makeDrawHarness({ quality: 1 });
  try {
    half.draw({ previousLeft: 22, currentLeft: 32, frame: 5, stamp: 1 });
    assert.deepEqual(half.sizeLog, [[40, 44]]);
    assert.ok(maxVector(half.field()) > 0);
  } finally {
    half.unload();
  }
});

test("the coarse readback survives the finer sample in one draw", () => {
  // A retried draw reads the coarse pair, then the finer pair. The cache must
  // keep the coarse bytes, because those are what the next frame's cache check
  // compares; only the finer pair may describe the retried image.
  const harness = makeDrawHarness({ quality: 3 });
  try {
    harness.draw({ previousLeft: 22, currentLeft: 32, frame: 30, stamp: 1 });
    const cache = harness.sandbox._smbLite.cache;
    assert.equal(cache.current.length, 10 * 6 * 4, "the cache keeps the coarse bytes");
    assert.deepEqual([...cache.current], [...frameBytes(32, 10, 6)], "the cached current image is the coarse one");
    assert.deepEqual([...cache.previous], [...frameBytes(22, 10, 6)], "the cached previous image is the coarse one");
    assert.deepEqual([...cache.finer.current], [...frameBytes(32, 20, 11)], "the finer pair is kept separately");
    assert.equal(cache.finer.previous.length, 20 * 11 * 4);
  } finally {
    harness.unload();
  }
});

test("a still pair at 1/8 adds no second estimate in the draw path", () => {
  const harness = makeDrawHarness({ quality: 3 });
  try {
    const still = harness.draw({ previousLeft: 32, currentLeft: 32, frame: 7, stamp: 1 });
    assert.equal(still.estimates, 1, "a still pair runs the coarse estimate once and never a second one");
    assert.equal(still.reads, 2, "the coarse pair and the finer comparison pair are each read once");
    assert.deepEqual(harness.estimates, [[10, 6]], "only the coarse input is estimated");
    assert.equal(maxVector(harness.field()), 0);
    // The finer inputs must be read to prove the pair is still, so that
    // comparison buffer is the only extra work a still pair pays for.
    assert.deepEqual(harness.sizeLog, [[10, 12], [20, 22]], "the finer buffer is the still pair's only extra cost");
  } finally {
    harness.unload();
  }
});

// ---------------------------------------------------------------------------
// Worker (preview) path: the real async coordinator
// ---------------------------------------------------------------------------

function makeAsyncHarness({ quality = 3 } = {}) {
  const effect = {
    _zoidiumGetAsset: () => "",
    properties: {
      sensitivity: { get: () => 1 },
      enabled: { get: () => 1 },
    },
  };
  const sizes = [], reads = [];
  let prepared = null;
  const stamps = new Map();
  let currentAtlas = null;

  class FakeWorker {
    constructor() { this.terminated = false; }
    postMessage(message) {
      const size = message.width * message.height * 4;
      const current = new Uint8Array(message.pixels.slice(0, size));
      const earlier = new Uint8Array(message.pixels.slice(size, size * 2));
      const field = createSmoothEstimator().estimate(current, earlier, message.width, message.height,
        message.sensitivity, message.nativeWidth, message.nativeHeight);
      queueMicrotask(() => this.onmessage({ data: {
        id: message.id, width: field.width, height: field.height, data: field.data.slice().buffer, ms: 0,
      } }));
    }
    terminate() { this.terminated = true; }
  }

  // The worker path writes two viewport blocks into the atlas and reads them
  // back in one call, so the atlas keeps real bytes.
  function paint(target, frame, y, width, height) {
    const source = frameBytes(frame, width, height);
    for (let row = 0; row < height; row++) {
      target.__pixels.set(source.subarray(row * width * 4, (row + 1) * width * 4),
        ((y + row) * target.width) * 4);
    }
  }

  const renderer = {
    context: { getExtension: () => null },
    readRenderTargetPixels(target, x, y, width, height, storage) {
      reads.push([width, height]);
      storage.fill(0);
      for (let row = 0; row < height; row++) {
        const from = ((y + row) * target.width + x) * 4;
        storage.set(target.__pixels.subarray(from, from + width * 4), row * width * 4);
      }
    },
  };

  const previousGlobals = {
    Worker: global.Worker,
    ZoidiumPluginApis: global.ZoidiumPluginApis,
  };
  const previousUrl = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  global.Worker = FakeWorker;
  URL.createObjectURL = () => "blob:zsmb";
  URL.revokeObjectURL = () => {};
  global.ZoidiumPluginApis = {
    gl: {
      createCopyPass() {
        return {
          material: { blending: 0 },
          uniforms: {
            uvScale: { value: { set() {} } },
            uvOffset: { value: { set() {} } },
            opacity: { value: 1 },
          },
          render(_renderer, write, source) {
            const view = write.viewport;
            paint(write, source.__frame, view.y, view.z, view.w);
          },
        };
      },
      createRenderTarget(_THREE, width, height) {
        sizes.push([width, height]);
        currentAtlas = {
          width, height, scissorTest: false,
          __pixels: new Uint8Array(width * height * 4),
          viewport: { x: 0, y: 0, z: 0, w: 0, set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; } },
          scissor: { set() {} },
          texture: { type: UNSIGNED_BYTE },
          dispose() {},
        };
        return currentAtlas;
      },
      disposePass() {},
    },
  };

  const { create } = require(path.join(PLUGIN, "async-analysis.js"));
  const compositor = { renderer };
  const PZ = { zoidium: { temporal: { frameSamplerRuntimes: new Map([[compositor, { prepared: { get: () => prepared } }]]) } } };
  const analysis = create(effect, { NoBlending: 0 }, PZ, "/");

  return {
    analysis, sizes, reads, renderer,
    // Repeating a pair reuses the same input targets and stamps, exactly as
    // the sampler's input cache does for an unchanged frame pair.
    prepare({ previousLeft, currentLeft, frame, quality: requested = quality }) {
      const stampKey = previousLeft + ":" + currentLeft;
      let cached = stamps.get(stampKey);
      if (!cached) {
        const previousStamp = { pair: stampKey, side: "previous" };
        const currentStamp = { pair: stampKey, side: "current" };
        cached = {
          previousStamp, currentStamp,
          samples: [
            { target: { width: FRAME.width, height: FRAME.height, __frame: previousLeft, inputStamp: previousStamp }, stamp: previousStamp },
            { target: { width: FRAME.width, height: FRAME.height, __frame: currentLeft, inputStamp: currentStamp }, stamp: currentStamp },
          ],
        };
        stamps.set(stampKey, cached);
      }
      prepared = { samples: cached.samples };
      const before = { reads: reads.length, sizes: sizes.length };
      const task = analysis.prepare(frame, { compositor }, {
        plan: planFor(requested), retry: retryFor(requested),
        enabled: true, sensitivity: 1, strength: 0.5, trackFrame: 0,
      });
      return task.then(() => ({ reads: reads.length - before.reads, allocations: sizes.length - before.sizes }));
    },
    field(requested = quality) {
      return analysis.field(renderer, prepared.samples, 1, FRAME.width, FRAME.height, planFor(requested), retryFor(requested));
    },
    dispose() {
      analysis.dispose();
      if (previousGlobals.Worker === undefined) delete global.Worker;
      else global.Worker = previousGlobals.Worker;
      if (previousGlobals.ZoidiumPluginApis === undefined) delete global.ZoidiumPluginApis;
      else global.ZoidiumPluginApis = previousGlobals.ZoidiumPluginApis;
      URL.createObjectURL = previousUrl.create;
      URL.revokeObjectURL = previousUrl.revoke;
    },
  };
}

test("the worker cache keeps the requested plan, so 1/4 cannot answer 1/8", async () => {
  const harness = makeAsyncHarness({ quality: 3 });
  try {
    // Warm the cache with a 1/4 request over the same frame pair.
    const quarter = await harness.prepare({ previousLeft: 22, currentLeft: 32, frame: 1, quality: 2 });
    assert.equal(quarter.reads, 1, "one readback for the 1/4 request");
    assert.ok(maxVector(harness.field(2)) > 0, "the 1/4 request publishes a nonzero field");

    // The same frame pair at 1/8 must analyse at 1/8, not answer with the
    // stored 1/4 field.
    await harness.prepare({ previousLeft: 22, currentLeft: 32, frame: 2, quality: 3 });
    assert.equal(harness.analysis.stats.reused, 0, "no cross-level reuse");
    const eighth = harness.field(3);
    assert.ok(eighth, "the 1/8 request publishes a field");
    assert.deepEqual([eighth.width, eighth.height], [10, 5], "the 1/8 field keeps its retried dimensions");
    assert.ok(maxVector(eighth) > 0);
  } finally {
    harness.dispose();
  }
});

test("the worker cache reuses a 1/8 field for the same 1/8 request", async () => {
  const harness = makeAsyncHarness({ quality: 3 });
  try {
    await harness.prepare({ previousLeft: 22, currentLeft: 32, frame: 1 });
    assert.ok(maxVector(harness.field(3)) > 0);

    const again = await harness.prepare({ previousLeft: 22, currentLeft: 32, frame: 2 });
    assert.equal(again.reads, 0, "the same pair reuses the cached field");
    assert.equal(harness.analysis.stats.reused, 1);
  } finally {
    harness.dispose();
  }
});

test("the worker atlas grows only when a retry samples the finer input", async () => {
  const coarseOnly = makeAsyncHarness({ quality: 3 });
  try {
    // x 2 to x 6 keeps a nonzero coarse field at 1/8, so no retry runs.
    await coarseOnly.prepare({ previousLeft: 2, currentLeft: 6, frame: 1 });
    assert.deepEqual(coarseOnly.sizes, [[10, 12]], "one atlas at the coarse size");
    assert.ok(maxVector(coarseOnly.field(3)) > 0);
  } finally {
    coarseOnly.dispose();
  }

  const retried = makeAsyncHarness({ quality: 3 });
  try {
    await retried.prepare({ previousLeft: 22, currentLeft: 32, frame: 1 });
    assert.deepEqual(retried.sizes, [[10, 12], [20, 22]], "the atlas grows once, for the retry");
    assert.equal(retried.analysis.stats.retries, 1);
  } finally {
    retried.dispose();
  }

  const still = makeAsyncHarness({ quality: 3 });
  try {
    await still.prepare({ previousLeft: 32, currentLeft: 32, frame: 1 });
    assert.deepEqual(still.sizes, [[10, 12], [20, 22]], "a still pair reads the finer inputs to prove it is still");
    assert.equal(still.reads.length, 2, "a still pair reads the coarse and the finer inputs once each");
    assert.equal(still.analysis.stats.retries, undefined, "a still pair never retries");
  } finally {
    still.dispose();
  }
});
