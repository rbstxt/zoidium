"use strict";

// GIF87a/89a decoder, frame picker and asset detection for Animated GIF.
// Decoder design is a port of the gif.js decoder from DaviFX's OpenZoid
// (https://www.youtube.com/@davifxarts): GIF87a/89a, LZW, interlace,
// palettes, transparency and disposal modes 0-3 composited on a scratch
// buffer, per-frame canvases, 0-1 cs delays replaced by 100 ms, and caps
// of 512 frames / 64 megapixels.

const MAX_FRAMES = 512;
const MAX_PIXELS = 67108864;
const MIN_FRAME_SECONDS = 0.1;

  function defaultCreateCanvas(width, height, doc) {
    const target = doc || (typeof document !== "undefined" ? document : null);
    if (!target || typeof target.createElement !== "function") return null;
    const canvas = target.createElement("canvas");
    if (!canvas) return null;
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  function hasCanvas2D(doc) {
    try {
      const canvas = defaultCreateCanvas(1, 1, doc);
      const ctx = canvas && canvas.getContext && canvas.getContext("2d");
      return Boolean(ctx && typeof ctx.createImageData === "function" && typeof ctx.putImageData === "function");
    } catch (_error) {
      return false;
    }
  }

  function lzwDecode(minCodeSize, data, pixelCount) {
    const clearCode = 1 << minCodeSize;
    const endCode = clearCode + 1;
    let codeSize = minCodeSize + 1;
    let nextCode = endCode + 1;
    let dictionary = [];
    for (let i = 0; i < clearCode; i++) dictionary[i] = [i];
    const output = new Uint8Array(pixelCount);
    let outputIndex = 0;
    let previous = null;
    let bitBuffer = 0;
    let bitCount = 0;
    let byteIndex = 0;

    function readCode() {
      while (bitCount < codeSize) {
        if (byteIndex >= data.length) return -1;
        bitBuffer |= data[byteIndex++] << bitCount;
        bitCount += 8;
      }
      const code = bitBuffer & ((1 << codeSize) - 1);
      bitBuffer >>= codeSize;
      bitCount -= codeSize;
      return code;
    }

    while (outputIndex < pixelCount) {
      const code = readCode();
      if (code < 0) break;
      if (code === clearCode) {
        codeSize = minCodeSize + 1;
        nextCode = endCode + 1;
        dictionary = [];
        for (let i = 0; i < clearCode; i++) dictionary[i] = [i];
        previous = null;
        continue;
      }
      if (code === endCode) break;
      let entry;
      if (code < nextCode && dictionary[code]) {
        entry = dictionary[code];
      } else if (previous) {
        entry = previous.concat(previous[0]);
      } else {
        break;
      }
      for (let i = 0; i < entry.length && outputIndex < pixelCount; i++) {
        output[outputIndex++] = entry[i];
      }
      if (previous) {
        dictionary[nextCode] = previous.concat(entry[0]);
        nextCode++;
        if (nextCode === (1 << codeSize) && codeSize < 12) codeSize++;
      }
      previous = entry;
    }
    return output.subarray(0, outputIndex);
  }

  // Note: OpenZoid used a step of 8 for every pass, which drops rows for
  // most heights. The GIF89a spec steps are 8, 8, 4, 2 per pass.
  function deinterlace(indices, width, height) {
    const output = new Uint8Array(width * height);
    const rowLengths = indices.length < output.length ? new Uint32Array(height) : null;
    const starts = [0, 4, 2, 1];
    const steps = [8, 8, 4, 2];
    let line = 0;
    for (let pass = 0; pass < starts.length; pass++) {
      for (let row = starts[pass]; row < height; row += steps[pass]) {
        if (line >= height) break;
        output.set(indices.subarray(line * width, line * width + width), row * width);
        if (rowLengths) rowLengths[row] = Math.max(0, Math.min(width, indices.length - line * width));
        line++;
      }
    }
    return { indices: output, rowLengths };
  }

  // Decodes a GIF87a/89a buffer into composited per-frame canvases.
  // Returns { width, height, frames, cumulative, total } or null.
  // createCanvas is injectable so tests can supply a fake 2D canvas.
  function decode(buffer, createCanvas) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length < 13) return null;
    const signature = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (signature !== "GIF87a" && signature !== "GIF89a") return null;

    let position = 6;
    const length = bytes.length;
    const width = bytes[position] | (bytes[position + 1] << 8);
    const height = bytes[position + 2] | (bytes[position + 3] << 8);
    position += 4;
    const packed = bytes[position++];
    position += 2;
    if (width < 1 || height < 1) return null;
    if (width * height > MAX_PIXELS) return null;

    let globalTable = null;
    if (packed & 0x80) {
      const globalSize = 1 << ((packed & 0x07) + 1);
      if (position + globalSize * 3 > length) return null;
      globalTable = bytes.subarray(position, position + globalSize * 3);
      position += globalSize * 3;
    }

    const makeCanvas = createCanvas || defaultCreateCanvas;
    const scratch = makeCanvas(width, height);
    if (!scratch) return null;
    const scratchContext = scratch.getContext("2d");
    if (!scratchContext) return null;
    const imageData = scratchContext.createImageData(width, height);
    const pixels = imageData.data;
    const frames = [];
    const cumulative = [];
    let total = 0;
    let budget = MAX_PIXELS;
    let delay = 0;
    let disposal = 0;
    let transparent = -1;

    function readByte() {
      return position < length ? bytes[position++] : -1;
    }

    function readUint16() {
      if (position + 1 >= length) return 0;
      const value = bytes[position] | (bytes[position + 1] << 8);
      position += 2;
      return value;
    }

    function skipSubBlocks() {
      while (position < length) {
        const size = readByte();
        if (size <= 0) break;
        position += size;
      }
    }

    function readSubBlocks() {
      const chunks = [];
      let totalSize = 0;
      while (position < length) {
        const size = readByte();
        if (size <= 0) break;
        const end = Math.min(position + size, length);
        chunks.push(bytes.subarray(position, end));
        totalSize += end - position;
        position = end;
      }
      const data = new Uint8Array(totalSize);
      let offset = 0;
      for (const chunk of chunks) {
        data.set(chunk, offset);
        offset += chunk.length;
      }
      return data;
    }

    while (position < length && frames.length < MAX_FRAMES && budget >= width * height) {
      const block = readByte();
      if (block < 0 || block === 0x3b) break;
      if (block === 0x21) {
        const label = readByte();
        if (label === 0xf9) {
          readByte();
          const flags = readByte();
          delay = readUint16();
          const transparentIndex = readByte();
          readByte();
          disposal = (flags >> 2) & 0x07;
          transparent = flags & 0x01 ? transparentIndex : -1;
        } else {
          skipSubBlocks();
        }
        continue;
      }
      if (block !== 0x2c) break;

      const left = readUint16();
      const top = readUint16();
      const frameWidth = readUint16();
      const frameHeight = readUint16();
      if (frameWidth < 1 || frameHeight < 1 || frameWidth * frameHeight > MAX_PIXELS) return null;
      const imageFlags = readByte();
      let localTable = null;
      if (imageFlags & 0x80) {
        const localSize = 1 << ((imageFlags & 0x07) + 1);
        if (position + localSize * 3 > length) return null;
        localTable = bytes.subarray(position, position + localSize * 3);
        position += localSize * 3;
      }
      const interlaced = (imageFlags & 0x40) !== 0;
      const table = localTable || globalTable;
      const minCodeSize = readByte();
      if (minCodeSize < 1 || minCodeSize > 8) return null;
      const data = readSubBlocks();
      let indices = lzwDecode(minCodeSize, data, frameWidth * frameHeight);
      let rowLengths = null;
      if (interlaced) {
        const result = deinterlace(indices, frameWidth, frameHeight);
        indices = result.indices;
        rowLengths = result.rowLengths;
      }

      const snapshot = disposal === 3 ? pixels.slice() : null;
      if (table) {
        for (let y = 0; y < frameHeight; y++) {
          const targetY = top + y;
          if (targetY < 0 || targetY >= height) continue;
          for (let x = 0; x < frameWidth; x++) {
            if (rowLengths ? x >= rowLengths[y] : y * frameWidth + x >= indices.length) continue;
            const targetX = left + x;
            if (targetX < 0 || targetX >= width) continue;
            const index = indices[y * frameWidth + x];
            if (index === transparent) continue;
            const target = (targetY * width + targetX) * 4;
            const color = index * 3;
            if (color + 2 >= table.length) continue;
            pixels[target] = table[color];
            pixels[target + 1] = table[color + 1];
            pixels[target + 2] = table[color + 2];
            pixels[target + 3] = 255;
          }
        }
      }

      const frameCanvas = makeCanvas(width, height);
      if (!frameCanvas) return null;
      frameCanvas.getContext("2d").putImageData(imageData, 0, 0);
      const seconds = (delay < 2 ? 10 : delay) / 100;
      frames.push({ canvas: frameCanvas, seconds });
      total += seconds;
      cumulative.push(total);
      budget -= width * height;

      if (disposal === 2) {
        for (let clearY = top; clearY < top + frameHeight; clearY++) {
          if (clearY < 0 || clearY >= height) continue;
          for (let clearX = left; clearX < left + frameWidth; clearX++) {
            if (clearX < 0 || clearX >= width) continue;
            const clearTarget = (clearY * width + clearX) * 4;
            pixels[clearTarget] = 0;
            pixels[clearTarget + 1] = 0;
            pixels[clearTarget + 2] = 0;
            pixels[clearTarget + 3] = 0;
          }
        }
      } else if (disposal === 3 && snapshot) {
        pixels.set(snapshot);
      }
      disposal = 0;
      transparent = -1;
      delay = 0;
    }

    if (frames.length === 0) return null;
    if (total <= 0) {
      total = 0;
      cumulative.length = 0;
      for (const frame of frames) {
        total += frame.seconds;
        cumulative.push(total);
      }
    }
    return { width, height, frames, cumulative, total };
  }

  // Pure frame picker: loops time into [0, total) and returns the first
  // frame whose cumulative end exceeds it (matches OpenZoid seek).
  function pickFrameIndex(cumulative, total, time) {
    if (!cumulative || cumulative.length === 0 || !(total > 0)) return 0;
    let t = time % total;
    if (t < 0) t += total;
    // Guard against -0 and rounding at the loop seam.
    if (t < 0) t = 0;
    for (let i = 0; i < cumulative.length; i++) {
      if (t < cumulative[i]) return i;
    }
    return cumulative.length - 1;
  }

  function isGifAsset(asset) {
    if (!asset) return false;
    const filename = asset.filename || "";
    const url = asset.url || "";
    return /\.gif([?#].*)?$/i.test(filename) || /\.gif([?#].*)?$/i.test(url);
  }

module.exports = {
  MAX_FRAMES,
  MAX_PIXELS,
  MIN_FRAME_SECONDS,
  defaultCreateCanvas,
  decode,
  pickFrameIndex,
  isGifAsset,
};
