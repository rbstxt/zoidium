"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../plugins/smart-motion-blur-lite/video-decoder.js");

const MEDIABUNNY_CACHE_KEY = Symbol.for("zoidium.mediabunny.v1.62.0");

// A file the preview decoder cannot open falls back to HTML seeking. Each
// preview frame asks again, so the result of the first probe must be kept.
function withBunny(bunny, run) {
  const previous = { shared: globalThis[MEDIABUNNY_CACHE_KEY], VideoDecoder: global.VideoDecoder, bunny: global.__testBunny };
  delete globalThis[MEDIABUNNY_CACHE_KEY];
  global.VideoDecoder = class {};
  global.__testBunny = bunny;
  const restore = () => {
    if (previous.shared === undefined) delete globalThis[MEDIABUNNY_CACHE_KEY];
    else globalThis[MEDIABUNNY_CACHE_KEY] = previous.shared;
    global.VideoDecoder = previous.VideoDecoder;
    global.__testBunny = previous.bunny;
  };
  return Promise.resolve().then(run).finally(restore);
}

function fixtureBunny(openTrack) {
  const counts = { inputs: 0, disposed: 0 };
  const bunny = {
    ALL_FORMATS: [], BlobSource: class {},
    Input: class {
      constructor() { counts.inputs++; }
      getPrimaryVideoTrack() { return openTrack(); }
      dispose() { counts.disposed++; }
    },
    VideoSampleSink: class {},
  };
  return { bunny, counts };
}

const decoderFor = () => create({ _zoidiumGetAsset: () => "module.exports=globalThis.__testBunny;" }, {}, "/");
const request = url => ({ item: { media: { url, file: new Blob() } }, renderer: {} });

test("ZSMB probes a file it cannot decode only once", async () => {
  const { bunny, counts } = fixtureBunny(async () => ({ canDecode: async () => false }));
  await withBunny(bunny, async () => {
    const decoder = decoderFor();
    for (let frame = 0; frame < 3; frame++) assert.equal(await decoder.decode(request("clip.mov")), null);
    assert.equal(counts.inputs, 1);
    assert.equal(counts.disposed, 1);
    decoder.dispose();
    assert.equal(counts.disposed, 1, "a remembered failure owns no input");
  });
});

test("ZSMB probes a file without a video track only once", async () => {
  const { bunny, counts } = fixtureBunny(async () => null);
  await withBunny(bunny, async () => {
    const decoder = decoderFor();
    for (let frame = 0; frame < 3; frame++) assert.equal(await decoder.decode(request("audio.m4a")), null);
    assert.equal(counts.inputs, 1);
    decoder.dispose();
  });
});

test("ZSMB probes a file whose container fails to open only once", async () => {
  const { bunny, counts } = fixtureBunny(async () => { throw new Error("unsupported container"); });
  await withBunny(bunny, async () => {
    const decoder = decoderFor();
    for (let frame = 0; frame < 3; frame++) assert.equal(await decoder.decode(request("broken.mp4")), null);
    assert.equal(counts.inputs, 1);
    assert.equal(counts.disposed, 1);
    decoder.dispose();
  });
});

test("an undecodable file does not stop ZSMB from probing another file", async () => {
  const { bunny, counts } = fixtureBunny(async () => ({ canDecode: async () => false }));
  await withBunny(bunny, async () => {
    const decoder = decoderFor();
    await decoder.decode(request("first.mov"));
    await decoder.decode(request("second.mov"));
    assert.equal(counts.inputs, 2);
    decoder.dispose();
  });
});

test("remembered failures share the source limit with open files", async () => {
  const { bunny, counts } = fixtureBunny(async () => ({ canDecode: async () => false }));
  await withBunny(bunny, async () => {
    const decoder = decoderFor();
    for (let index = 0; index < 9; index++) await decoder.decode(request("clip-" + index + ".mov"));
    assert.equal(counts.inputs, 9);
    await decoder.decode(request("clip-0.mov"));
    assert.equal(counts.inputs, 10, "the oldest failure was evicted and is probed again");
    await decoder.decode(request("clip-8.mov"));
    assert.equal(counts.inputs, 10);
    decoder.dispose();
  });
});
