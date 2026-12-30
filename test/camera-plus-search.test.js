'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const harness = require('./camera-plus-harness');
const { nativeHost, core } = require('./expressions-plus-harness');
const { createPropertyStore } = require('../plugins/constraints/constraint-properties');
const { createEvaluator } = require('../plugins/constraints/track-to-evaluate');
const { createFollowEvaluator } = require('../plugins/constraints/follow-evaluate');

function host() {
  const ctx = harness.createContext();
  const { PZ, THREE } = ctx;
  PZ.layer.composite = class extends PZ.layer { constructor() { super(); this.objects = []; } };
  PZ.object3d.group = class extends PZ.object3d {
    constructor() { super(); this.type = 5; this.objects = []; this.threeObj = new THREE.Object3D(); this.calls = []; }
    update(t) { this.calls.push(t); this.threeObj.position.x = t; for (const child of this.objects) child.update(t); }
  };
  const parts = { camera: { OBJECT_TYPE: 'zoidium:camera-plus/camera' }, sharedDepth: () => ({ begin() {}, finish() {}, end() {} }) };
  for (const file of ['camera-search.js', 'shared-camera.js']) {
    new Function('parts', harness.readPluginSource(file))(parts);
  }
  const cameraLike = o => o.type === 6 || o.type === parts.camera.OBJECT_TYPE || o instanceof PZ.object3d.camera;
  function walk(objects, t, plus) {
    for (const o of objects || []) {
      if (o.properties?.enabled && o.properties.enabled.get(t) !== 1) continue;
      if (plus ? o.type === parts.camera.OBJECT_TYPE && o.isActive() : cameraLike(o)) return o;
      const child = walk(o.objects, t, plus); if (child) return child;
    }
  }
  const shared = parts.shared({ PZ, THREE, apis: ctx.apis, teardown: [], migrateCameraData: x => x,
    patchMethod(holder, key, value) { holder[key] = value; }, syncScene() {}, getProject: () => null,
    findActiveCamera: (s, t) => walk(s.objects, t, true), nativeCameraObjectOf: s => walk(s.objects, 0, false) });
  function object(type = 0) { const o = new PZ.object3d(); o.type = type; o.calls = []; o.update = t => o.calls.push(t); return o; }
  function camera(type = 6) { const o = object(type); o.threeObj = new THREE.PerspectiveCamera(); o.isActive = () => true; return o; }
  function scene(objects, name = 'Scene', dedicated = false) {
    const s = dedicated ? new shared.CameraLayer() : new PZ.layer.scene();
    s.objects.push(...objects); s.properties.name.set(name); return s;
  }
  function track(layer, name = '', start = 0) { const clip = { start, object: layer, properties: { name: { get: () => name } } }; return { getCurrentClip: () => clip }; }
  return { ...ctx, parts, shared, object, camera, scene, track };
}

test('camera-free scenes never update objects during shared-camera lookup', () => {
  const h = host(); const geometry = Array.from({ length: 100 }, () => h.object());
  const camera = h.camera(); const sequence = { videoTracks: [h.track(h.scene(geometry)), h.track(h.scene([camera]))] };
  for (let i = 0; i < 14; i++) assert.equal(h.shared.masterAt(sequence, 185).camera, camera);
  assert.equal(geometry.reduce((n, o) => n + o.calls.length, 0), 0);
  assert.equal(camera.calls.length, 14);
});

test('camera layer lookup accepts string-valued enabled keys', () => {
  const h = host(); const camera = h.camera();
  camera.properties.add('enabled', { value: 1 });
  const layer = h.scene([camera], 'Camera', true);
  camera.properties.enabled.set('1');
  assert.equal(layer.getCamera(0), camera);
  camera.properties.enabled.set('0');
  assert.equal(layer.getCamera(0), null);
});

test('master scoring preserves Camera layers, names, depth, track order, and transform-card exclusion', () => {
  const h = host(); const first = h.scene([h.camera()]); const named = h.scene([h.camera()]);
  const nested = new h.PZ.layer.composite(); nested.objects.push(h.scene([h.camera()], 'camera'));
  const dedicated = h.scene([h.camera()], 'Camera', true);
  const card = new h.PZ.layer.composite(); card.effects.push({ type: 'transform' }); card.objects.push(h.scene([h.camera()], 'Camera', true));
  const sequence = { videoTracks: [h.track(first), h.track(nested), h.track(named, 'Camera shot'), h.track(card), h.track(dedicated)] };
  assert.equal(h.shared.masterAt(sequence, 0).layer, dedicated);
  sequence.videoTracks[4].enabled = false;
  assert.equal(h.shared.masterAt(sequence, 0).layer, named);
  sequence.videoTracks[2].enabled = false;
  assert.equal(h.shared.masterAt(sequence, 0).layer, nested.objects[0]);
  nested.objects[0].properties.name.set('Scene');
  assert.equal(h.shared.masterAt(sequence, 0).layer, first);
  assert.equal(card.objects[0].objects[0].calls.length, 0);
});

test('Camera layer enabled keyframes and local clip time are evaluated on every lookup, including same-frame edits', () => {
  const h = host(); const camera = h.camera(h.parts.camera.OBJECT_TYPE); const fallback = h.camera();
  camera.properties.add('enabled', { value: 1 }); camera.properties.enabled.get = t => t < 10 ? 0 : 1;
  const layer = h.scene([camera, fallback], 'Camera', true); const sequence = { videoTracks: [h.track(layer, '', 20)] };
  assert.equal(h.shared.masterAt(sequence, 29).camera, fallback);
  assert.equal(h.shared.masterAt(sequence, 30).camera, camera);
  camera.isActive = () => false;
  assert.equal(h.shared.masterAt(sequence, 30).camera, fallback);
  assert.deepEqual(camera.calls, [9, 10, 10]);
});

test('Camera layers skip cameras inside repeaters', () => {
  const h = host(); const group = new h.PZ.object3d.group();
  group.__zoidiumRepeater = true;
  group.objects.push(h.camera(h.parts.camera.OBJECT_TYPE));
  const camera = h.camera();
  const sequence = { videoTracks: [h.track(h.scene([group, camera], 'Camera', true))] };
  assert.equal(h.shared.masterAt(sequence, 0).camera, camera);
});

test('parented cameras update their ancestor transforms without updating unrelated siblings', () => {
  const h = host(); const camera = h.camera(); const sibling = h.object(); const group = new h.PZ.object3d.group();
  group.objects.push(sibling, camera); group.threeObj.add(camera.threeObj);
  const sequence = { videoTracks: [h.track(h.scene([group]))] };
  assert.equal(h.shared.masterAt(sequence, 7).camera, camera);
  assert.equal(group.threeObj.position.x, 7); assert.deepEqual(group.calls, [7]);
  assert.deepEqual(camera.calls, [7]); assert.equal(sibling.calls.length, 0);
  assert.deepEqual(group.objects, [sibling, camera], 'authored object list is unchanged');
});

for (const dependency of ['expression', 'track-to', 'unknown']) test(`${dependency} dependencies retain full updates in that camera scene only`, () => {
  const h = host(); const camera = h.camera(); const target = h.object(); const unrelated = h.object();
  if (dependency === 'expression') camera.properties.add('linked', { value: 0 }).expression = 'target.position';
  if (dependency === 'track-to') camera.properties.add('zoidiumTrackTo', { value: 'target-id' });
  if (dependency === 'unknown') target.type = 'zoidium:other/object';
  const sequence = { videoTracks: [h.track(h.scene([target, camera])), h.track(h.scene([unrelated]))] };
  assert.equal(h.shared.masterAt(sequence, 9).camera, camera);
  assert.deepEqual(target.calls, [9]); assert.equal(unrelated.calls.length, 0);
});

test('one sequence sample updates a layer once; shutter samples restore its authored frame', () => {
  const h = host(); const layer = new h.PZ.layer(); const times = [];
  layer.parent = { start: 10 }; layer.update = t => times.push(t);
  layer.properties.add('motionBlurAmount', { value: 1 });
  const properties = new h.PZ.propertyList({
    motionBlur: { value: 0 }, motionBlurSamples: { value: 3 }, motionBlurShutter: { value: 2 }, resolution: { value: [1920, 1080] },
  });
  const compositor = Object.create(h.PZ.compositor.prototype);
  compositor._sequence = { properties, videoTracks: [{ layer, track3d: true }] };
  compositor.readBuffer = { width: 240 }; compositor.accumBuffers = [{}, {}]; compositor.screenBuffers = [{}];
  compositor.renderer = { clearTarget() {}, setClearColor() {} }; compositor.clear = () => {};
  compositor.mixPass = { render() {} }; compositor.swapAccumBuffers = () => {};
  compositor.copyPass = { uniforms: { tDiffuse: {}, opacity: {} }, render() {} };
  let active = false, calls = 0;
  h.PZ.zoidium.temporal = { withSequenceContext(owner, frame, draw) {
    assert.equal(owner, compositor); assert.equal(frame, 20); calls++; active = true;
    try { return draw(); } finally { active = false; }
  } };
  compositor.renderLayer = () => assert.equal(active, true);
  compositor.renderSequence(20);
  assert.equal(calls, 1);
  assert.equal(active, false);
  assert.deepEqual(times, [10]);
  times.length = 0; properties.motionBlur.set("0");
  compositor.renderSequence(20);
  assert.deepEqual(times, [10]);
  times.length = 0; properties.motionBlur.set(1);
  compositor.renderSequence(20);
  assert.deepEqual(times, [9, 9 + 2 / 3, 9 + 4 / 3, 10]);
});

test('one sequence render reuses the master lookup at an unchanged shutter time', () => {
  const h = host();
  const camera = h.camera();
  const master = h.scene([camera], 'Camera', true);
  function bind(layer, track3d = false) {
    const track = new h.PZ.track.video();
    const clip = { start: 0, object: layer, parent: track, properties: { name: { get: () => '' } } };
    layer.parent = clip;
    track.layer = layer;
    track.track3d = track3d;
    track.getCurrentClip = () => clip;
    return track;
  }
  const tracks = [bind(master)];
  for (let index = 0; index < 12; index += 1) tracks.push(bind(h.scene([]), true));
  const properties = new h.PZ.propertyList({
    motionBlur: { value: 0 }, motionBlurSamples: { value: 3 }, motionBlurShutter: { value: 2 }, resolution: { value: [1920, 1080] },
    motionBlurSensitivity: { value: 100 }, motionBlurTrackFrame: { value: 0 },
  });
  const compositor = Object.create(h.PZ.compositor.prototype);
  compositor._sequence = { properties, videoTracks: tracks };
  compositor.readBuffer = { width: 240 };
  compositor.accumBuffers = [{}, {}];
  compositor.screenBuffers = [{}];
  compositor.renderer = { clearTarget() {}, setClearColor() {} };
  compositor.clear = () => {};
  compositor.mixPass = { render() {} };
  compositor.swapAccumBuffers = () => {};
  compositor.copyPass = { uniforms: { tDiffuse: {}, opacity: {} }, render() {} };
  compositor.renderSequence(20);
  assert.equal(camera.calls.length, 1);
  assert.equal(compositor.__cameraPlusMasterCache, undefined);
});

test('mixed shutter times re-evaluate the master camera instead of reusing a stale pose', () => {
  const ctx = harness.createContext();
  const { PZ, THREE } = ctx;
  PZ.layer.composite = class extends PZ.layer { constructor() { super(); this.objects = []; } };
  const parts = { camera: { OBJECT_TYPE: 'zoidium:camera-plus/camera' }, sharedDepth: () => ({ begin() {}, finish() {}, end() {} }) };
  for (const file of ['camera-search.js', 'shared-camera.js']) new Function('parts', harness.readPluginSource(file))(parts);
  const rendered = [];
  const shared = parts.shared({ PZ, THREE, apis: ctx.apis, teardown: [], migrateCameraData: x => x,
    patchMethod(holder, key, value) { holder[key] = value; },
    syncScene(layer, time, cam) { rendered.push([layer.properties.name.get(), time, cam.threeObj.position.x]); },
    getProject: () => null, findActiveCamera: () => null, nativeCameraObjectOf: () => null });
  const cam = new PZ.object3d(); cam.type = 6; cam.threeObj = new THREE.PerspectiveCamera(); cam.isActive = () => true;
  cam.update = t => { cam.threeObj.position.x = t; };
  const master = new shared.CameraLayer(); master.objects.push(cam); master.properties.name.set('Camera');
  function bind(layer, name, track3d, amount) {
    layer.properties.name.set(name);
    const baseUpdate = layer.update;
    layer.update = function (t) { PZ.layer.prototype.update.call(this, t); return baseUpdate.call(this, t); };
    const track = new PZ.track.video();
    const clip = { start: 0, object: layer, parent: track, properties: { name: { get: () => '' } } };
    layer.parent = clip;
    layer.properties.add('motionBlurAmount', { value: amount });
    track.layer = layer; track.track3d = track3d; track.getCurrentClip = () => clip;
    return track;
  }
  const properties = new PZ.propertyList({
    motionBlur: { value: 1 }, motionBlurSamples: { value: 2 }, motionBlurShutter: { value: 2 }, resolution: { value: [1920, 1080] },
    motionBlurSensitivity: { value: 100 }, motionBlurTrackFrame: { value: 0 },
  });
  const compositor = Object.create(PZ.compositor.prototype);
  compositor._sequence = { properties, videoTracks: [
    bind(master, 'Camera', false, 1),
    bind(new PZ.layer.scene(), 'A', true, 1),
    bind(new PZ.layer.scene(), 'B', true, 0),
    bind(new PZ.layer.scene(), 'C', true, 1),
  ] };
  compositor.readBuffer = { width: 240 }; compositor.accumBuffers = [{}, {}]; compositor.screenBuffers = [{}];
  compositor.renderer = { clearTarget() {}, setClearColor() {} }; compositor.clear = () => {};
  compositor.mixPass = { render() {} }; compositor.swapAccumBuffers = () => {};
  compositor.copyPass = { uniforms: { tDiffuse: {}, opacity: {} }, render() {} };
  compositor.renderSequence(20);
  // Sample 0: offset=-1 -> A@19, B@20, C@19. Sample 1: offset=0 -> A@20, B@20, C@20.
  assert.deepEqual(rendered, [
    ['A', 19, 19],
    ['B', 20, 20],
    ['C', 19, 19],
    ['A', 20, 20],
    ['B', 20, 20],
    ['C', 20, 20],
  ]);
});

test('vector-component and custom-property expressions trigger the scene fallback', () => {
  const h = host(); const camera = h.camera(); const other = h.object();
  camera.properties.add('position', { objects: [{ value: 0 }] }).objects[0].expression = 'worldPosition()';
  const sequence = { videoTracks: [h.track(h.scene([other, camera]))] };
  h.shared.masterAt(sequence, 2); assert.deepEqual(other.calls, [2]);
  camera.properties.position.objects[0].expression = null;
  camera.customProperties = [{ expression: 'arbitraryNativeCode()' }];
  h.shared.masterAt(sequence, 3); assert.deepEqual(other.calls, [2, 3]);
});


function nativeShared(PZ, THREE) {
  const parts = { camera: { OBJECT_TYPE: 'zoidium:camera-plus/camera' }, sharedDepth: () => ({ begin() {}, finish() {}, end() {} }) };
  for (const file of ['camera-search.js', 'shared-camera.js']) new Function('parts', harness.readPluginSource(file))(parts);
  const apis = {
    layers: { registerType() { return () => {}; } },
    timeline: { registerTrackField() { return () => {}; }, registerTrackButton() { return () => {}; }, refreshTrackButtons() {} },
    media: { registerPreset() { return () => {}; } },
  };
  return parts.shared({ PZ, THREE, apis, teardown: [], migrateCameraData: x => x,
    patchMethod(holder, key, value) { holder[key] = value; }, syncScene() {}, getProject: () => null,
    findActiveCamera: () => null, nativeCameraObjectOf: () => null });
}

function constraintCameraFixture() {
  const { PZ, THREE, context } = nativeHost();
  context.DOMAIN = '';
  context.fetch = async () => ({ text: async () => '' });
  const shared = nativeShared(PZ, THREE);
  const nativeCreate = PZ.layer.create;
  PZ.layer.create = function createWithCameraLayer(type) {
    if (type !== 9) return nativeCreate.apply(this, arguments);
    const layer = new shared.CameraLayer();
    layer.type = 9;
    return layer;
  };
  const project = new PZ.project();
  project.load({ assets: {}, media: [], sequence: { length: 100, properties: { resolution: [128, 72] },
    videoTracks: [{ type: 0, clips: [{ start: 0, length: 60, object: { type: 9, properties: {}, effects: [], objects: [
      { type: 5, properties: { name: 'Rig' }, objects: [{ type: 6, objectType: 1, properties: {} }] },
      { type: 5, properties: { name: 'Target rig', position: { animated: true, keyframes: [
        { frame: 0, value: [0, 0, 0], tween: 1 }, { frame: 10, value: [10, 0, 0], tween: 1 },
      ] } }, objects: [{ type: 5, properties: { name: 'Target' }, objects: [] }] },
    ] } }] }], audioTracks: [] } });
  const track = project.sequence.videoTracks[0];
  const clip = track.clips[0];
  const scene = clip.object;
  const [rig, targetRig] = scene.objects;
  const target = targetRig.objects[0];
  const camera = rig.objects[0];
  const store = createPropertyStore({ PZ });
  project.forEachItemOfType(PZ.object3d, object => store.attach(object));
  const trackEvaluator = createEvaluator({ PZ, THREE, store });
  const follow = createFollowEvaluator({ PZ, THREE, store, trackEvaluator });
  const nativeUpdate = PZ.layer.scene.prototype.update;
  PZ.layer.scene.prototype.update = function updateWithConstraints(time) {
    const result = nativeUpdate.call(this, time);
    follow.applyScene(this, time);
    return result;
  };
  return { PZ, THREE, shared, project, track, clip, scene, rig, target, camera, store, nativeUpdate };
}

function worldPosition(THREE, object) {
  return object.threeObj.getWorldPosition(new THREE.Vector3()).toArray();
}

function closeVector(actual, expected) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < actual.length; i++) assert.ok(Math.abs(actual[i] - expected[i]) < 1e-8, `${actual} != ${expected}`);
}

test('shared camera evaluation uses the scene constraint pass for Follow on a camera parent', { skip: !fs.existsSync(core) }, () => {
  const f = constraintCameraFixture();
  f.rig.properties.zoidiumFollow.set(f.store.ensureId(f.target));
  f.scene.update(5);
  const expected = worldPosition(f.THREE, f.camera);
  f.nativeUpdate.call(f.scene, 5);
  const master = f.shared.masterAt({ videoTracks: [{ enabled: true, getCurrentClip: () => f.clip }] }, 5);
  assert.equal(master.camera, f.camera);
  closeVector(worldPosition(f.THREE, f.camera), expected);
  assert.ok(Math.abs(expected[0] - 5) < 1e-8, 'the proof is a moved Follow pose');
});

test('shared camera evaluation uses the scene constraint pass for Track To on the camera', { skip: !fs.existsSync(core) }, () => {
  const f = constraintCameraFixture();
  f.camera.properties.zoidiumTrackTo.set(f.store.ensureId(f.target));
  f.scene.update(5);
  const expected = f.camera.threeObj.quaternion.toArray();
  f.nativeUpdate.call(f.scene, 5);
  const master = f.shared.masterAt({ videoTracks: [{ enabled: true, getCurrentClip: () => f.clip }] }, 5);
  assert.equal(master.camera, f.camera);
  closeVector(f.camera.threeObj.quaternion.toArray(), expected);
  assert.ok(Math.abs(expected[1]) > 0.01, 'the proof is a rotated Track To pose');
});
