"use strict";

const clamp = (value, minimum, maximum) =>
  Math.min(maximum, Math.max(minimum, value));
const ID = "smartmotionblur";
const DISPLAY_NAME = "Smart Motion Blur";

function properties(types) {
  const number = (name, value, min, max, step, decimals) => ({
    dynamic: true,
    name,
    type: types.NUMBER,
    value,
    min,
    max,
    step,
    decimals,
  });
  const option = (name, items) => ({
    dynamic: true,
    name,
    type: types.OPTION,
    value: 0,
    items,
  });
  return {
    enabled: { ...option("Enabled", "off;on"), value: 1 },
    amount: number("Blur Amount", 0.5, 0, 1, 0.01, 2),
    sensitivity: number("Motion Sensitivity", 70, 0, 100, 1, 0),
    smoothness: number("Vector Smoothness", 50, 0, 100, 1, 0),
    maxDisplacement: number("Max Displacement (px/frame)", 256, 1, 256, 1, 0),
    analysis: option("Analysis Frames", "Both;Previous;Next"),
    quality: option("Quality", "Balanced;High"),
    view: option("View", "Result;Motion Vectors;Confidence"),
    reconstruction: option("Reconstruction", "Automatic;Optical Flow;Shutter Samples"),
  };
}

function readSettings(props, frame) {
  const defaults = properties({ NUMBER: 0, OPTION: 1 });
  const result = {};
  for (const [key, definition] of Object.entries(defaults)) {
    let value;
    try {
      value = Number(props[key]?.get(frame));
    } catch (_error) {
      value = NaN;
    }
    const maximum = definition.max ?? definition.items.split(";").length - 1;
    result[key] = clamp(
      Number.isFinite(value) ? value : definition.value,
      definition.min ?? 0,
      maximum,
    );
    if (definition.items) result[key] = Math.round(result[key]);
  }
  return result;
}

function offsets(analysis) {
  return analysis === 1 ? [-1] : analysis === 2 ? [1] : [-1, 1];
}
function usesShutterSamples(settings, scene) {
  return !settings.view &&
    (settings.reconstruction === 2 || (!settings.reconstruction && scene));
}
// A shorter shutter needs fewer subframes for the same distance between them.
// Default 0.5 uses 32 (Balanced) / 64 (High); shorter shutters scale down in
// powers of two so the reduction can average groups of eight.
function captureCount(quality, amount = 1) {
  const shift = Math.max(-2, Math.min(0, Math.ceil(Math.log2(Math.max(1e-6, amount) * 2))));
  return (quality ? 64 : 32) * 2 ** shift;
}
function shutterTimes(amount, count) {
  return Array.from({ length: count }, (_, index) => ((index + 0.5) / count - 0.5) * amount);
}
module.exports = { ID, DISPLAY_NAME, properties, readSettings, offsets, usesShutterSamples, captureCount, shutterTimes };
