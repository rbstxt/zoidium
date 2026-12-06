"use strict";

// One Mediabunny module per page: playback, MP4 export, and the motion blur
// preview must evaluate the bundled source at most once, in any load order,
// and the page must log no double-load warning.

const assert = require("node:assert/strict");
const test = require("node:test");

const streamModule = require("../plugins/core/video-playback-stream.js");
const sharedModule = require("../plugins/mp4-export/mediabunny-shared.js");
const smartMotionBlur = require("../plugins/smart-motion-blur-lite/video-decoder.js");

const CACHE_KEY = Symbol.for("zoidium.mediabunny.v1.62.0");

// A page-wide evaluation counter, with the double-load warning captured.
function pageHarness() {
  const state = { evaluations: 0, errors: [], previousKey: globalThis[CACHE_KEY] };
  delete globalThis[CACHE_KEY];
  const original = console.error;
  console.error = (...args) => { state.errors.push(args.join(" ")); };
  state.source = "globalThis.__zoidiumEvaluations = (globalThis.__zoidiumEvaluations || 0) + 1;\n" +
    "module.exports = { marker: 'shared', ALL_FORMATS: [], BlobSource: class {}, " +
    "Input: class { async getPrimaryVideoTrack() { return null; } dispose() {} }, VideoSampleSink: class {} };";
  globalThis.__zoidiumEvaluations = 0;
  state.restore = () => {
    console.error = original;
    delete globalThis.__zoidiumEvaluations;
    if (state.previousKey === undefined) delete globalThis[CACHE_KEY];
    else globalThis[CACHE_KEY] = state.previousKey;
  };
  return state;
}

// Mirrors the bundle's createRequire: read the text and evaluate it once.
function requireLike(state) {
  return () => {
    const module = { exports: {} };
    new Function("module", "exports", state.source)(module, module.exports);
    return module.exports;
  };
}

function playbackLoader(state) {
  const getAsset = (type) => {
    assert.equal(type, "text");
    return state.source;
  };
  getAsset.loadOptional = async () => {};
  return streamModule.createMediabunnyLoader(getAsset);
}

// Drives the preview decoder far enough to evaluate its module: the first
// decode opens a source, and a track-less container ends that attempt.
async function previewModule(state) {
  const previous = globalThis.VideoDecoder;
  globalThis.VideoDecoder = class {};
  try {
    const decoder = smartMotionBlur.create({ _zoidiumGetAsset: () => state.source }, {}, "/plugins/smart-motion-blur-lite/");
    await decoder.decode({
      item: { media: { url: "test", file: new Blob() } },
      time: 0, context: {}, renderer: {},
    });
    decoder.dispose();
  } finally {
    if (previous === undefined) delete globalThis.VideoDecoder;
    else globalThis.VideoDecoder = previous;
  }
}

test("playback first: the export loader and the preview decoder reuse its module", async () => {
  const state = pageHarness();
  try {
    const loadExport = sharedModule.createMediabunnyLoader(requireLike(state));
    const playback = await playbackLoader(state)();
    assert.equal(playback.marker, "shared");
    assert.equal(globalThis.__zoidiumEvaluations, 1);
    assert.equal(loadExport(), playback, "the export reuses the playback module");

    await previewModule(state);
    assert.equal(globalThis.__zoidiumEvaluations, 1, "the preview decoder reuses the module");
    assert.equal(state.errors.length, 0, "no double-load warning is logged");
    assert.equal(globalThis[CACHE_KEY], playback, "the module lives on the shared slot");
  } finally {
    state.restore();
  }
});

test("preview first: playback and export reuse the preview decoder's module", async () => {
  const state = pageHarness();
  try {
    await previewModule(state);
    assert.equal(globalThis.__zoidiumEvaluations, 1);
    const playback = await playbackLoader(state)();
    assert.equal(playback.marker, "shared");
    const loadExport = sharedModule.createMediabunnyLoader(requireLike(state));
    assert.equal(loadExport(), playback);
    assert.equal(globalThis.__zoidiumEvaluations, 1);
    assert.equal(state.errors.length, 0);
  } finally {
    state.restore();
  }
});

test("export first: playback and preview reuse the export module", async () => {
  const state = pageHarness();
  try {
    const exported = sharedModule.createMediabunnyLoader(requireLike(state))();
    assert.equal(exported.marker, "shared");
    assert.equal(globalThis.__zoidiumEvaluations, 1);
    assert.equal(await playbackLoader(state)(), exported);
    await previewModule(state);
    assert.equal(globalThis.__zoidiumEvaluations, 1);
    assert.equal(state.errors.length, 0);
  } finally {
    state.restore();
  }
});

test("two loaders of the same plugin evaluate the vendor source once", () => {
  const state = pageHarness();
  try {
    const first = sharedModule.createMediabunnyLoader(requireLike(state));
    const second = sharedModule.createMediabunnyLoader(requireLike(state));
    first();
    second();
    assert.equal(globalThis.__zoidiumEvaluations, 1);
    assert.equal(state.errors.length, 0);
  } finally {
    state.restore();
  }
});

test("a failed load stores nothing and a later load still evaluates once", () => {
  const state = pageHarness();
  try {
    assert.throws(() => sharedModule.createMediabunnyLoader(() => {
      throw new Error("missing bundle");
    })(), /missing bundle/);
    assert.equal(globalThis[CACHE_KEY], undefined, "a failed load stores nothing");
    const first = sharedModule.createMediabunnyLoader(requireLike(state));
    assert.equal(first().marker, "shared");
    const again = sharedModule.createMediabunnyLoader(() => { throw new Error("must not evaluate"); });
    assert.equal(again(), globalThis[CACHE_KEY], "the cached module is reused");
    assert.equal(globalThis.__zoidiumEvaluations, 1);
  } finally {
    state.restore();
  }
});
