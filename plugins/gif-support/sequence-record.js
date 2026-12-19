"use strict";

// An animated PNG as a frame record that decodes one frame when it is needed.
// It has the fields of a decoded GIF, so readers of `data.gif` work with both.

const { indexApng, framePng } = require("./apng.js");

const EARLY = 1e-6;

function isApngAsset(asset) {
  return [asset?.filename, asset?.url].some(name => /\.apng([?#].*)?$/i.test(name || ""));
}

// The last frame stays visible, unless the file says that it repeats.
// Time n / rate can be a little less than the start of frame n.
function pickHeldFrame(cumulative, total, plays, time) {
  let at = time + EARLY;
  if (plays === 0) at = (at % total + total) % total;
  else if (plays > 1 && at < total * plays) at %= total;
  let low = 0, high = cumulative.length - 1;
  while (low < high) {
    const middle = low + high >> 1;
    if (at < cumulative[middle]) high = middle; else low = middle + 1;
  }
  return low;
}

async function decodeBitmap(scope, blob, createCanvas) {
  const bitmap = await scope.createImageBitmap(blob);
  try {
    const canvas = createCanvas(bitmap.width, bitmap.height);
    // Transfer ownership without a full-resolution 2D copy when supported.
    const renderer = scope.ImageBitmapRenderingContext && canvas.getContext("bitmaprenderer");
    if (renderer) renderer.transferFromImageBitmap(bitmap);
    else canvas.getContext("2d").drawImage(bitmap, 0, 0);
    return canvas;
  } finally { bitmap.close?.(); }
}

async function loadSequence(scope, blob, cache, createCanvas) {
  const index = await indexApng(blob);
  // Other APNG files show their still image, as a browser without APNG does.
  if (!index) return { frames: [{ canvas: await decodeBitmap(scope, blob, createCanvas), seconds: 1 }], cumulative: [1], total: 1 };
  const decode = number => decodeBitmap(scope, framePng(blob, index, number), createCanvas);
  const source = cache.createSource({ count: index.frames.length, first: await decode(0), decode });
  const cumulative = [];
  let total = 0;
  const frames = index.frames.map(({ seconds }, number) => {
    cumulative.push(total += seconds);
    return { seconds, get canvas() { return source.show(number); } };
  });
  const pick = time => pickHeldFrame(cumulative, total, index.plays, time);
  return { frames, cumulative, total, lazy: true, warm: () => source.warm(), pick, has: source.has, ensure: source.ensure,
    prepare: time => source.ensure(pick(time)) };
}

async function sequenceSeconds(blob) {
  const index = await indexApng(blob);
  return index ? index.frames.reduce((sum, frame) => sum + frame.seconds, 0) : 0;
}

module.exports = { isApngAsset, pickHeldFrame, loadSequence, sequenceSeconds };
