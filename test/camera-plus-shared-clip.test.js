"use strict";

// A 3D-tracked layer drives the native Transform effect's camera and quad from
// the shared camera. Those values live in "layer units" (1 world unit is
// 80 / max(resolution)), while native Transform clips at near=1 and
// far=2*max(resolution). This file pins the clip planes to the shared camera
// and the orientation copy across Euler orders.

const assert = require("node:assert/strict");
const test = require("node:test");

const harness = require("./camera-plus-harness.js");

function setup(options = {}) {
  const ctx = harness.createContext();
  ctx.THREE.DoubleSide = 2;
  ctx.PZ.layer.adjustment = class extends ctx.PZ.layer {};
  ctx.PZ.layer.composite = class extends ctx.PZ.layer {};
  const runtime = harness.loadRuntime();
  runtime.activate(ctx.context);
  const scene = new ctx.PZ.layer.scene();
  const camera = scene.push(ctx.registry.instantiate("zoidium:camera-plus/camera"));
  camera.load(options.eulerOrder ? { properties: { eulerOrder: options.eulerOrder } } : {});
  camera.properties.position.set([options.cameraX || 0, options.cameraY || 0, options.cameraZ === undefined ? 80 : options.cameraZ]);
  if (options.rotation) camera.properties.rotation.set(options.rotation);
  camera.threeObj.near = options.masterNear ?? 0.1;
  camera.threeObj.far = options.masterFar ?? 5000;
  const cameraTrack = new ctx.PZ.track.video();
  cameraTrack.getCurrentClip = () => ({ start: 0, object: scene });
  const track = new ctx.PZ.track.video();
  track.track3d = true;
  const layer = new ctx.PZ.layer();
  layer.parent = track;
  track.getCurrentClip = () => ({ start: 0, object: layer });
  const material = { side: 0 };
  const pass = { camera: new ctx.THREE.PerspectiveCamera(), quad: new ctx.THREE.Object3D() };
  pass.camera.near = 1;
  pass.camera.far = 3840;
  pass.quad.material = material;
  pass.quad.scale = new ctx.THREE.Vector3(1, 1, 1);
  layer.effects.push({ type: "transform", pass, offsetZ: -1920 });
  layer.composite = { group: new ctx.THREE.Object3D() };
  layer.composite.group.scale = new ctx.THREE.Vector3(1, 1, 1);
  const values = { resolution: [1920, 1080], position: [0, 0], scale: [1, 1], rotation: 0, depth: 0 };
  for (const [key, value] of Object.entries(options.properties || {})) values[key] = value;
  for (const [key, value] of Object.entries(values)) layer.properties.add(key, { value });
  const compositor = Object.create(ctx.PZ.compositor.prototype);
  compositor._sequence = { videoTracks: [cameraTrack, track] };
  return {
    ctx, runtime, scene, camera, cameraTrack, track, layer, pass, material, compositor,
    render() { compositor.renderLayer(layer); return pass; },
  };
}

test("zoomed-out shared camera keeps the tracked quad inside its clip planes", () => {
  for (const cameraZ of [200, 500]) {
    const { runtime, render, pass } = setup({ cameraZ });
    try {
      render();
      const unit = 24;
      // The shared camera's planes scaled into layer units.
      assert.equal(pass.camera.near, 0.1 * unit, `near follows the master at z=${cameraZ}`);
      assert.equal(pass.camera.far, 5000 * unit, `far follows the master at z=${cameraZ}`);

      // The quad sits at z = depth*unit - 1920; the camera at (cameraZ-80)*unit.
      const distance = (cameraZ - 80) * unit - (pass.quad.position.z);
      assert.ok(pass.camera.far > distance, `far ${pass.camera.far} covers quad distance ${distance} at z=${cameraZ}`);
      assert.ok(pass.camera.near < distance, `near ${pass.camera.near} sits in front of the quad at z=${cameraZ}`);
    } finally { runtime.deactivate(); }
  }
});

test("the shared far plane accepts a deeply offset 3D-tracked quad", () => {
  const { runtime, render, pass } = setup({ cameraZ: 500, properties: { depth: -300 } });
  try {
    render();
    const distance = pass.camera.position.z - pass.quad.position.z;
    assert.ok(pass.camera.far > distance, `far ${pass.camera.far} covers quad distance ${distance}`);
  } finally { runtime.deactivate(); }
});

test("a non-XYZ master rotation order copies the exact world orientation", () => {
  const rotation = [0.35, -0.7, 0.22];
  const { ctx, runtime, render, camera, pass } = setup({ cameraZ: 80, eulerOrder: "YXZ", rotation });
  try {
    assert.equal(camera.threeObj.rotation.order, "YXZ", "the master keeps its non-XYZ order");
    render();
    const expected = new ctx.THREE.Quaternion().setFromEuler(
      new ctx.THREE.Euler(rotation[0], rotation[1], rotation[2], "YXZ"));
    const actual = pass.camera.quaternion;
    for (const key of ["x", "y", "z", "w"]) {
      assert.ok(Math.abs(actual[key] - expected[key]) < 1e-9, `quaternion.${key} matches the master`);
    }
    // Same world direction as the master, regardless of each camera's Euler order.
    const forward = (q) => {
      const x = 2 * (q.x * q.z + q.w * q.y);
      const y = 2 * (q.y * q.z - q.w * q.x);
      const z = 1 - 2 * (q.x * q.x + q.y * q.y);
      return [x, y, z];
    };
    assert.deepEqual(forward(actual).map(v => Math.round(v * 1e9) / 1e9),
      forward(expected).map(v => Math.round(v * 1e9) / 1e9));
    // XYZ decomposition of the same quaternion differs, so an XYZ-only copy
    // could not have produced this orientation.
    const naive = new ctx.THREE.Euler(rotation[0], rotation[1], rotation[2], "YXZ");
    const xyz = new ctx.THREE.Quaternion().setFromEuler(new ctx.THREE.Euler(naive.x, naive.y, naive.z, "XYZ"));
    assert.notDeepEqual(forward(xyz).map(v => Math.round(v * 1e6) / 1e6),
      forward(expected).map(v => Math.round(v * 1e6) / 1e6), "an XYZ-only copy would rotate differently");
  } finally { runtime.deactivate(); }
});

test("leaving 3D tracking restores the native Transform clip planes and projection matrix", () => {
  const { runtime, track, render, pass } = setup({ cameraZ: 300 });
  try {
    render();
    assert.notEqual(pass.camera.far, 3840, "the shared camera widened the planes");
    assert.deepEqual(pass.camera.projectionPlanes, { near: 0.1 * 24, far: 120000 });
    const updatesBeforeRestore = pass.camera.projectionMatrixUpdates;
    track.track3d = false;
    render();
    assert.equal(pass.camera.near, 1, "native near plane restored");
    assert.equal(pass.camera.far, 3840, "native far plane restored");
    assert.equal(pass.camera.projectionMatrixUpdates, updatesBeforeRestore + 1, "restore recomputes the projection matrix");
    assert.deepEqual(pass.camera.projectionPlanes, { near: 1, far: 3840 });
  } finally { runtime.deactivate(); }
});

test("disable also restores the native clip planes and projection matrix", () => {
  const { runtime, render, pass } = setup({ cameraZ: 300 });
  render();
  assert.notEqual(pass.camera.far, 3840);
  const updatesBeforeDeactivate = pass.camera.projectionMatrixUpdates;
  runtime.deactivate();
  assert.equal(pass.camera.near, 1);
  assert.equal(pass.camera.far, 3840);
  assert.equal(pass.camera.projectionMatrixUpdates, updatesBeforeDeactivate + 1);
  assert.deepEqual(pass.camera.projectionPlanes, { near: 1, far: 3840 });
});

test("a native resize while tracked refreshes the native clip-plane record", () => {
  const { runtime, track, layer, render, pass } = setup({ cameraZ: 300 });
  try {
    render();
    // Native Transform.resize updates pass.camera for a 7680x4320 layer while still tracked.
    layer.properties.resolution.set([7680, 4320]);
    pass.camera.near = 1;
    pass.camera.far = 15360;
    pass.camera.updateProjectionMatrix();
    render();
    assert.equal(pass.camera.far, 5000 * (7680 / 80), "tracked draw scales to the new resolution");
    track.track3d = false;
    render();
    assert.equal(pass.camera.near, 1);
    assert.equal(pass.camera.far, 15360, "untracking restores the resized native far, not the stale 3840");
    assert.deepEqual(pass.camera.projectionPlanes, { near: 1, far: 15360 });
  } finally { runtime.deactivate(); }
});

test("undoing the 3D track toggle restores and releases the removed Transform camera", () => {
  const { ctx, runtime, track, layer, render } = setup({ cameraZ: 300 });
  try {
    track.track3d = false;
    track.clips = [{ object: layer }];
    layer.effects.length = 0;
    let createdPass = null;
    ctx.PZ.effect = {
      create(type) {
        const camera = new ctx.THREE.PerspectiveCamera();
        camera.near = 1;
        camera.far = 3840;
        const quad = new ctx.THREE.Object3D();
        quad.material = { side: 0 };
        quad.scale = new ctx.THREE.Vector3(1, 1, 1);
        createdPass = { camera, quad };
        return {
          type,
          pass: createdPass,
          offsetZ: -1920,
          load() {},
          unload() {},
          toJSON() { return { type }; },
        };
      },
    };
    const commands = [];
    ctx.editor.project.ui = { dirty: false };
    ctx.editor.history.pushCommand = (fn, info) => commands.push({ fn, info });
    ctx.apis.timeline.buttonSpec.onToggle(track, ctx.editor);
    assert.equal(track.track3d, true);
    render();
    assert.equal(createdPass.camera.far, 120000);
    // Undo via the pushed swapToggle command removes the added Transform effect.
    const undo = commands.pop();
    undo.fn(undo.info);
    assert.equal(track.track3d, false);
    assert.equal(createdPass.camera.near, 1, "removed camera's native near restored");
    assert.equal(createdPass.camera.far, 3840, "removed camera's native far restored");
    assert.deepEqual(createdPass.camera.projectionPlanes, { near: 1, far: 3840 });
    // Further deactivation should not touch the already-released camera.
    const updatesAfterUndo = createdPass.camera.projectionMatrixUpdates;
    createdPass.camera.far = 9999;
    runtime.deactivate();
    assert.equal(createdPass.camera.far, 9999, "released camera was removed from trackedClipPlanes");
    assert.equal(createdPass.camera.projectionMatrixUpdates, updatesAfterUndo);
  } finally { runtime.deactivate(); }
});

test("replacing Transform pass.camera while tracked releases the previous camera", () => {
  const { ctx, runtime, render, pass } = setup({ cameraZ: 300 });
  try {
    const originalCamera = pass.camera;
    render();
    assert.equal(originalCamera.far, 120000);
    // Simulate native Transform.updateCamera switching to an orthographic camera.
    const orthoCamera = new ctx.THREE.OrthographicCamera();
    orthoCamera.near = 1;
    orthoCamera.far = 3840;
    pass.camera = orthoCamera;
    render();
    assert.equal(originalCamera.near, 1, "previous camera restored and released");
    assert.equal(originalCamera.far, 3840);
    assert.equal(orthoCamera.near, 0.1 * 24, "orthographic pass camera receives scaled near");
    assert.equal(orthoCamera.far, 120000, "orthographic pass camera receives scaled far");
    assert.deepEqual(orthoCamera.projectionPlanes, { near: 0.1 * 24, far: 120000 });
  } finally { runtime.deactivate(); }
});

test("a later native resize owns the planes after the layer stops tracking", () => {
  const { runtime, track, render, pass } = setup({ cameraZ: 300 });
  try {
    render();
    track.track3d = false;
    // Native Transform.resize writes the planes before the next shared draw.
    pass.camera.near = 1;
    pass.camera.far = 3840;
    render();
    assert.equal(pass.camera.near, 1);
    assert.equal(pass.camera.far, 3840);
  } finally { runtime.deactivate(); }
});

test("a broken master near/far falls back to safe positive native planes", () => {
  const { runtime, render, pass } = setup({ masterNear: 0, masterFar: NaN });
  try {
    render();
    assert.ok(pass.camera.near > 0, "near stays positive");
    assert.ok(pass.camera.far > pass.camera.near, "far stays behind near");
    assert.ok(pass.camera.far >= 3840, "far covers the native far plane");
  } finally { runtime.deactivate(); }
});

test("a non-3D track is left pixel-identical and keeps its native camera", () => {
  const { runtime, track, render, pass } = setup({ cameraZ: 300 });
  try {
    track.track3d = false;
    const before = pass.camera.position.z;
    render();
    assert.equal(pass.camera.position.z, before, "no borrowed camera position");
    assert.equal(pass.camera.near, 1);
    assert.equal(pass.camera.far, 3840);
  } finally { runtime.deactivate(); }
});
