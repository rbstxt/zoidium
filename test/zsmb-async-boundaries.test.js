"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../plugins/smart-motion-blur-lite/async-analysis.js");

test("async analysis follows the tracking direction at the clip start", async () => {
  const previous = global.ZoidiumPluginApis;
  global.ZoidiumPluginApis = { gl: {
    createCopyPass: () => ({ material: {} }),
    disposePass() {},
  } };
  let lookups = 0;
  const compositor = {};
  const host = { prepared: { get() { lookups++; return null; } } };
  const analysis = create({}, { NoBlending: 0 }, {
    zoidium: { temporal: { frameSamplerRuntimes: new Map([[compositor, host]]) } },
  }, "/");
  try {
    for (const trackFrame of [0, 1]) {
      for (const frame of [-1, -0.5, 0, 0.5, 1]) {
        const before = lookups;
        await analysis.prepare(frame, { compositor }, {
          plan: { exact: false }, enabled: true, sensitivity: 1, strength: 1, trackFrame,
        });
        assert.equal(lookups - before, trackFrame === 1 || frame >= 0 ? 1 : 0,
          `trackFrame=${trackFrame}, frame=${frame}`);
      }
    }
  } finally {
    analysis.dispose();
    global.ZoidiumPluginApis = previous;
  }
});

test("a replaced project stops its analysis worker and frees its atlas and pass", async () => {
  const keep = { ZoidiumPluginApis: global.ZoidiumPluginApis, Worker: global.Worker };
  const live = { workers: 0, targets: 0, passes: 0 };
  global.Worker = class {
    constructor() { live.workers++; }
    postMessage({ id, width, height }) {
      queueMicrotask(() => this.onmessage({ data: { id, width, height, data: new Float32Array(width * height * 4).fill(1).buffer, ms: 0 } }));
    }
    terminate() { live.workers--; }
  };
  const uniform = { value: { set() {} } };
  global.ZoidiumPluginApis = { gl: {
    createCopyPass: () => ({ material: {}, uniforms: { opacity: {}, uvOffset: uniform, uvScale: uniform }, render() {} }),
    createRenderTarget: (_three, width, height) => {
      live.targets++;
      return { width, height, viewport: uniform.value, scissor: uniform.value, dispose() { live.targets--; } };
    },
    disposePass() { live.passes++; },
  } };
  const renderer = { context: { getExtension: () => null }, readRenderTargetPixels() {} };
  const sample = name => { const stamp = {}; return { name, stamp, target: { width: 64, height: 64, inputStamp: stamp } }; };
  const effect = { _zoidiumGetAsset: () => "", properties: { sensitivity: { get: () => 1 }, enabled: { get: () => 1 } } };
  const compositor = { renderer };
  const host = { prepared: { get: () => ({ samples: [sample("previous"), sample("current")] }) } };
  const analysis = create(effect, { NoBlending: 0 }, {
    zoidium: { temporal: { frameSamplerRuntimes: new Map([[compositor, host]]) } },
  }, "/");
  const run = () => analysis.prepare(1, { compositor }, {
    plan: { exact: false, level: 1, width: 16, height: 16 }, enabled: true, sensitivity: 1, strength: 1, trackFrame: 0,
  });
  try {
    await run();
    assert.deepEqual(live, { workers: 1, targets: 1, passes: 0 });
    assert.equal(analysis.gpuOwner.isZoidiumGpuOwner, true);
    analysis.gpuOwner.dispose();
    assert.deepEqual(live, { workers: 0, targets: 0, passes: 1 });
    await run();
    assert.deepEqual([live.workers, live.targets, analysis.stats.jobs], [1, 1, 2], "analysis works again if the project returns");
  } finally {
    analysis.dispose();
    Object.assign(global, keep);
  }
});
