"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../plugins/smart-motion-blur-lite/video-decoder.js");

// The preview decoder shares one Mediabunny module per page. Each test here
// provides its own fixture module, so the shared slot is cleared around it.
const MEDIABUNNY_CACHE_KEY = Symbol.for("zoidium.mediabunny.v1.62.0");
function isolateSharedModule() {
  const previous = globalThis[MEDIABUNNY_CACHE_KEY];
  delete globalThis[MEDIABUNNY_CACHE_KEY];
  return () => {
    if (previous === undefined) delete globalThis[MEDIABUNNY_CACHE_KEY];
    else globalThis[MEDIABUNNY_CACHE_KEY] = previous;
  };
}

test("disposing while a video track opens releases its input", async () => {
  let resolveTrack, releaseCount = 0, started;
  const opening = new Promise(resolve => { started = resolve; });
  const track = new Promise(resolve => { resolveTrack = resolve; });
  const restoreShared = isolateSharedModule();
  const previous = { VideoDecoder: global.VideoDecoder, bunny: global.__testBunny };
  global.VideoDecoder = class {};
  global.__testBunny = {
    ALL_FORMATS: [], BlobSource: class {},
    Input: class {
      getPrimaryVideoTrack() { started(); return track; }
      dispose() { releaseCount++; }
    },
    VideoSampleSink: class {},
  };
  const decoder = create({ _zoidiumGetAsset: () => "module.exports=globalThis.__testBunny;" }, {}, "/");
  try {
    const pending = decoder.decode({ item: { media: { url: "test", file: new Blob() } }, renderer: {} });
    await opening;
    decoder.dispose();
    resolveTrack({ canDecode: async () => true });
    await pending;
    assert.equal(releaseCount, 1);
  } finally {
    global.VideoDecoder = previous.VideoDecoder;
    global.__testBunny = previous.bunny;
    restoreShared();
  }
});

test("disposing while video decode support is checked releases its input", async () => {
  let resolveCanDecode, releaseCount = 0, started;
  const checking = new Promise(resolve => { started = resolve; });
  const canDecode = new Promise(resolve => { resolveCanDecode = resolve; });
  const restoreShared = isolateSharedModule();
  const previous = { VideoDecoder: global.VideoDecoder, bunny: global.__testBunny };
  global.VideoDecoder = class {};
  global.__testBunny = {
    ALL_FORMATS: [], BlobSource: class {},
    Input: class {
      async getPrimaryVideoTrack() { return { canDecode() { started(); return canDecode; } }; }
      dispose() { releaseCount++; }
    },
    VideoSampleSink: class {},
  };
  const decoder = create({ _zoidiumGetAsset: () => "module.exports=globalThis.__testBunny;" }, {}, "/");
  try {
    const pending = decoder.decode({ item: { media: { url: "test", file: new Blob() } }, renderer: {} });
    await checking;
    decoder.dispose();
    resolveCanDecode(true);
    assert.equal(await pending, null);
    assert.equal(releaseCount, 1);
  } finally {
    global.VideoDecoder = previous.VideoDecoder;
    global.__testBunny = previous.bunny;
    restoreShared();
  }
});
