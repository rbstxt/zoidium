"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createGifEncoder, gifDelay, gifFrameStep } = require("../plugins/mp4-export/gif-encode.js");
const { GIF, isGif, createGifJob } = require("../plugins/mp4-export/gif-export.js");
const { addFormatOptions } = require("../plugins/mp4-export/format-options.js");

// A separate reader that follows the GIF89a specification, including disposal.
function decode(bytes) {
  let at = 0;
  const byte = () => bytes[at++], word = () => byte() | byte() << 8;
  assert.equal(String.fromCharCode(...bytes.subarray(0, 6)), "GIF89a");
  at = 6;
  const width = word(), height = word();
  assert.equal(byte() & 0x80, 0, "no global palette");
  at += 2;
  const blocks = () => {
    const data = [];
    for (let size = byte(); size; size = byte()) for (let i = 0; i < size; i++) data.push(byte());
    return data;
  };
  const screen = new Uint8Array(width * height * 4), frames = [];
  let control = null, loops = null, clear = null;
  for (;;) {
    const kind = byte();
    if (kind === 0x3b) { assert.equal(at, bytes.length, "nothing follows the trailer"); break; }
    if (kind === 0x21) {
      const label = byte(), data = blocks();
      if (label === 0xff) loops = data[12] | data[13] << 8;
      else control = { disposal: data[0] >> 2 & 7, transparent: data[0] & 1 ? data[3] : -1, delay: data[1] | data[2] << 8 };
      continue;
    }
    assert.equal(kind, 0x2c);
    const left = word(), top = word(), w = word(), h = word(), flags = byte();
    assert.equal(flags & 0x80, 0x80);
    const palette = bytes.subarray(at, at += 3 * (2 << (flags & 7)));
    const minimum = byte(), data = blocks();
    let size = minimum + 1, bits = 0, held = 0, read = 0, table, last = null;
    const start = () => { table = Array.from({ length: (1 << minimum) + 2 }, (_, i) => [i]); size = minimum + 1; last = null; };
    const out = [];
    for (;;) {
      while (bits < size) { assert.ok(read < data.length, "the code stream ended early"); held |= data[read++] << bits; bits += 8; }
      const code = held & (1 << size) - 1;
      held >>>= size; bits -= size;
      if (code === 1 << minimum) { start(); continue; }
      if (code === (1 << minimum) + 1) break;
      assert.ok(code < table.length || code === table.length && last, "valid code");
      const entry = code < table.length ? table[code] : [...last, last[0]];
      out.push(...entry);
      if (last && table.length < 4096) table.push([...last, entry[0]]);
      if (table.length === 1 << size && size < 12) size++;
      last = entry;
    }
    assert.equal(read, data.length);
    assert.equal(out.length, w * h);
    if (clear) for (let y = 0; y < clear.h; y++) screen.fill(0, ((clear.top + y) * width + clear.left) * 4, ((clear.top + y) * width + clear.left + clear.w) * 4);
    out.forEach((index, i) => {
      if (index === control.transparent) return;
      const p = ((top + Math.floor(i / w)) * width + left + i % w) * 4;
      screen.set([palette[index * 3], palette[index * 3 + 1], palette[index * 3 + 2], 255], p);
    });
    clear = control.disposal === 2 ? { left, top, w, h } : null;
    frames.push({ left, top, w, h, delay: control.delay, pixels: screen.slice() });
  }
  return { width, height, loops, frames };
}

function picture(width, height, color) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p += 4) pixels.set(color(x, y), p);
  return pixels;
}
const bytesOf = chunks => new Uint8Array(Buffer.concat(chunks));

test("frames with few colors decode to the exact pixels and only store the changed area", () => {
  const draw = f => picture(40, 20, (x, y) => x >= f * 5 && x < f * 5 + 6 && y >= 4 && y < 9 ? [255, 80, 0, 255] : [12, 34, 56, 255]);
  const encoder = createGifEncoder({ width: 40, height: 20 });
  for (let f = 0; f < 4; f++) encoder.addFrame(draw(f), 3);
  const gif = decode(bytesOf(encoder.finish()));
  assert.deepEqual([gif.width, gif.height, gif.loops, gif.frames.length], [40, 20, 0, 4]);
  gif.frames.forEach((frame, f) => assert.deepEqual(frame.pixels, new Uint8Array(draw(f)), "frame " + f));
  const { left, top, w, h } = gif.frames[1];
  assert.deepEqual([left, top, w, h], [0, 4, 11, 5]);
});

test("frames with many colors stay close to the source across dictionary resets", () => {
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) & 255;
  for (const [limit, color] of [[6, (x, y) => [x, y, 128, 255]], [16, () => [random(), random(), random(), 255]]]) {
    const source = picture(256, 128, color), encoder = createGifEncoder({ width: 256, height: 128 });
    encoder.addFrame(source, 4);
    const { pixels } = decode(bytesOf(encoder.finish())).frames[0];
    let error = 0;
    for (let i = 0; i < pixels.length; i++) error += Math.abs(pixels[i] - source[i]);
    assert.ok(error / (256 * 128 * 3) < limit, "mean error " + error / (256 * 128 * 3));
  }
});

test("a repeated frame extends the delay instead of adding a picture", () => {
  const encoder = createGifEncoder({ width: 4, height: 4 });
  const a = picture(4, 4, () => [1, 2, 3, 255]), b = picture(4, 4, () => [3, 2, 1, 255]);
  for (const frame of [a, a, a, b]) encoder.addFrame(frame, 5);
  assert.deepEqual(decode(bytesOf(encoder.finish())).frames.map(frame => frame.delay), [15, 5]);
});

test("a transparent GIF clears each frame, also an empty one", () => {
  const draw = f => picture(8, 8, x => f !== 1 && x === f ? [200, 100, 50, 255] : [0, 0, 0, 0]);
  const encoder = createGifEncoder({ width: 8, height: 8, transparent: true });
  for (let f = 0; f < 3; f++) encoder.addFrame(draw(f), 4);
  decode(bytesOf(encoder.finish())).frames.forEach((frame, f) =>
    assert.deepEqual(frame.pixels, new Uint8Array(draw(f)), "frame " + f));
});

test("a pixel subarray encodes the same GIF at any byte offset", () => {
  const make = (offset) => {
    const source = picture(5, 3, (x, y) => [x * 50, y * 80, 20, 255]);
    const buffer = new Uint8ClampedArray(offset + source.length + 1);
    const view = buffer.subarray(offset, offset + source.length);
    view.set(source);
    const encoder = createGifEncoder({ width: 5, height: 3 });
    encoder.addFrame(view, 4);
    encoder.addFrame(view, 4);
    return bytesOf(encoder.finish());
  };
  const expected = make(0);
  assert.deepEqual(make(4), expected, "aligned subarray");
  assert.deepEqual(make(1), expected, "unaligned subarray");
  assert.deepEqual(make(3), expected, "unaligned subarray with an odd offset");
  decode(expected);
});

test("one-pixel and odd-sized frames round-trip exactly", () => {
  for (const [width, height] of [[1, 1], [3, 5], [7, 1], [1, 9]]) {
    for (const transparent of [false, true]) {
      const source = picture(width, height, (x, y) => [x * 30 + 10, y * 20 + 5, 60, 255]);
      const encoder = createGifEncoder({ width, height, transparent });
      encoder.addFrame(source, 4);
      const gif = decode(bytesOf(encoder.finish()));
      assert.deepEqual([gif.width, gif.height, gif.frames.length], [width, height, 1],
        `${width}x${height} transparent=${transparent}`);
      assert.deepEqual(gif.frames[0].pixels, new Uint8Array(source),
        `${width}x${height} pixels transparent=${transparent}`);
    }
  }
});

test("a single frame and an empty stream produce valid GIF files", () => {
  const empty = decode(bytesOf(createGifEncoder({ width: 2, height: 3 }).finish()));
  assert.deepEqual([empty.width, empty.height, empty.loops, empty.frames.length], [2, 3, 0, 0]);
  const source = picture(2, 3, (x, y) => [x * 90, y * 70, 15, 255]);
  const encoder = createGifEncoder({ width: 2, height: 3 });
  encoder.addFrame(source, 4);
  const single = decode(bytesOf(encoder.finish()));
  assert.deepEqual(single.frames.map(frame => frame.delay), [4]);
  assert.deepEqual(single.frames[0].pixels, new Uint8Array(source));
});

test("all-transparent frames and transparent palettes over 256 colors stay transparent", () => {
  const blank = createGifEncoder({ width: 4, height: 3, transparent: true });
  const clear = picture(4, 3, () => [0, 0, 0, 0]);
  blank.addFrame(clear, 4);
  blank.addFrame(clear, 4);
  const empty = decode(bytesOf(blank.finish()));
  assert.deepEqual(empty.frames.map(frame => frame.delay), [8]);
  assert.ok(empty.frames[0].pixels.every(value => value === 0), "every cleared pixel is transparent");

  const source = picture(32, 32, (x, y) => (x + y) % 19 === 0 ? [0, 0, 0, 0]
    : [(x * 8) & 255, (y * 8 + x) & 255, (x * y + y * 7) & 255, 255]);
  const distinct = new Set();
  for (let i = 0; i < source.length; i += 4) {
    if (source[i + 3]) distinct.add(source[i] << 16 | source[i + 1] << 8 | source[i + 2]);
  }
  assert.ok(distinct.size > 256, "the test frame needs a quantized palette");
  const encoder = createGifEncoder({ width: 32, height: 32, transparent: true });
  encoder.addFrame(source, 4);
  const { pixels } = decode(bytesOf(encoder.finish())).frames[0];
  let error = 0, opaque = 0;
  for (let i = 0; i < source.length; i += 4) {
    if (!source[i + 3]) {
      assert.equal(pixels[i + 3], 0, "transparent pixels stay transparent");
      continue;
    }
    assert.equal(pixels[i + 3], 255);
    error += Math.abs(pixels[i] - source[i]) + Math.abs(pixels[i + 1] - source[i + 1]) +
      Math.abs(pixels[i + 2] - source[i + 2]);
    opaque += 3;
  }
  assert.ok(error / opaque < 20, "mean palette error " + error / opaque);
});

test("fractional frame rates round stored delays to an exact total duration", () => {
  assert.deepEqual([0, 1, 2].map(i => gifDelay(i, i + 1, 30)), [3, 4, 3]);
  for (const rate of [23.976, 29.97, 48, 50, 59.94, 60, 120, 240]) {
    const step = gifFrameStep(rate), totalFrames = 300;
    const encoder = createGifEncoder({ width: 1, height: 1 });
    let encoded = 0;
    for (let frame = 0; frame < totalFrames; frame += step) {
      encoder.addFrame(picture(1, 1, () => [frame & 255, frame >> 8, 0, 255]),
        gifDelay(frame, Math.min(totalFrames, frame + step), rate));
      encoded += 1;
    }
    const frames = decode(bytesOf(encoder.finish())).frames;
    assert.equal(frames.length, encoded, "stored frames at " + rate);
    assert.ok(frames.every(frame => frame.delay >= 2), "delay floor at " + rate);
    assert.equal(frames.reduce((sum, frame) => sum + frame.delay, 0),
      Math.round(totalFrames * 100 / rate), "total duration at " + rate);
  }
});

test("delays keep the total time and frames above 50 fps are skipped", () => {
  assert.deepEqual([24, 30, 50, 51, 60, 120, 240].map(gifFrameStep), [1, 1, 1, 2, 2, 3, 5]);
  for (const rate of [24, 29.97, 30, 50]) {
    let total = 0;
    for (let i = 0; i < 300; i++) total += gifDelay(i, i + 1, rate);
    assert.ok(Math.abs(total - 30000 / rate) <= 0.5, "duration at " + rate);
  }
});

function jobHarness(params, drawn = () => {}) {
  const frames = [];
  const canvas = { width: 4, height: 2 };
  const scope = { document: { createElement: () => ({
    getContext: () => ({
      clearRect() {}, drawImage() {},
      getImageData: () => ({ data: picture(4, 2, () => [frames.length, 0, 0, 255]) }),
    }),
  }) } };
  const exporter = {
    params: { format: GIF, start: 10, length: 5, rate: 60, ...params },
    renderer: { domElement: canvas },
    sequence: { properties: { rate: { get: () => 30 } } },
    async renderVideoFrame() { frames.push(this.frame); drawn(frames.length); },
    failed: [],
    failExportFrame(error) { this.failed.push(error.name); },
  };
  return { scope, exporter, frames };
}

test("the job renders every frame it stores and returns a GIF file", async () => {
  const { scope, exporter, frames } = jobHarness();
  const previews = [];
  const blob = await createGifJob(scope, exporter, { onFrame: canvas => previews.push(canvas.width) }).run();
  assert.equal(blob.type, "image/gif");
  assert.deepEqual(frames, [10, 11, 12], "every second frame at 60 fps");
  assert.deepEqual([exporter.framesRendered, exporter.totalFrames, previews.length], [3, 3, 3]);
  const gif = decode(new Uint8Array(await blob.arrayBuffer()));
  assert.deepEqual(gif.frames.map(frame => frame.delay), [3, 4, 2]);
});

test("cancel ends the job with an abort and hands the failure to the exporter", async () => {
  let job;
  const { scope, exporter, frames } = jobHarness({}, count => { if (count === 2) job.cancel(); });
  job = createGifJob(scope, exporter, null);
  await assert.rejects(job.run(), { name: "AbortError" });
  assert.equal(frames.length, 2);
  assert.deepEqual(exporter.failed, ["AbortError"]);
});

test("cancel inside the frame preview stops before encoding and reports one abort", async () => {
  let job, draws = 0;
  const canvas = { width: 4, height: 2 };
  const copy = { width: 0, height: 0, getContext: () => ({
    clearRect() {}, drawImage() { draws += 1; },
    getImageData: () => ({ data: picture(4, 2, () => [1, 2, 3, 255]) }),
  }) };
  const scope = { document: { createElement: () => copy } };
  const exporter = {
    params: { format: GIF, start: 0, length: 3, rate: 30 },
    renderer: { domElement: canvas },
    sequence: { properties: { rate: { get: () => 30 } } },
    framesRendered: 0, totalFrames: 0, failed: [], stopped: false,
    async renderVideoFrame() {
      this.__zoidiumPendingFrame = { index: this.framesRendered, frame: this.frame };
      this.framesRendered += 1;
    },
    checkExportContext() {
      if (this.stopped) throw new DOMException("GIF export cancelled.", "AbortError");
    },
    failExportFrame(error) {
      this.failed.push(error.name);
      this.stopped = true;
      if (this.__zoidiumPendingFrame) {
        this.framesRendered = this.__zoidiumPendingFrame.index;
        this.frame = this.__zoidiumPendingFrame.frame;
        this.__zoidiumPendingFrame = null;
      }
    },
  };
  job = createGifJob(scope, exporter, { onFrame: () => job.cancel() });
  await assert.rejects(job.run(), { name: "AbortError" });
  assert.deepEqual(exporter.failed, ["AbortError"], "cancel reports one failure");
  assert.equal(draws, 0, "the cancelled frame is not encoded");
  assert.equal(exporter.framesRendered, 0, "the cancelled frame does not count");
  assert.deepEqual([copy.width, copy.height], [0, 0], "the temporary canvas is released");
});

test("the GIF format keeps size and frame rate and hides the video bitrate", () => {
  const old = global.document;
  global.document = { createElement: () => ({}) };
  try {
    const select = { options: [], selectedIndex: 2, appendChild(option) { this.options.push(option); } };
    const rows = ["Resolution", "Frame rate", "Bitrate", "Quality", "True datamosh", "True datamosh strips I-frames."].map(label =>
      ({ style: { display: "" }, querySelector: () => ({ textContent: label }) }));
    const owner = { params: {} };
    const options = addFormatOptions({ querySelectorAll: () => rows }, select, owner);
    assert.equal(options.select(), true);
    assert.equal(isGif(owner.params), true);
    assert.deepEqual(rows.map(row => row.style.display), ["", "", "none", "none", "none", "none"]);
    owner.params.format = "mp4_h264"; options.update();
    assert.deepEqual(rows.map(row => row.style.display), ["", "", "", "", "none", "none"]);
  } finally { global.document = old; }
});
