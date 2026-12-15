"use strict";

// GIF89a writer: one palette per frame, ordered dithering, and only the pixels
// that changed since the previous frame. It has no DOM use, so it runs in tests.

const MAX_CODE = 4095;
const HASH_SIZE = 1 << 20;
// 8x8 Bayer matrix, shifted to the range -0.5 to 0.5.
const BAYER = (() => {
  const values = new Float32Array(64);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    let value = 0;
    for (let bit = 0; bit < 3; bit++) {
      const a = (x >> bit) & 1, b = (y >> bit) & 1;
      value = (value << 2) | ((a ^ b) << 1) | b;
    }
    values[y * 8 + x] = (value + 0.5) / 64 - 0.5;
  }
  return values;
})();

// A player treats a delay under 2/100 s as 10/100 s, so 50 fps is the limit.
// Above it, every second (or third) frame is used.
function gifFrameStep(rate) {
  if (!(rate > 0)) throw new Error("The frame rate must be above 0.");
  return Math.max(1, Math.ceil(rate / 50));
}

// Delays are whole hundredths of a second. Rounding the frame boundaries keeps
// the total duration exact, for example 3, 4, 3 at 30 fps.
function gifDelay(start, end, rate) {
  return Math.max(2, Math.round(end * 100 / rate) - Math.round(start * 100 / rate));
}

// Splits the colors into at most `limit` boxes, each time the box with the
// largest error, at the mean of its widest axis.
function splitColors(points, limit) {
  const { count, sums, order } = points;
  const measure = (start, end) => {
    let total = 0;
    const mean = [0, 0, 0], spread = [0, 0, 0];
    for (let i = start; i < end; i++) {
      const p = order[i];
      total += count[p];
      for (let c = 0; c < 3; c++) mean[c] += sums[p * 3 + c];
    }
    for (let c = 0; c < 3; c++) mean[c] /= total;
    for (let i = start; i < end; i++) {
      const p = order[i];
      for (let c = 0; c < 3; c++) {
        const delta = sums[p * 3 + c] / count[p] - mean[c];
        spread[c] += delta * delta * count[p];
      }
    }
    const axis = spread[0] >= spread[1] && spread[0] >= spread[2] ? 0 : spread[1] >= spread[2] ? 1 : 2;
    return { start, end, total, mean, axis, error: spread[0] + spread[1] + spread[2], widest: spread[axis] };
  };
  const boxes = [measure(0, order.length)];
  while (boxes.length < limit) {
    let best = -1;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].end - boxes[i].start > 1 && boxes[i].widest > 0
        && (best < 0 || boxes[i].widest > boxes[best].widest)) best = i;
    }
    if (best < 0) break;
    const { start, end, axis, mean } = boxes[best];
    let low = start, high = end - 1;
    while (low <= high) {
      const p = order[low];
      if (sums[p * 3 + axis] / count[p] <= mean[axis]) low++;
      else { order[low] = order[high]; order[high--] = p; }
    }
    if (low === start || low === end) { boxes[best].widest = 0; continue; }
    boxes[best] = measure(start, low);
    boxes.push(measure(low, end));
  }
  return boxes;
}

// Returns { colors, lookup } for the given pixels. `lookup(r, g, b)` gives a
// palette index, and `spread` the size of the dither pattern (0 = exact colors).
function buildPalette(pixels, use, limit) {
  const exact = new Map();
  for (let i = 0, p = 0; i < use.length; i++, p += 4) {
    if (!use[i]) continue;
    const key = pixels[p] << 16 | pixels[p + 1] << 8 | pixels[p + 2];
    if (exact.has(key)) continue;
    if (exact.size === limit) { exact.clear(); exact.full = true; break; }
    exact.set(key, exact.size);
  }
  if (!exact.full) {
    const colors = new Uint8Array(exact.size * 3);
    for (const [key, index] of exact) colors.set([key >> 16, key >> 8 & 255, key & 255], index * 3);
    return { colors, spread: 0, lookup: (r, g, b) => exact.get(r << 16 | g << 8 | b) };
  }
  // 5 bits per channel group near colors; the sums keep their true averages.
  const bins = new Int32Array(32768).fill(-1);
  const count = [], sums = [];
  for (let i = 0, p = 0; i < use.length; i++, p += 4) {
    if (!use[i]) continue;
    const r = pixels[p], g = pixels[p + 1], b = pixels[p + 2];
    const key = r >> 3 << 10 | g >> 3 << 5 | b >> 3;
    let bin = bins[key];
    if (bin < 0) { bin = bins[key] = count.length; count.push(0); sums.push(0, 0, 0); }
    count[bin]++;
    sums[bin * 3] += r; sums[bin * 3 + 1] += g; sums[bin * 3 + 2] += b;
  }
  const order = Int32Array.from(count, (_value, index) => index);
  const boxes = splitColors({ count, sums, order }, limit);
  const colors = new Uint8Array(boxes.length * 3);
  let error = 0, total = 0;
  boxes.forEach((box, index) => {
    for (let c = 0; c < 3; c++) colors[index * 3 + c] = Math.round(box.mean[c]);
    error += box.error; total += box.total;
  });
  // A uniform error of this size has the same deviation as the measured one.
  const spread = Math.min(32, Math.sqrt(error / total / 3) * Math.sqrt(12));
  const cache = new Int16Array(262144).fill(-1);
  const size = boxes.length;
  function lookup(r, g, b) {
    const key = r >> 2 << 12 | g >> 2 << 6 | b >> 2;
    let index = cache[key];
    if (index >= 0) return index;
    r = r & 252 | 2; g = g & 252 | 2; b = b & 252 | 2;
    let best = Infinity;
    for (let i = 0, p = 0; i < size; i++, p += 3) {
      const dr = colors[p] - r, dg = colors[p + 1] - g, db = colors[p + 2] - b;
      const distance = dr * dr * 3 + dg * dg * 6 + db * db;
      if (distance < best) { best = distance; index = i; }
    }
    cache[key] = index;
    return index;
  }
  return { colors, spread, lookup };
}

class ByteList {
  constructor(size) { this.data = new Uint8Array(size); this.length = 0; }
  reserve(extra) {
    if (this.length + extra <= this.data.length) return;
    const next = new Uint8Array(Math.max(this.data.length * 2, this.length + extra));
    next.set(this.data.subarray(0, this.length));
    this.data = next;
  }
  push(...bytes) { this.reserve(bytes.length); for (const byte of bytes) this.data[this.length++] = byte; }
  word(value) { this.push(value & 255, value >> 8 & 255); }
  append(bytes) { this.reserve(bytes.length); this.data.set(bytes, this.length); this.length += bytes.length; }
  take() { return this.data.slice(0, this.length); }
}

const table = { codes: null, generation: 0 };

// LZW with variable code size, written in blocks of at most 255 bytes.
function writeLzw(out, indices, minimum) {
  table.codes ||= new Uint32Array(HASH_SIZE);
  const codes = table.codes;
  const clear = 1 << minimum, end = clear + 1;
  let next = end + 1, size = minimum + 1, bits = 0, held = 0, blockStart = 0;
  function reset() {
    // A slot holds 20 bits of generation and 12 bits of code, so the table
    // needs no clearing between dictionaries.
    if (++table.generation >= 1 << 20) { codes.fill(0); table.generation = 1; }
    next = end + 1; size = minimum + 1;
  }
  function openBlock() { out.reserve(256); blockStart = out.length++; }
  function closeBlock() { out.data[blockStart] = out.length - blockStart - 1; }
  function byte(value) {
    if (out.length - blockStart === 256) { closeBlock(); openBlock(); }
    out.data[out.length++] = value;
  }
  function emit(code) {
    held |= code << bits;
    bits += size;
    while (bits >= 8) { byte(held & 255); held >>>= 8; bits -= 8; }
  }
  out.push(minimum);
  openBlock();
  reset();
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const value = indices[i], slot = prefix << 8 | value, entry = codes[slot];
    if (entry >>> 12 === table.generation) { prefix = entry & MAX_CODE; continue; }
    emit(prefix);
    if (next <= MAX_CODE) {
      codes[slot] = (table.generation << 12 | next) >>> 0;
      // The decoder adds its entry one code later, so the size grows after it.
      if (next === 1 << size) size++;
      next++;
    } else {
      emit(clear);
      reset();
    }
    prefix = value;
  }
  emit(prefix);
  if (next === 1 << size && size < 12) size++;
  emit(end);
  if (bits > 0) byte(held & 255);
  closeBlock();
  if (out.length - blockStart === 1) out.length = blockStart;
  out.push(0);
}

function createGifEncoder({ width, height, transparent = false }) {
  if (!(width > 0 && height > 0 && width <= 65535 && height <= 65535)) throw new Error("The GIF size is not valid.");
  const pixelCount = width * height;
  let chunks = [];
  let previous = null, pending = null;

  const header = new ByteList(64);
  header.append(Uint8Array.from("GIF89a", character => character.charCodeAt(0)));
  header.word(width); header.word(height);
  // No global palette; 8 bits per channel.
  header.push(0x70, 0, 0);
  header.push(0x21, 0xff, 11);
  header.append(Uint8Array.from("NETSCAPE2.0", character => character.charCodeAt(0)));
  // Loop forever.
  header.push(3, 1, 0, 0, 0);
  chunks.push(header.take());

  function flush() {
    if (!pending) return;
    const control = new ByteList(8);
    // Disposal 1 keeps the picture, 2 clears the frame's own area.
    control.push(0x21, 0xf9, 4, (transparent ? 2 : 1) << 2 | (pending.hasTransparent ? 1 : 0));
    control.word(Math.min(65535, pending.delay));
    control.push(pending.transparentIndex, 0);
    chunks.push(control.take(), pending.image);
    pending = null;
  }

  // `pixels` is RGBA with straight alpha, top row first.
  function addFrame(pixels, delay) {
    if (pixels.length !== pixelCount * 4) throw new Error("The GIF frame size changed.");
    const use = new Uint8Array(pixelCount);
    let left = width, right = -1, top = height, bottom = -1, changed = !previous;
    const words = pixels.byteOffset % 4 === 0
      ? new Uint32Array(pixels.buffer, pixels.byteOffset, pixelCount)
      : new Uint32Array(new Uint8Array(pixels).buffer);
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
      const different = !previous || words[i] !== previous[i];
      if (different) changed = true;
      if (transparent ? pixels[i * 4 + 3] < 128 : !different) continue;
      use[i] = 1;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
    if (!changed && pending.delay + delay <= 65535) { pending.delay += delay; return; }
    flush();
    previous = words.slice();
    // An empty picture still needs one pixel to carry its delay.
    if (right < 0) { left = right = top = bottom = 0; }
    const frameWidth = right - left + 1, frameHeight = bottom - top + 1;
    const palette = buildPalette(pixels, use, 255);
    const colorCount = palette.colors.length / 3;
    const indices = new Uint8Array(frameWidth * frameHeight);
    const limit = (value) => value < 0 ? 0 : value > 255 ? 255 : value;
    let hasTransparent = false;
    for (let y = top, o = 0; y <= bottom; y++) for (let x = left, i = y * width + left; x <= right; x++, i++, o++) {
      if (!use[i]) { indices[o] = colorCount; hasTransparent = true; continue; }
      const p = i * 4;
      if (palette.spread) {
        // The pattern is fixed to the picture, so still areas do not flicker.
        const shift = Math.round(BAYER[(y & 7) << 3 | x & 7] * palette.spread);
        indices[o] = palette.lookup(limit(pixels[p] + shift), limit(pixels[p + 1] + shift), limit(pixels[p + 2] + shift));
      } else indices[o] = palette.lookup(pixels[p], pixels[p + 1], pixels[p + 2]);
    }
    const used = colorCount + (hasTransparent ? 1 : 0);
    let depth = 1;
    while (1 << depth < used) depth++;
    const image = new ByteList(1024 + (indices.length >> 2));
    image.push(0x2c);
    image.word(left); image.word(top); image.word(frameWidth); image.word(frameHeight);
    image.push(0x80 | depth - 1);
    const colors = new Uint8Array(3 << depth);
    colors.set(palette.colors);
    image.append(colors);
    writeLzw(image, indices, Math.max(2, depth));
    pending = { delay, hasTransparent, transparentIndex: hasTransparent ? colorCount : 0, image: image.take() };
  }

  // Hands over the finished bytes, so a long export does not keep them all.
  function take() {
    const ready = chunks;
    chunks = [];
    return ready;
  }

  return {
    addFrame,
    take,
    finish() {
      flush();
      chunks.push(Uint8Array.of(0x3b));
      return take();
    },
  };
}

module.exports = { createGifEncoder, gifDelay, gifFrameStep };
