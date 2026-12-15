"use strict";

// Tests for the Animated GIF plugin (plugins/gif-support/):
// decoder on handcrafted GIFs, seek mapping, and lifecycle with fakes.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const projectRoot = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(projectRoot, "plugins/gif-support/gif-support.js"), "utf8");

const { loadGifSupport, makeFakeCanvas, buildGif, makeFakeHost, makeAssetRecord, twoFrameGifBytes, gifArrayBuffer } = require("./gif-support-fixture.js");

const fakeFactory = (w, h) => makeFakeCanvas(w, h);

function pixelOf(canvas, x, y) {
  const last = canvas._last;
  assert.ok(last, "frame canvas has painted pixels");
  const i = (y * last.width + x) * 4;
  return [last.data[i], last.data[i + 1], last.data[i + 2], last.data[i + 3]];
}

// Cumulative GIF delays are floating-point sums; compare with tolerance.
function assertTimes(actual, expected) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.ok(
      Math.abs(actual[i] - expected[i]) < 1e-9,
      `time[${i}]: ${actual[i]} ≈ ${expected[i]}`
    );
  }
}

// --- Minimal GIF builder (test fixtures) -----------------------------------

// --- Decoder tests ---------------------------------------------------------

test("decoder: two full frames with variable delays", () => {
  const { GifSupport } = loadGifSupport();
  const palette = [
    [255, 0, 0],
    [0, 0, 255],
  ];
  const gif = buildGif({
    width: 3,
    height: 2,
    palette,
    frames: [
      { width: 3, height: 2, delay: 10, indices: [0, 0, 0, 0, 0, 0] },
      { width: 3, height: 2, delay: 25, indices: [1, 1, 1, 1, 1, 1] },
    ],
  });
  const decoded = GifSupport.decode(gif, fakeFactory);
  assert.ok(decoded);
  assert.equal(decoded.width, 3);
  assert.equal(decoded.height, 2);
  assert.equal(decoded.frames.length, 2);
  assertTimes(decoded.cumulative, [0.1, 0.35]);
  assert.ok(Math.abs(decoded.total - 0.35) < 1e-9);
  assert.deepEqual(pixelOf(decoded.frames[0].canvas, 2, 1), [255, 0, 0, 255]);
  assert.deepEqual(pixelOf(decoded.frames[1].canvas, 0, 0), [0, 0, 255, 255]);
});

test("decoder: interlaced rows land in order", () => {
  const { GifSupport } = loadGifSupport();
  const palette = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 255],
  ];
  // Stored order for interlaced GIFs is pass order with spec steps
  // 8, 8, 4, 2: for a 4-row image the stored rows are [0, 2, 1, 3].
  const display = [0, 1, 2, 3];
  const stored = [];
  const starts = [0, 4, 2, 1];
  const steps = [8, 8, 4, 2];
  for (let pass = 0; pass < starts.length; pass++) {
    for (let row = starts[pass]; row < 4; row += steps[pass]) stored.push(display[row]);
  }
  const indices = [];
  for (const row of stored) {
    for (let x = 0; x < 4; x++) indices.push(row);
  }
  const gif = buildGif({
    width: 4,
    height: 4,
    palette,
    frames: [{ width: 4, height: 4, delay: 10, interlaced: true, indices }],
  });
  const decoded = GifSupport.decode(gif, fakeFactory);
  assert.ok(decoded);
  for (let row = 0; row < 4; row++) {
    assert.deepEqual(pixelOf(decoded.frames[0].canvas, 0, row), [...palette[display[row]], 255]);
  }
});

test("decoder: interlaced eight-row image maps stored rows to display rows", () => {
  const { GifSupport } = loadGifSupport();
  const palette = Array.from({ length: 8 }, (_, i) => [i * 30, 0, 0]);
  const stored = [0, 4, 2, 6, 1, 3, 5, 7];
  // Clear before each index so every LZW code remains four bits wide.
  const codes = stored.flatMap(index => [8, index]).concat(9, 0);
  const compressed = [];
  for (let i = 0; i < codes.length; i += 2) compressed.push(codes[i] | (codes[i + 1] << 4));
  const gif = Uint8Array.from([
    ...Buffer.from("GIF89a"), 1, 0, 8, 0, 0x82, 0, 0, ...palette.flat(),
    0x2c, 0, 0, 0, 0, 1, 0, 8, 0, 0x40, 3,
    compressed.length, ...compressed, 0, 0x3b,
  ]);
  const decoded = GifSupport.decode(gif, fakeFactory);
  for (let row = 0; row < 8; row++) {
    assert.deepEqual(pixelOf(decoded.frames[0].canvas, 0, row), [...palette[row], 255]);
  }
});

test("decoder: transparency plus disposal 2 clears the rect", () => {
  const { GifSupport } = loadGifSupport();
  const red = [255, 0, 0];
  const blue = [0, 0, 255];
  const palette = [red, blue];
  const gif = buildGif({
    width: 4,
    height: 4,
    palette,
    frames: [
      { width: 4, height: 4, delay: 10, indices: new Array(16).fill(0) },
      // 2x2 blue rect at top-left, rest transparent, disposal 2.
      {
        width: 2,
        height: 2,
        delay: 10,
        disposal: 2,
        transparent: 0,
        indices: [1, 1, 1, 1],
      },
      // Fully transparent frame reveals the cleared (transparent) rect.
      { width: 4, height: 4, delay: 10, transparent: 0, indices: new Array(16).fill(0) },
    ],
  });
  const decoded = GifSupport.decode(gif, fakeFactory);
  assert.ok(decoded);
  assert.equal(decoded.frames.length, 3);
  assert.deepEqual(pixelOf(decoded.frames[1].canvas, 0, 0), [...blue, 255]);
  assert.deepEqual(pixelOf(decoded.frames[1].canvas, 3, 3), [...red, 255]);
  assert.deepEqual(pixelOf(decoded.frames[2].canvas, 0, 0), [0, 0, 0, 0]);
  assert.deepEqual(pixelOf(decoded.frames[2].canvas, 3, 3), [...red, 255]);
});

test("decoder: disposal 3 restores the previous canvas", () => {
  const { GifSupport } = loadGifSupport();
  const red = [255, 0, 0];
  const green = [0, 255, 0];
  const palette = [red, green];
  const gif = buildGif({
    width: 4,
    height: 4,
    palette,
    frames: [
      { width: 4, height: 4, delay: 10, indices: new Array(16).fill(0) },
      { width: 2, height: 2, delay: 10, disposal: 3, indices: [1, 1, 1, 1] },
      { width: 4, height: 4, delay: 10, transparent: 0, indices: new Array(16).fill(0) },
    ],
  });
  const decoded = GifSupport.decode(gif, fakeFactory);
  assert.ok(decoded);
  assert.deepEqual(pixelOf(decoded.frames[1].canvas, 0, 0), [...green, 255]);
  assert.deepEqual(pixelOf(decoded.frames[2].canvas, 0, 0), [...red, 255]);
  assert.deepEqual(pixelOf(decoded.frames[2].canvas, 3, 3), [...red, 255]);
});

test("decoder: zero delay clamps to 100 ms", () => {
  const { GifSupport } = loadGifSupport();
  const palette = [
    [1, 2, 3],
    [4, 5, 6],
  ];
  const gif = buildGif({
    width: 1,
    height: 1,
    palette,
    frames: [
      { width: 1, height: 1, delay: 0, indices: [0] },
      { width: 1, height: 1, delay: 1, indices: [1] },
    ],
  });
  const decoded = GifSupport.decode(gif, fakeFactory);
  assert.ok(decoded);
  assertTimes(decoded.cumulative, [0.1, 0.2]);
  assert.ok(Math.abs(decoded.total - 0.2) < 1e-9);
});

test("decoder: rejects corrupt input and enforces caps", () => {
  const { GifSupport } = loadGifSupport();
  assert.equal(GifSupport.decode(new Uint8Array([1, 2, 3]), fakeFactory), null);
  assert.equal(GifSupport.decode(Uint8Array.from([78, 79, 84, 71, 73, 70, 0, 0, 0, 0, 0, 0, 0]), fakeFactory), null);
  // Header only, no frames.
  const header = [71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 0, 0, 0, 0x3b];
  assert.equal(GifSupport.decode(Uint8Array.from(header), fakeFactory), null);
  // Absurd dimensions are rejected before any canvas allocation.
  const huge = Uint8Array.from(header);
  huge[6] = 0xff;
  huge[7] = 0xff;
  huge[8] = 0xff;
  huge[9] = 0xff;
  let allocated = false;
  assert.equal(
    GifSupport.decode(huge, () => {
      allocated = true;
      return null;
    }),
    null
  );
  assert.equal(allocated, false);
  assert.equal(GifSupport.MAX_FRAMES, 512);
  assert.equal(GifSupport.MAX_PIXELS, 67108864);
});

test("decoder: short frames retain previous pixels and still import", () => {
  const { GifSupport } = loadGifSupport();
  const gif = buildGif({ width: 2, height: 2, palette: [[255, 0, 0], [0, 0, 255]], frames: [
    { width: 2, height: 2, indices: [0, 0, 0, 0] },
    { width: 2, height: 2, indices: [1, 1, 1] },
  ] });
  const decoded = GifSupport.decode(gif.slice(0, -1), fakeFactory);
  assert.equal(decoded.frames.length, 2);
  assert.deepEqual(pixelOf(decoded.frames[1].canvas, 0, 0), [0, 0, 255, 255]);
  assert.deepEqual(pixelOf(decoded.frames[1].canvas, 0, 1), [0, 0, 255, 255]);
  assert.deepEqual(pixelOf(decoded.frames[1].canvas, 1, 1), [255, 0, 0, 255]);
});

test("decoder: short interlaced frames retain pixels in the missing display rows", () => {
  const { GifSupport } = loadGifSupport();
  const gif = buildGif({ width: 1, height: 8, palette: [[255, 0, 0], [0, 0, 255]], frames: [
    { width: 1, height: 8, indices: Array(8).fill(0) },
    { width: 1, height: 8, interlaced: true, indices: [1, 1, 1] },
  ] });
  const decoded = GifSupport.decode(gif, fakeFactory);
  assert.equal(decoded.frames.length, 2);
  for (let row = 0; row < 8; row++) {
    const color = [0, 2, 4].includes(row) ? [0, 0, 255, 255] : [255, 0, 0, 255];
    assert.deepEqual(pixelOf(decoded.frames[1].canvas, 0, row), color);
  }
});

test("decoder: frame budget excludes a frame that would exceed the cap", () => {
  const sandbox = { module: { exports: {} }, console };
  vm.runInNewContext(source.replace("const MAX_PIXELS = 67108864;", "const MAX_PIXELS = 10;"), sandbox);
  const gif = buildGif({ width: 3, height: 2, palette: [[0, 0, 0], [255, 255, 255]], frames: [
    { width: 3, height: 2, indices: Array(6).fill(0) },
    { width: 3, height: 2, indices: Array(6).fill(1) },
  ] });
  assert.equal(sandbox.module.exports.decode(gif, fakeFactory).frames.length, 1);
});

test("decoder: rejects an oversized frame before allocating its pixel indices", () => {
  const GuardedBytes = new Proxy(Uint8Array, { construct(target, args) {
    if (typeof args[0] === "number" && args[0] > 67108864) throw new Error("oversized allocation");
    return Reflect.construct(target, args);
  } });
  const { GifSupport } = loadGifSupport({ Uint8Array: GuardedBytes });
  const gif = twoFrameGifBytes();
  const image = gif.indexOf(0x2c, 19);
  gif[image + 5] = 0xff; gif[image + 6] = 0xff;
  gif[image + 7] = 0xff; gif[image + 8] = 0xff;
  assert.equal(GifSupport.decode(gif, fakeFactory), null);
});

test("decoder: frame count capped at 512", () => {
  const { GifSupport } = loadGifSupport();
  const palette = [
    [0, 0, 0],
    [255, 255, 255],
  ];
  const frames = [];
  for (let i = 0; i < 520; i++) {
    frames.push({ width: 1, height: 1, delay: 10, indices: [i % 2] });
  }
  const gif = buildGif({ width: 1, height: 1, palette, frames });
  const decoded = GifSupport.decode(gif, fakeFactory);
  assert.ok(decoded);
  assert.equal(decoded.frames.length, 512);
});

// --- Seek mapping tests ------------------------------------------------------

test("pickFrameIndex: boundaries, loops and negative times", () => {
  const { GifSupport } = loadGifSupport();
  const cumulative = [0.1, 0.35];
  const total = 0.35;
  const pick = (t) => GifSupport.pickFrameIndex(cumulative, total, t);
  assert.equal(pick(0), 0);
  assert.equal(pick(0.099), 0);
  assert.equal(pick(0.1), 1);
  assert.equal(pick(0.349), 1);
  assert.equal(pick(0.35), 0);
  assert.equal(pick(0.45), 1);
  assert.equal(pick(-0.05), 1);
  assert.equal(pick(-0.35), 0);
  assert.equal(pick(10), 1);
  assert.equal(GifSupport.pickFrameIndex([], 0, 5), 0);
  assert.equal(GifSupport.pickFrameIndex([0.1], 0.1, -100), 0);
});

test("isGifAsset matches gif filename or url only", () => {
  const { GifSupport } = loadGifSupport();
  assert.equal(GifSupport.isGifAsset({ filename: "clip.gif", url: "" }), true);
  assert.equal(GifSupport.isGifAsset({ filename: "", url: "https://x/y.GIF?token=1" }), true);
  assert.equal(GifSupport.isGifAsset({ filename: "clip.png", url: "" }), false);
  assert.equal(GifSupport.isGifAsset({ filename: "notgif.txt", url: "/assets/x.webp" }), false);
  assert.equal(GifSupport.isGifAsset(null), false);
});

// --- Lifecycle tests with fakes -----------------------------------------------

test("lifecycle: gif decode populates frames and textures follow seeks", async () => {
  const { GifSupport } = loadGifSupport({
    fetch: async () => ({ ok: true, arrayBuffer: async () => gifArrayBuffer() }),
  });
  const { PZ } = makeFakeHost();
  const disposers = [];
  const doc = { createElement: () => makeFakeCanvas() };
  const originalDecode = PZ.asset.image.prototype.decodeBrowser;
  const originalGetTexture = PZ.asset.image.prototype.getTexture;
  const originalLayerUpdate = PZ.layer.prototype.update;
  const originalRenderSequence = PZ.compositor.prototype.renderSequence;
  await GifSupport.activate({
    PZ,
    window: {},
    document: doc,
    lifecycle: { onDispose: (fn) => disposers.push(fn) },
  });

  // Non-gif assets use the stock path and get no gif record.
  const pngRecord = makeAssetRecord("still.png", "http://x/still.png");
  const pngWrapper = new PZ.asset.image(pngRecord);
  pngWrapper.decodeBrowser();
  assert.equal(pngRecord.data.gif, null);
  assert.equal(pngRecord.data.image.static, true);

  // Gif asset: prepare() awaits data.loading, then frames are live.
  const record = makeAssetRecord("anim.gif", "http://x/anim.gif");
  const wrapper = new PZ.asset.image(record);
  wrapper.decodeBrowser();
  // Note: the promise is created inside the plugin VM realm, so check
  // thenability instead of instanceof.
  assert.equal(typeof record.data.loading.then, "function");
  await record.data.loading;
  assert.ok(record.data.gif.frames);
  assert.equal(record.data.gif.frames.length, 2);
  assert.ok(Math.abs(record.data.gif.total - 0.35) < 1e-9);
  assert.equal(record.data.image, record.data.gif.frames[0].canvas);

  const texture = wrapper.getTexture();
  assert.equal(texture.image, record.data.gif.frames[0].canvas);

  // Clip-local seek: clip time maps local frame 60 at 30 fps to 2.0 s,
  // which loops to frame 1 of the 0.35 s gif.
  const layer = new PZ.layer();
  layer.childWithGif = { nested: wrapper };
  layer.tryGetParentOfType = () => ({ properties: { time: { get: (f) => f / 30 } } });
  layer.update(60);
  assert.equal(texture.image, record.data.gif.frames[1].canvas);

  // Negative local frames loop from the end.
  layer.update(-30);
  assert.equal(texture.image, record.data.gif.frames[0].canvas);

  // Disposal restores the host prototypes exactly.
  for (const fn of disposers) await fn();
  assert.equal(PZ.asset.image.prototype.decodeBrowser, originalDecode);
  assert.equal(PZ.asset.image.prototype.getTexture, originalGetTexture);
  assert.equal(PZ.layer.prototype.update, originalLayerUpdate);
  assert.equal(PZ.compositor.prototype.renderSequence, originalRenderSequence);
});

test("lifecycle: layer updates skip the walk without GIFs and never read geometry", async () => {
  const { GifSupport } = loadGifSupport({
    fetch: async () => ({ ok: true, arrayBuffer: async () => gifArrayBuffer() }),
  });
  const { PZ } = makeFakeHost();
  const disposers = [];
  await GifSupport.activate({
    PZ,
    window: {},
    document: { createElement: () => makeFakeCanvas() },
    lifecycle: { onDispose: (fn) => disposers.push(fn) },
  });
  let reads = 0;
  const layer = new PZ.layer();
  layer.tryGetParentOfType = () => ({ properties: { time: { get: (f) => f / 30 } } });
  Object.defineProperty(layer, "watched", { enumerable: true, get() { reads += 1; return {}; } });
  layer.update(60);
  assert.equal(reads, 0);

  const record = makeAssetRecord("anim.gif", "http://x/anim.gif");
  const wrapper = new PZ.asset.image(record);
  wrapper.decodeBrowser();
  await record.data.loading;
  const texture = wrapper.getTexture();
  let lengthReads = 0;
  layer.geometry = { attribute: { isBufferAttribute: true, get length() { lengthReads += 1; return 0; } } };
  layer.childWithGif = { nested: wrapper };
  layer.update(60);
  assert.ok(reads > 0);
  assert.equal(lengthReads, 0);
  assert.equal(texture.image, record.data.gif.frames[1].canvas);
  for (const fn of disposers) await fn();
});

test("lifecycle: project-time fallback and texture dispose cleanup", async () => {
  const { GifSupport } = loadGifSupport({
    fetch: async () => ({ ok: true, arrayBuffer: async () => gifArrayBuffer() }),
  });
  const { PZ } = makeFakeHost();
  const disposers = [];
  const doc = { createElement: () => makeFakeCanvas() };
  await GifSupport.activate({
    PZ,
    window: {},
    document: doc,
    lifecycle: { onDispose: (fn) => disposers.push(fn) },
  });

  const record = makeAssetRecord("b.gif", "http://x/b.gif");
  const wrapper = new PZ.asset.image(record);
  wrapper.decodeBrowser();
  await record.data.loading;
  const texture = wrapper.getTexture();
  assert.equal(wrapper.__gifTextures.length, 1);

  // No clip ancestor: layer seeks fall back to the renderSequence clock.
  const layer = new PZ.layer();
  layer.childWithGif = wrapper;
  layer.tryGetParentOfType = () => null;
  layer.update(60);
  assert.equal(texture.image, record.data.gif.frames[0].canvas);

  const compositor = new PZ.compositor();
  compositor._sequence = { properties: { rate: { get: () => 30 } } };
  assert.equal(compositor.renderSequence(60), "rendered");
  layer.update(60);
  assert.equal(texture.image, record.data.gif.frames[1].canvas);
  // The shared image follows the project-time fallback for direct readers.
  assert.equal(record.data.image, record.data.gif.frames[1].canvas);

  texture.dispose();
  assert.equal(wrapper.__gifTextures.length, 0);

  for (const fn of disposers) await fn();
});

test("lifecycle: activation fails cleanly on an incompatible host", async () => {
  const { GifSupport } = loadGifSupport();
  const before = {};
  const host = {};
  await assert.rejects(
    GifSupport.activate({
      PZ: host,
      window: {},
      document: { createElement: () => makeFakeCanvas() },
      lifecycle: { onDispose: () => {} },
    }),
    /PZ\.asset\.image/
  );
  assert.deepEqual(before, {});
  assert.equal(Object.hasOwn(host, "__gifDocument"), false, "a rejected activation leaves no host state");
  // The module is still usable afterwards.
  assert.equal(typeof GifSupport.decode, "function");
});

function signal() {
  const callbacks = new Set();
  return { watch(fn) { callbacks.add(fn); }, unwatch(fn) { callbacks.delete(fn); },
    update() { for (const fn of [...callbacks]) fn(); }, callbacks };
}

test("ownership is scanned once per layer and invalidated by lists, edits, replacement and undo", async () => {
  const { GifSupport } = loadGifSupport({ fetch: async () => ({ ok: true, arrayBuffer: async () => gifArrayBuffer() }) });
  const { PZ } = makeFakeHost();
  const editor = { project: { ui: { onChanged: signal() } } };
  await GifSupport.activate({ PZ, editor, window: {}, document: { createElement: () => makeFakeCanvas() }, lifecycle: { onDispose() {} } });
  try {
    const record = makeAssetRecord("anim.gif", "/anim.gif"), wrapper = new PZ.asset.image(record);
    wrapper.decodeBrowser(); await record.data.loading;
    const texture = wrapper.getTexture();
    let reads = 0;
    const layers = Array.from({ length: 100 }, () => {
      const layer = new PZ.layer();
      Object.defineProperty(layer, "watched", { enumerable: true, get() { reads++; return null; } });
      layer.onListChanged = signal();
      layer.tryGetParentOfType = () => ({ properties: { time: { get: frame => frame / 30 } } });
      return layer;
    });
    layers[0].consumer = wrapper;
    for (let frame = 0; frame < 20; frame++) for (const layer of layers) layer.update(frame);
    assert.equal(reads, 100, "twenty samples walk each layer only once");
    assert.equal(texture.image, record.data.gif.frames[1].canvas);
    layers[0].consumer = null; layers[0].onListChanged.update(); layers[0].update(0);
    assert.equal(reads, 101);
    assert.equal(texture.image, record.data.gif.frames[1].canvas, "removed consumer is not sought");
    layers[0].consumer = wrapper; editor.project.ui.onChanged.update(); layers[0].update(0);
    assert.equal(texture.image, record.data.gif.frames[0].canvas, "undo restores clip-local seeking");
    const other = new PZ.asset.image(record), shared = other.getTexture();
    layers[1].consumer = other; layers[1].update(6); layers[0].update(0);
    assert.equal(shared.image, record.data.gif.frames[1].canvas);
    assert.equal(texture.image, record.data.gif.frames[0].canvas, "shared data has independent consumer clocks");
  } finally { GifSupport.deactivate(); }
});

test("last texture disposal prunes render work without discarding undo-retained decoded data", async () => {
  const { GifSupport } = loadGifSupport({ fetch: async () => ({ ok: true, arrayBuffer: async () => gifArrayBuffer() }) });
  const { PZ } = makeFakeHost();
  const editor = { project: { ui: { onChanged: signal() }, assets: { list: {} } } };
  await GifSupport.activate({ PZ, editor, window: {}, document: { createElement: () => makeFakeCanvas() }, lifecycle: { onDispose() {} } });
  try {
    const asset = makeAssetRecord("anim.gif", "/anim.gif"), wrapper = new PZ.asset.image(asset);
    wrapper.decodeBrowser(); await asset.data.loading;
    editor.project.assets.list.gif = { data: new Map([[PZ.asset.image, asset.data]]) };
    const a = wrapper.getTexture(), b = new PZ.asset.image(asset).getTexture();
    const compositor = new PZ.compositor();
    compositor._sequence = { properties: { rate: { get: () => 30 } } };
    compositor.renderSequence(0);
    const decoded = asset.data.gif, frames = decoded.frames;
    a.dispose(); compositor.renderSequence(6);
    assert.equal(asset.data.image, frames[1].canvas, "one live texture keeps fallback active");
    b.dispose(); compositor.renderSequence(0);
    assert.equal(asset.data.image, frames[1].canvas, "no consumers means no per-render record work");
    assert.equal(decoded.frames, frames, "undo retains all decoded canvases");
    const restored = wrapper.getTexture(); compositor.renderSequence(0);
    assert.equal(asset.data.image, frames[0].canvas);
    editor.project = { ui: { onChanged: signal() }, assets: { list: {} } };
    compositor.renderSequence(6);
    assert.equal(asset.data.image, frames[0].canvas, "old project no longer participates");
    assert.ok(restored);
  } finally { GifSupport.deactivate(); }
});

test("decoder: a single tiny frame keeps its exact pixel and timing", () => {
  const { GifSupport } = loadGifSupport();
  const gif = buildGif({
    width: 1,
    height: 1,
    palette: [[10, 20, 30], [40, 50, 60]],
    frames: [{ width: 1, height: 1, delay: 10, indices: [1] }],
  });
  const decoded = GifSupport.decode(gif, fakeFactory);
  assert.ok(decoded);
  assert.equal(decoded.frames.length, 1);
  assert.deepEqual(pixelOf(decoded.frames[0].canvas, 0, 0), [40, 50, 60, 255]);
  assertTimes(decoded.cumulative, [0.1]);
  assert.equal(GifSupport.pickFrameIndex(decoded.cumulative, decoded.total, 2.5), 0);
});

test("lifecycle: invalid or truncated GIF bytes resolve without tearing down the texture", async () => {
  const { GifSupport } = loadGifSupport({
    fetch: async () => ({ ok: true, arrayBuffer: async () => Uint8Array.from([71, 73, 70, 56, 57, 97]).buffer }),
  });
  const { PZ } = makeFakeHost();
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    await GifSupport.activate({
      PZ,
      window: {},
      document: { createElement: () => makeFakeCanvas() },
      lifecycle: { onDispose() {} },
    });
    const record = makeAssetRecord("broken.gif", "/broken.gif");
    const wrapper = new PZ.asset.image(record);
    wrapper.decodeBrowser();
    await record.data.loading;
    assert.equal(record.data.gif.frames, null);
    assert.equal(record.data.image.width, 1);
    assert.equal(record.data.image.height, 1);
    const texture = wrapper.getTexture();
    const layer = new PZ.layer();
    layer.child = wrapper;
    layer.tryGetParentOfType = () => null;
    layer.update(0);
    assert.equal(texture.image, record.data.image);
    assert.ok(warnings.some(message => message.includes("Failed to decode GIF")));
  } finally {
    console.warn = originalWarn;
    GifSupport.deactivate();
  }
});

test("lifecycle: switching to no project stops driving old GIF decoded records", async () => {
  const { GifSupport } = loadGifSupport({
    fetch: async () => ({ ok: true, arrayBuffer: async () => gifArrayBuffer() }),
  });
  const { PZ } = makeFakeHost();
  const editor = { project: { ui: { onChanged: signal() }, assets: { list: {} } } };
  await GifSupport.activate({
    PZ, editor, window: {}, document: { createElement: () => makeFakeCanvas() }, lifecycle: { onDispose() {} },
  });
  try {
    const record = makeAssetRecord("anim.gif", "/anim.gif");
    const wrapper = new PZ.asset.image(record);
    wrapper.decodeBrowser();
    await record.data.loading;
    const frames = record.data.gif.frames;
    const compositor = new PZ.compositor();
    compositor._sequence = { properties: { rate: { get: () => 30 } } };
    compositor.renderSequence(0);
    assert.equal(record.data.image, frames[0].canvas);
    editor.project = null;
    compositor.renderSequence(6);
    assert.equal(record.data.image, frames[0].canvas, "a detached project is no longer rendered by GIF support");
  } finally {
    GifSupport.deactivate();
  }
});

test("lifecycle: a GIF decoded after project replacement does not rejoin rendering", async () => {
  let finishFetch;
  const pending = new Promise((resolve) => { finishFetch = resolve; });
  const { GifSupport } = loadGifSupport({ fetch: () => pending });
  const { PZ } = makeFakeHost();
  const editor = { project: { ui: { onChanged: signal() }, assets: { list: {} } } };
  await GifSupport.activate({
    PZ, editor, window: {}, document: { createElement: () => makeFakeCanvas() }, lifecycle: { onDispose() {} },
  });
  try {
    const record = makeAssetRecord("anim.gif", "/anim.gif");
    editor.project.assets.list.anim = { data: new Map([[PZ.asset.image, record.data]]) };
    const wrapper = new PZ.asset.image(record);
    wrapper.decodeBrowser();
    const compositor = new PZ.compositor();
    compositor._sequence = { properties: { rate: { get: () => 30 } } };
    editor.project = { ui: { onChanged: signal() }, assets: { list: {} } };
    compositor.renderSequence(0);
    finishFetch({ ok: true, arrayBuffer: async () => gifArrayBuffer() });
    await record.data.loading;
    const frames = record.data.gif.frames;
    assert.equal(record.data.image, frames[0].canvas);
    compositor.renderSequence(6);
    assert.equal(record.data.image, frames[0].canvas, "the replaced project asset must not be driven by frame time");
  } finally {
    GifSupport.deactivate();
  }
});
