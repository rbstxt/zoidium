"use strict";

// Camera+: shutter offsets, shake settings that are not numbers, 3D-track
// hints without a project, and motion-blur cleanup after a failed render.

const assert = require("node:assert/strict");
const test = require("node:test");

const harness = require("./camera-plus-harness.js");

const { PZ, THREE } = harness.createContext();
const parts = { camera: { OBJECT_TYPE: "zoidium:camera-plus/camera" } };
for (const file of ["scene-motion-blur.js", "vibrate.js", "track-hint.js", "camera-search.js"]) {
  new Function("PZ", "THREE", "parts", harness.readPluginSource(file))(PZ, THREE, parts);
}

test("shutter offsets are centered, ordered and inside the shutter", () => {
  for (const samples of [-4, 0, 1, 2.4, 7, 8, 500, NaN, null, "3", Infinity]) {
    for (const shutter of [0, 0.5, 2, 9, -1, NaN, "1", undefined]) {
      const offsets = parts.motion.sampleOffsets(samples, shutter), width = Math.min(2, Math.max(0, Number(shutter) || 0));
      assert.ok(offsets.length >= 1 && offsets.length <= parts.motion.MAX_SAMPLES);
      assert.ok(Math.abs(offsets.reduce((sum, value) => sum + value, 0)) < 1e-12, `${samples} ${shutter}`);
      assert.ok(offsets.every(value => Number.isFinite(value) && Math.abs(value) <= width / 2));
      for (let i = 1; i < offsets.length; i++) assert.ok(offsets[i] >= offsets[i - 1]);
    }
  }
});

function shaken(settings, time, position = [10, 0, -80], rotation = [0.5, 0, 0]) {
  const values = { enabled: 1, enablePosition: 1, enableRotation: 1, regularPulse: 0, relative: 0, seed: 4,
    positionAmplitude: [5, 5, 5], positionFrequency: 2, rotationAmplitude: [9, 9, 9], rotationFrequency: 2, ...settings };
  const vibrate = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { get: () => value }]));
  const axes = ([x, y, z]) => ({ x, y, z });
  const camera = { position: axes(position), rotation: axes(rotation) };
  parts.vibrate.applyVibrate(vibrate, time, camera, position, rotation);
  return [...Object.values(camera.position), ...Object.values(camera.rotation)];
}

test("shake settings that are not finite keep the base pose", () => {
  const base = [10, 0, -80, 0.5, 0, 0];
  assert.notDeepEqual(shaken({}, 3.3), base);
  const still = { positionAmplitude: [0, 0, 0], rotationAmplitude: [0, 0, 0] };
  for (const settings of [{ seed: NaN }, { positionFrequency: NaN, rotationFrequency: Infinity },
    { positionAmplitude: [NaN, null, undefined], rotationAmplitude: [] }, still]) {
    assert.ok(shaken(settings, 3.3).every(Number.isFinite), JSON.stringify(settings));
  }
  assert.deepEqual(shaken(still, 3.3), base);
  assert.deepEqual(shaken({}, NaN), base);
  assert.deepEqual(shaken({ positionFrequency: Infinity, rotationFrequency: -Infinity }, 3.3), base);
});

test("shake never moves an axis farther than its amplitude", () => {
  for (const regularPulse of [0, 1]) for (let time = -20; time < 20; time += 0.37) {
    const pose = shaken({ regularPulse }, time, [0, 0, 0], [0, 0, 0]);
    assert.ok(pose.slice(0, 3).every(value => Math.abs(value) <= 5 + 1e-9));
    assert.ok(pose.slice(3).every(value => Math.abs(value) <= 9 * Math.PI / 180 + 1e-9));
  }
});

test("3D-track hints stay silent for missing and damaged projects", () => {
  const { hint } = parts;
  for (const project of [null, undefined, {}, { sequence: null }, { sequence: {} }, { sequence: { videoTracks: {} } },
    { sequence: { videoTracks: [] } }]) {
    assert.equal(hint.needsHint(project), false);
    assert.equal(hint.firstTrackWithout3D(project), null);
    assert.equal(hint.maybeNotify({ getProject: () => project, notify: () => assert.fail("no hint") }), false);
  }
  for (const host of [null, {}, { getProject: 1 }]) assert.equal(hint.maybeNotify(host), false);
  const tracks = [null, { track3d: false }], project = { sequence: { videoTracks: tracks } };
  assert.deepEqual(hint.firstTrackWithout3D(project), { track: tracks[1], number: 2 });
  const notified = { has() { throw new Error("set"); }, add() { throw new Error("set"); } };
  assert.equal(hint.maybeNotify({ getProject: () => project, notified }), true);
});

test("camera lookup ends on expression data that contains itself", () => {
  const search = parts.cameraSearch(PZ, parts.camera.OBJECT_TYPE);
  const loop = { value: 1 };
  loop.objects = [loop, null];
  const object = (type, extra) => ({ type, properties: loop, ...extra });
  for (const objects of [undefined, null, []]) assert.equal(search.plan({ objects }), null);
  assert.equal(search.plan({ objects: [object(0)] }), null);
  const camera = object(6), plan = search.plan({ objects: [object(0), camera] });
  assert.equal(plan.full, false);
  assert.deepEqual([...plan.required], [camera]);
  loop.objects.push({ expression: "time" });
  assert.equal(search.plan({ objects: [object(0), camera] }).full, true);
});

function blurHost() {
  const live = new Set();
  const disposable = () => { const item = { disposals: 0, dispose() { item.disposals++; live.delete(item); } };
    live.add(item); return item; };
  const pass = () => ({ material: disposable(), quad: { geometry: disposable() }, renders: 0,
    uniforms: { opacity: { value: 1 }, uvScale: { value: { set() {} } } }, render() { this.renders++; } });
  const previous = globalThis.ZoidiumPluginApis;
  globalThis.ZoidiumPluginApis = { ...previous, gl: { ...previous?.gl, createCopyPass: pass,
    createRenderTarget: (_three, width, height) => Object.assign(disposable(), { width, height, viewport: { copy() {} } }) } };
  const Blur = parts.motion.createSceneMotionBlurClass(THREE), blur = new Blur();
  const clear = { color: "red", alpha: 0.4 };
  const renderer = { getClearColor: () => ({ clone: () => clear.color }), getClearAlpha: () => clear.alpha,
    setClearColor(color, alpha) { Object.assign(clear, { color, alpha }); }, clearTarget() {} };
  return { blur, clear, live, renderer, restore() { globalThis.ZoidiumPluginApis = previous; } };
}

test("a failed motion-blur sample restores the authored time and clear color", () => {
  const { blur, clear, renderer, restore } = blurHost();
  try {
    const times = [], target = { width: 8, height: 4, viewport: {} };
    assert.throws(() => blur.render(renderer, target, 10, { samples: 4, shutter: 1 }, time => times.push(time),
      () => { throw new Error("draw"); }, true), /draw/);
    assert.equal(times.at(-1), 10);
    assert.deepEqual(clear, { color: "red", alpha: 0.4 });
    assert.throws(() => blur.render(renderer, target, 10, { samples: 1, shutter: 0 },
      () => { throw new Error("evaluate"); }, () => {}, true), /evaluate/);
    assert.deepEqual(clear, { color: "red", alpha: 0.4 });
  } finally { restore(); }
});

test("motion blur keeps one pair of targets per size and releases all of them", () => {
  const { blur, live, renderer, restore } = blurHost();
  try {
    const passes = live.size;
    for (const [width, height] of [[8, 4], [8, 4], [16, 9], [8, 4]]) {
      blur.render(renderer, { width, height, viewport: {} }, 0, { samples: 2, shutter: 1 }, () => {}, () => {}, true);
      assert.equal(live.size, passes + 2);
    }
    blur.unload();
    assert.equal(live.size, 0);
    assert.doesNotThrow(() => blur.unload());
  } finally { restore(); }
});
