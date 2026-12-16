"use strict";

// Joins PNG files into one animated PNG and reads single frames back without
// decoding the others. The compressed picture data is copied as it is, so an
// imported sequence keeps every pixel, and no frame is decoded twice.

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
// Chunks before the picture data that change how it decodes. Text, dates and
// print sizes are left out.
const DECODING = new Set(["IHDR", "PLTE", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "cICP", "sBIT"]);
const IDAT = Uint8Array.of(0x49, 0x44, 0x41, 0x54);
const FDAT = Uint8Array.of(0x66, 0x64, 0x41, 0x54);
const WINDOW = 16384;

let table = null;
function crc32(bytes) {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ c >>> 1 : c >>> 1;
      table[n] = c;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 255] ^ crc >>> 8;
  return (crc ^ 0xffffffff) >>> 0;
}

function multiply(a, b) {
  let product = 0;
  for (let bit = 0; bit < 32; bit++) {
    if (a & 0x80000000 >>> bit) product ^= b;
    b = b & 1 ? b >>> 1 ^ 0xedb88320 : b >>> 1;
  }
  return product >>> 0;
}

// crc32(A + B) is shift(crc32(A), B.length) ^ crc32(B). The same data can get
// another chunk name this way without a pass over its bytes.
let powers = null;
function shift(crc, length) {
  if (!powers) {
    powers = [0x40000000];
    for (let i = 1; i < 64; i++) powers.push(multiply(powers[i - 1], powers[i - 1]));
  }
  for (let n = length, k = 3; n > 0; n = Math.floor(n / 2), k++) if (n % 2) crc = multiply(powers[k], crc);
  return crc >>> 0;
}
const rename = (crc, from, to, length) => (crc ^ shift((crc32(from) ^ crc32(to)) >>> 0, length)) >>> 0;

function uint32(...values) {
  const bytes = new Uint8Array(values.length * 4), view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setUint32(index * 4, value));
  return bytes;
}
function join(...parts) {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { bytes.set(part, at); at += part.length; }
  return bytes;
}
const ascii = text => Uint8Array.from(text, letter => letter.charCodeAt(0));
function chunk(type, data = new Uint8Array(0)) {
  const body = join(ascii(type), data);
  return join(uint32(data.length), body, uint32(crc32(body)));
}
const isPng = bytes => bytes.length >= 8 && SIGNATURE.every((value, index) => bytes[index] === value);

// Returns the size, the chunks that control decoding, and the picture data.
// Null means that the bytes are not a complete PNG file.
function readPng(bytes) {
  if (!isPng(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const head = [], data = [];
  let at = 8, length = 0, crc = 0, complete = false;
  while (at + 12 <= bytes.length) {
    const size = view.getUint32(at), end = at + 12 + size;
    if (end > bytes.length) return null;
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === "IDAT") {
      data.push(bytes.subarray(at + 8, end - 4));
      crc = (shift(crc, size) ^ view.getUint32(end - 4) ^ shift(crc32(IDAT), size)) >>> 0;
      length += size;
    } else if (type === "IEND") { complete = true; break; }
    else if (!data.length && DECODING.has(type)) head.push(bytes.subarray(at, end));
    at = end;
  }
  if (!complete || !length || !head.length || head[0].length !== 25) return null;
  const dimensions = new DataView(head[0].buffer, head[0].byteOffset + 8, 8);
  return { width: dimensions.getUint32(0), height: dimensions.getUint32(4), head: join(...head), data, length, crc };
}

function fraction(rate) {
  let numerator = 1000, denominator = Math.round(rate * 1000);
  while (denominator > 0xffff) { numerator /= 10; denominator = Math.round(denominator / 10); }
  let a = numerator, b = denominator;
  while (b) [a, b] = [b, a % b];
  return [numerator / a, denominator / a];
}

// `frames`: [{ data: [Blob or bytes], length, crc, hold }] with one shared
// `head`. `hold` counts the sequence frames that the picture stays visible.
function buildApng({ width, height, head, frames, rate }) {
  const [numerator, denominator] = fraction(rate);
  const limit = Math.floor(0xffff / numerator);
  const shown = [];
  for (const frame of frames) {
    // A delay has 16 bits. Repeat the picture when a gap is longer.
    for (let left = frame.hold; left > 0; left -= limit) shown.push({ frame, hold: Math.min(left, limit) });
  }
  const parts = [SIGNATURE, head, chunk("acTL", uint32(shown.length, 1))];
  let sequence = 0;
  shown.forEach(({ frame, hold }, index) => {
    const delay = new Uint8Array(6), view = new DataView(delay.buffer);
    view.setUint16(0, hold * numerator);
    view.setUint16(2, denominator);
    parts.push(chunk("fcTL", join(uint32(sequence++, width, height, 0, 0), delay)));
    const name = index ? join(FDAT, uint32(sequence++)) : IDAT;
    const crc = (shift(crc32(name), frame.length) ^ frame.crc) >>> 0;
    parts.push(uint32(frame.length + name.length - 4), name, ...frame.data, uint32(crc));
  });
  parts.push(chunk("IEND"));
  return parts;
}

// Reads a large file through small windows. Only the chunk headers are read.
function createReader(blob) {
  let start = 0, bytes = new Uint8Array(0);
  return async (offset, length) => {
    if (offset < start || offset + length > start + bytes.length) {
      start = offset;
      bytes = new Uint8Array(await blob.slice(offset, offset + Math.max(length, WINDOW)).arrayBuffer());
    }
    if (length > bytes.length - (offset - start)) return null;
    return bytes.slice(offset - start, offset - start + length);
  };
}

// Lists where each frame is stored. Null means that the file has no animation,
// or that its frames build on each other and cannot be read alone.
async function indexApng(blob) {
  const read = createReader(blob);
  const signature = await read(0, 8);
  if (!signature || !isPng(signature)) return null;
  const head = [], frames = [];
  let at = 8, width = 0, height = 0, plays = null, frame = null;
  while (at + 12 <= blob.size) {
    const header = await read(at, 8);
    const size = new DataView(header.buffer).getUint32(0), type = String.fromCharCode(...header.subarray(4));
    const end = at + 12 + size;
    if (end > blob.size || type === "IEND") break;
    if (type === "IDAT" || type === "fdAT") {
      const skip = type === "fdAT" ? 4 : 0;
      if (frame) {
        const crc = new DataView((await read(end - 4, 4)).buffer).getUint32(0);
        const name = skip ? join(FDAT, await read(at + 8, 4)) : IDAT;
        frame.parts.push({ offset: at + 8 + skip, length: size - skip, crc: skip ? rename(crc, name, IDAT, size - skip) : crc });
      }
    } else if (type === "acTL" || type === "fcTL" || !frame && DECODING.has(type)) {
      const bytes = await read(at, 12 + size), view = new DataView(bytes.buffer);
      if (type === "IHDR") { width = view.getUint32(8); height = view.getUint32(12); }
      if (type === "acTL") plays = view.getUint32(12);
      else if (type === "fcTL") {
        const whole = view.getUint32(12) === width && view.getUint32(16) === height && !view.getUint32(20) && !view.getUint32(24);
        if (!whole || frames.length && bytes[33]) return null;
        const seconds = view.getUint16(28) / (view.getUint16(30) || 100);
        frame = { parts: [], seconds: seconds || 0.1 };
        frames.push(frame);
      } else head.push(bytes);
    }
    at = end;
  }
  while (frames.length && !frames[frames.length - 1].parts.length) frames.pop();
  if (plays === null || !width || !height || !frames.length || frames.some(entry => !entry.parts.length)) return null;
  return { width, height, plays, head: join(SIGNATURE, ...head), frames };
}

// One frame as a still PNG file. The picture data stays in the source file.
function framePng(blob, index, number) {
  const parts = [index.head];
  for (const part of index.frames[number].parts) {
    parts.push(uint32(part.length), IDAT, blob.slice(part.offset, part.offset + part.length), uint32(part.crc));
  }
  parts.push(chunk("IEND"));
  return new Blob(parts, { type: "image/png" });
}

module.exports = { crc32, readPng, buildApng, indexApng, framePng };
