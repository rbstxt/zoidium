"use strict";

// Animated GIF decoder edge cases that the compact fixture encoder cannot
// reach: growing LZW code widths, a full dictionary without a clear code, and
// files that stop at any byte.

const assert = require("node:assert/strict");
const test = require("node:test");

const decoder = require("../plugins/gif-support/gif-decoder.js");
const { buildGif, makeFakeCanvas, twoFrameGifBytes } = require("./gif-support-fixture.js");

// A standard GIF LZW encoder. `clearWhenFull: false` keeps the full 4096-entry
// dictionary for the rest of the image, which the format allows.
function lzwEncode(minCodeSize, indices, { clearWhenFull = true } = {}) {
  const clear = 1 << minCodeSize, end = clear + 1, out = [];
  let bits = 0, acc = 0, width, next, table;
  const reset = () => {
    table = new Map();
    for (let i = 0; i < clear; i++) table.set(String(i), i);
    next = end + 1;
    width = minCodeSize + 1;
  };
  const emit = code => {
    acc |= code << bits;
    bits += width;
    while (bits >= 8) { out.push(acc & 255); acc >>>= 8; bits -= 8; }
  };
  reset();
  emit(clear);
  let prefix = String(indices[0]), resets = 0, fullCodes = 0;
  for (let i = 1; i < indices.length; i++) {
    const candidate = prefix + "," + indices[i];
    if (table.has(candidate)) { prefix = candidate; continue; }
    emit(table.get(prefix));
    if (next < 4096) {
      table.set(candidate, next++);
      // The decoder is one entry behind, so it widens after this code.
      if (next - 1 === 1 << width && width < 12) width++;
    } else if (clearWhenFull) { emit(clear); reset(); resets++; } else fullCodes++;
    prefix = String(indices[i]);
  }
  emit(table.get(prefix));
  emit(end);
  if (bits) out.push(acc & 255);
  return { data: Uint8Array.from(out), resets, fullCodes };
}

function gifWithStream(width, height, palette, minCodeSize, data) {
  const base = buildGif({ width, height, palette, frames: [] });
  const bytes = Array.from(base.subarray(0, base.length - 1));
  bytes.push(0x2c, 0, 0, 0, 0, width & 255, width >> 8, height & 255, height >> 8, 0, minCodeSize);
  for (let i = 0; i < data.length; i += 255) {
    const chunk = data.subarray(i, i + 255);
    bytes.push(chunk.length, ...chunk);
  }
  bytes.push(0, 0x3b);
  return Uint8Array.from(bytes);
}

function noise(length, colors) {
  let state = 0x2545f491;
  return Array.from({ length }, () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return (state >>> 0) % colors;
  });
}

function decodedIndices(decoded, palette) {
  const lookup = new Map(palette.map((color, index) => [color.join(), index]));
  const { data } = decoded.frames[0].canvas._last, out = [];
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i + 3], 255);
    out.push(lookup.get([data[i], data[i + 1], data[i + 2]].join()));
  }
  return out;
}

const palette16 = Array.from({ length: 16 }, (_, i) => [i * 16, 255 - i * 16, i]);

test("LZW code widths grow to 12 bits and reset after a clear code", () => {
  const indices = noise(160 * 160, 16);
  const { data, resets } = lzwEncode(4, indices);
  assert.ok(resets >= 1, "the image is large enough to fill the dictionary");
  const decoded = decoder.decode(gifWithStream(160, 160, palette16, 4, data), makeFakeCanvas);
  assert.deepEqual(decodedIndices(decoded, palette16), indices);
});

test("a full LZW dictionary stays usable when the encoder sends no clear code", () => {
  const indices = noise(160 * 160, 16);
  const { data, fullCodes } = lzwEncode(4, indices, { clearWhenFull: false });
  assert.ok(fullCodes > 100, "codes continue after the dictionary is full");
  const decoded = decoder.decode(gifWithStream(160, 160, palette16, 4, data), makeFakeCanvas);
  assert.deepEqual(decodedIndices(decoded, palette16), indices);
});

test("a damaged code stream cannot make the dictionary refer to itself", () => {
  // Code 30 arrives before entry 30 exists, then entries 19 and 30 name each other.
  const codes = [16, 0, 30, ...new Array(10).fill(1), 19, 1, 30, 17];
  const bytes = [];
  codes.forEach((code, index) => {
    for (let bit = 0; bit < 5; bit++) {
      const at = index * 5 + bit;
      bytes[at >> 3] = (bytes[at >> 3] || 0) | (((code >> bit) & 1) << (at & 7));
    }
  });
  assert.equal(decoder.decode(gifWithStream(40, 40, palette16, 4, Uint8Array.from(bytes)), makeFakeCanvas).frames.length, 1);
});

test("repeated colors use codes that the decoder has not stored yet", () => {
  const indices = new Array(40 * 40).fill(3);
  const { data } = lzwEncode(4, indices);
  const decoded = decoder.decode(gifWithStream(40, 40, palette16, 4, data), makeFakeCanvas);
  assert.deepEqual(decodedIndices(decoded, palette16), indices);
});

test("a GIF cut at any byte gives no result or a consistent frame list", () => {
  const bytes = twoFrameGifBytes(), full = decoder.decode(bytes, makeFakeCanvas);
  assert.equal(full.frames.length, 2);
  for (let length = 0; length <= bytes.length; length++) {
    const decoded = decoder.decode(bytes.slice(0, length), makeFakeCanvas);
    if (!decoded) continue;
    assert.equal(decoded.cumulative.length, decoded.frames.length, `cut at ${length}`);
    assert.ok(decoded.frames.length >= 1 && decoded.frames.length <= 2);
    assert.ok(decoded.frames.every(frame => Number.isFinite(frame.seconds) && frame.seconds > 0));
    assert.equal(decoded.total, decoded.cumulative.at(-1));
  }
});

test("flipped bytes never throw and never write outside the logical screen", () => {
  const bytes = twoFrameGifBytes();
  for (let offset = 13; offset < bytes.length; offset++) for (const value of [0x00, 0x7f, 0xff]) {
    const copy = bytes.slice();
    copy[offset] = value;
    const decoded = decoder.decode(copy, makeFakeCanvas);
    if (!decoded) continue;
    for (const { canvas } of decoded.frames) {
      assert.equal(canvas._last.data.length, 2 * 1 * 4, `byte ${offset} = ${value}`);
    }
  }
});

test("empty input has no frames", () => {
  for (const input of [null, undefined, [], new ArrayBuffer(0), new Uint8Array(12)]) {
    assert.equal(decoder.decode(input, makeFakeCanvas), null);
  }
});

test("a host without a usable canvas gives no result", () => {
  const bytes = twoFrameGifBytes();
  assert.equal(decoder.decode(bytes, () => null), null);
  assert.equal(decoder.decode(bytes, () => ({ getContext: () => null })), null);
  let calls = 0;
  assert.equal(decoder.decode(bytes, (w, h) => (++calls > 1 ? null : makeFakeCanvas(w, h))), null);
});

test("frame selection always returns a valid index", () => {
  const cumulative = [0.1, 0.35, 0.4], total = 0.4;
  for (const time of [NaN, Infinity, -Infinity, -0, -1e-18, 1e15, -1e15, Number.MAX_VALUE, 0.4]) {
    const index = decoder.pickFrameIndex(cumulative, total, time);
    assert.ok(Number.isInteger(index) && index >= 0 && index < cumulative.length, String(time));
  }
  assert.equal(decoder.pickFrameIndex(cumulative, total, -0), 0);
  assert.equal(decoder.pickFrameIndex(cumulative, total, total), 0, "the loop end is the next loop start");
  for (const [list, length] of [[null, 1], [[], 1], [[0.1], 0], [[0.1], NaN]]) {
    assert.equal(decoder.pickFrameIndex(list, length, 0.05), 0);
  }
});
