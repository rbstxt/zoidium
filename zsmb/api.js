"use strict";

const driverModule = require("./driver.js");
const estimatorModule = require("./estimator.js");

const qualityDivisors = Object.freeze({
  full: 1,
  half: 8,
  quarter: 16,
  eighth: 32,
});

function positiveSize(value, name) {
  if (!Number.isInteger(value) || value < 6) throw new RangeError("ZSMB " + name + " must be an integer of at least 6");
  return value;
}

function finiteRange(value, fallback, min, max, name) {
  const result = value === undefined ? fallback : Number(value);
  if (!Number.isFinite(result) || result < min || result > max) {
    throw new RangeError("ZSMB " + name + " must be a number from " + min + " to " + max);
  }
  return result;
}

function qualityName(value) {
  const result = value === undefined ? "half" : value;
  if (!Object.prototype.hasOwnProperty.call(qualityDivisors, result)) {
    throw new RangeError('ZSMB quality must be "full", "half", "quarter", or "eighth"');
  }
  return result;
}

function equalBytes(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) return false;
  return true;
}

function copyBytes(previous, source) {
  const result = previous && previous.length === source.length ? previous : new Uint8Array(source.length);
  result.set(source);
  return result;
}

function createFactory(sources) {
  return function createZSMB(gl, options = {}) {
    let frameWidth = positiveSize(options.width, "width");
    let frameHeight = positiveSize(options.height, "height");
    const gpu = driverModule.create(gl, sources);
    const exactEstimator = estimatorModule.createEstimator();
    const smoothEstimator = estimatorModule.createSmoothEstimator();
    let disposed = false;
    let directCurrent = null;
    let directPrevious = null;
    let scaledPair = null;
    let cache = null;

    function ensureOpen() {
      if (disposed) throw new Error("This ZSMB instance has been disposed");
    }

    function resize(width, height) {
      ensureOpen();
      width = positiveSize(width, "width");
      height = positiveSize(height, "height");
      if (width === frameWidth && height === frameHeight) return;
      frameWidth = width;
      frameHeight = height;
      directCurrent = directPrevious = scaledPair = cache = null;
    }

    function analysisSize(quality) {
      const divisor = qualityDivisors[quality];
      return {
        divisor,
        width: Math.max(6, Math.min(frameWidth, Math.floor(frameWidth / divisor))),
        height: Math.max(6, Math.min(frameHeight, Math.floor(frameHeight / divisor))),
      };
    }

    function readPair(current, previous, width, height) {
      const bytes = width * height * 4;
      if (width === frameWidth && height === frameHeight) {
        if (!directCurrent || directCurrent.length !== bytes) directCurrent = new Uint8Array(bytes);
        if (!directPrevious || directPrevious.length !== bytes) directPrevious = new Uint8Array(bytes);
        gpu.readTexture(current, width, height, directCurrent);
        gpu.readTexture(previous, width, height, directPrevious);
        return { current: directCurrent, previous: directPrevious };
      }
      if (!scaledPair || scaledPair.length !== bytes * 2) scaledPair = new Uint8Array(bytes * 2);
      return gpu.readScaledPair(current, previous, width, height, scaledPair);
    }

    function estimate(pair, analysis, sensitivity, quality) {
      const key = [frameWidth, frameHeight, analysis.width, analysis.height, sensitivity, quality].join(":");
      if (cache && cache.key === key && equalBytes(cache.current, pair.current) && equalBytes(cache.previous, pair.previous)) {
        return cache.field;
      }
      const estimator = analysis.divisor === 1 ? exactEstimator : smoothEstimator;
      const field = estimator.estimate(pair.current, pair.previous, analysis.width, analysis.height, sensitivity, frameWidth, frameHeight);
      if (analysis.width !== frameWidth || analysis.height !== frameHeight) {
        const scaleX = (frameWidth - 1) / (analysis.width - 1);
        const scaleY = (frameHeight - 1) / (analysis.height - 1);
        for (let index = 0; index < field.data.length; index += 4) {
          field.data[index] *= scaleX;
          field.data[index + 1] *= scaleY;
        }
      }
      cache = {
        key,
        current: copyBytes(cache?.current, pair.current),
        previous: copyBytes(cache?.previous, pair.previous),
        field,
      };
      return field;
    }

    function render(parameters = {}) {
      ensureOpen();
      const current = parameters.current;
      const previous = parameters.previous;
      if (!current || typeof current !== "object") throw new TypeError("ZSMB render needs a current WebGLTexture");
      if (!previous || typeof previous !== "object") throw new TypeError("ZSMB render needs a previous WebGLTexture");
      const amount = finiteRange(parameters.amount, 0.5, 0, 10, "amount");
      const sensitivity = finiteRange(parameters.sensitivity, 0.7, 0, 1, "sensitivity");
      const quality = qualityName(parameters.quality);
      const output = parameters.output === undefined ? null : parameters.output;
      const state = gpu.saveState();
      try {
        gpu.resetPixelStore();
        if (amount === 0 || sensitivity === 0) {
          gpu.copy(current, output, frameWidth, frameHeight);
          return;
        }
        const analysis = analysisSize(quality);
        const pair = readPair(current, previous, analysis.width, analysis.height);
        const field = estimate(pair, analysis, sensitivity, quality);
        const flow = gpu.uploadField(field);
        gpu.renderBlur(current, flow, output, frameWidth, frameHeight, amount);
      } finally {
        gpu.restoreState(state);
      }
    }

    function dispose() {
      if (disposed) return;
      gpu.dispose();
      directCurrent = directPrevious = scaledPair = cache = null;
      disposed = true;
    }

    return { render, resize, dispose };
  };
}

module.exports = { createFactory };
