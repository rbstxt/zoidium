"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { state: shared } = require("../plugins/layer-input/layer-input-state");
const createRender = require("../plugins/layer-input/layer-input-render");

function withShared(extra, run) {
  const previous = {};
  for (const key of Object.keys(extra)) {
    previous[key] = shared[key];
    shared[key] = extra[key];
  }
  try {
    return run();
  } finally {
    for (const key of Object.keys(extra)) shared[key] = previous[key];
  }
}

function cleanRoot(root) {
  shared.runtimes.delete(root);
  delete root.__zoidiumLayerInputRuntime;
}

test("a detached source track reports a missed capture instead of throwing", () => {
  const render = createRender(shared, { trackToken: () => "track:x", normalizeSourceMode: mode => mode || "effects-masks" });
  const root = { renderer: {}, readBuffer: { width: 16, height: 16 }, _sequence: {} };
  const originalError = console.error;
  console.error = () => {};
  try {
    const track = { getCurrentClip() { throw new TypeError("detached track"); } };
    assert.equal(render.renderTrackSource(root, track, 0, { depth: 0 }), null);
    const empty = { ...root, readBuffer: { width: 0, height: 16 } };
    cleanRoot(empty);
    let touched = false;
    const result = render.renderTrackSource(empty, {
      getCurrentClip() { touched = true; return null; },
    }, 0, { depth: 0 });
    assert.equal(result, null);
    assert.equal(touched, false);
  } finally {
    console.error = originalError;
    cleanRoot(root);
  }
});

test("a throwing sequence resolution keeps the capture sized to the parent buffer", () => {
  class Compositor {
    constructor() { this.readBuffer = { width: 16, height: 16 }; }
    set sequence(value) { this._sequence = value; }
    setSize() {}
  }
  withShared({ PZ: { compositor: Compositor } }, () => {
    const render = createRender(shared, {});
    const runtime = { root: {}, captures: [] };
    const sequence = { properties: { resolution: { get() { throw new TypeError("detached sequence"); } } } };
    const compositor = render.getCaptureCompositor(runtime, 1, 100, 50, sequence);
    assert.ok(compositor);
    assert.equal(compositor.ratio, 1);
    const valid = { properties: { resolution: { get: () => [200, 100] } } };
    const resized = render.getCaptureCompositor(runtime, 1, 100, 50, valid);
    assert.equal(resized.ratio, 0.5);
  });
});

test("a failed capture compositor creation leaves the source frame empty", () => {
  class BrokenCompositor {
    constructor() { throw new Error("no compositor"); }
  }
  const previousApis = globalThis.ZoidiumPluginApis;
  globalThis.ZoidiumPluginApis = {
    gl: {
      createRenderTarget: () => ({ texture: {}, dispose() {} }),
      ensureSize() {},
    },
  };
  withShared({ PZ: { compositor: BrokenCompositor } }, () => {
    const render = createRender(shared, { trackToken: () => "track:x", normalizeSourceMode: mode => mode || "effects-masks" });
    const root = { renderer: {}, readBuffer: { width: 16, height: 16 }, _sequence: {} };
    const track = { getCurrentClip: () => ({ object: { update() {} }, start: 0 }) };
    try {
      const logs = [];
      const originalError = console.error;
      console.error = (...args) => logs.push(args);
      try {
        assert.equal(render.renderTrackSource(root, track, 0, { depth: 0 }), null);
      } finally {
        console.error = originalError;
      }
      assert.equal(logs.length, 1);
    } finally {
      cleanRoot(root);
      if (previousApis === undefined) delete globalThis.ZoidiumPluginApis;
      else globalThis.ZoidiumPluginApis = previousApis;
    }
  });
});

test("a detached consumer source property resolves as empty", () => {
  const render = createRender(shared, {});
  const consumer = {
    properties: {
      source: { get() { throw new TypeError("detached property"); } },
    },
  };
  assert.equal(render.resolveConsumer(consumer), null);
});
