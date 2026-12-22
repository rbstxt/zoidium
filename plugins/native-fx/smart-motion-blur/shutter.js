"use strict";
const utilities = require("./gl.js");

// Averages true subframes. The sampler passes at most eight at a time: first
// the subframes, then the means of the groups.
function create(THREE, api, getAsset) {
  const gl = utilities.create(THREE, api, getAsset);
  const mean = gl.pass("shutter"), copy = gl.pass("copy");
  function reduceBatch(renderer, output, samples) {
    const { width, height, viewport } = samples[0].target, values = { uScale: [viewport.z / width, viewport.w / height] };
    // Groups come in 1, 2, 4 or 8, so repeating them keeps equal weights.
    for (let tap = 0; tap < 8; tap++) values["uTap" + tap] = samples[tap % samples.length].texture;
    gl.draw(renderer, mean, output, values);
  }
  function render(renderer, output, input, samples, scale) {
    gl.draw(renderer, copy, output, {
      uImage: (samples[0] || input).texture, uScale: samples.length ? [1, 1] : scale,
    });
  }
  return { render, reduceBatch, gpuOwner: gl.gpuOwner, dispose: gl.dispose };
}
module.exports = { create };
