'use strict';

// Shared-camera sequence motion blur with sample, shutter or amount values
// that read back as NaN or Infinity (a broken expression). The frame must
// still render from the authored frame instead of drawing nothing or
// updating layers at a NaN time.

const test = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./camera-plus-harness');

function loadParts() {
  const parts = { camera: { OBJECT_TYPE: 'zoidium:camera-plus/camera' }, sharedDepth: () => ({ begin() {}, finish() {}, end() {} }) };
  for (const file of ['camera-search.js', 'shared-camera.js']) new Function('parts', harness.readPluginSource(file))(parts);
  return parts;
}

function setup(values, amount = 1) {
  const ctx = harness.createContext();
  const { PZ, THREE } = ctx;
  PZ.layer.composite = class extends PZ.layer { constructor() { super(); this.objects = []; } };
  const parts = loadParts();
  parts.shared({ PZ, THREE, apis: ctx.apis, teardown: [], migrateCameraData: x => x,
    patchMethod(holder, key, value) { holder[key] = value; }, syncScene() {}, getProject: () => null,
    findActiveCamera: () => null, nativeCameraObjectOf: () => null });
  const layer = new PZ.layer(); const times = [];
  layer.parent = { start: 10 }; layer.update = t => times.push(t);
  layer.properties.add('motionBlurAmount', { value: 1 });
  layer.properties.motionBlurAmount.get = () => amount;
  const properties = new PZ.propertyList({
    motionBlur: { value: 1 }, motionBlurSamples: { value: 3 }, motionBlurShutter: { value: 2 }, resolution: { value: [1920, 1080] },
    motionBlurSensitivity: { value: 100 }, motionBlurTrackFrame: { value: 0 },
  });
  const compositor = Object.create(PZ.compositor.prototype);
  compositor._sequence = { properties, videoTracks: [{ layer, track3d: true }] };
  compositor.readBuffer = { width: 240 }; compositor.accumBuffers = [{}, {}]; compositor.screenBuffers = [{}];
  compositor.renderer = { clearTarget() {}, setClearColor() {} }; compositor.clear = () => {};
  compositor.mixPass = { render() {} }; compositor.swapAccumBuffers = () => {};
  const opacities = [];
  compositor.copyPass = { uniforms: { tDiffuse: {}, opacity: {} }, render() { opacities.push(this.uniforms.opacity.value); } };
  let drawn = 0;
  compositor.renderLayer = () => { drawn++; };
  for (const [key, value] of Object.entries(values)) properties[key].get = () => value;
  return { compositor, times, opacities, drawn: () => drawn };
}

test('a broken sample count still draws the frame once at full opacity', () => {
  for (const samples of [NaN, Infinity, -Infinity, undefined]) {
    const h = setup({ motionBlurSamples: samples });
    h.compositor.renderSequence(20);
    assert.equal(h.drawn(), 1, 'samples ' + samples);
    assert.deepEqual(h.times, [10]);
    assert.deepEqual(h.opacities, [1]);
  }
});

test('a broken shutter samples only the authored frame', () => {
  for (const shutter of [NaN, Infinity]) {
    const h = setup({ motionBlurShutter: shutter });
    h.compositor.renderSequence(20);
    assert.equal(h.drawn(), 3);
    assert.deepEqual(h.times, [10, 10, 10, 10]);
  }
  const h = setup({ motionBlurSensitivity: NaN });
  h.compositor.renderSequence(20);
  assert.deepEqual(h.times, [10, 10, 10, 10]);
});

test('a broken per-layer motion blur amount keeps that layer on the authored frame', () => {
  const h = setup({}, NaN);
  h.compositor.renderSequence(20);
  assert.ok(h.times.every(Number.isFinite), JSON.stringify(h.times));
  assert.deepEqual(h.times, [10, 10, 10, 10]);
});

test('finite settings keep the fixed shutter offsets', () => {
  const h = setup({});
  h.compositor.renderSequence(20);
  assert.deepEqual(h.times, [9, 9 + 2 / 3, 9 + 4 / 3, 10]);
});

test('the sample count helper clamps and floors', () => {
  const parts = loadParts();
  assert.equal(parts.sharedSampleCount(0, 8), 1);
  assert.equal(parts.sharedSampleCount('0', 8), 1);
  assert.equal(parts.sharedSampleCount(1, 3.9), 3);
  assert.equal(parts.sharedSampleCount(1, 0), 1);
  assert.equal(parts.sharedSampleCount(1, 500), 128);
  assert.equal(parts.sharedSampleCount(1, '6'), 6);
  assert.equal(parts.sharedSampleCount(1, NaN), 1);
  assert.equal(parts.sharedShutterOffset(1, 4, NaN, 0), 0);
  assert.equal(parts.sharedShutterOffset(1, NaN, 2, 0), 0);
});
