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

test("leaving 3D tracking restores the native Transform clip planes", () => {
  const { runtime, track, render, pass } = setup({ cameraZ: 300 });
  try {
    render();
    assert.notEqual(pass.camera.far, 3840, "the shared camera widened the planes");
    track.track3d = false;
    render();
    assert.equal(pass.camera.near, 1, "native near plane restored");
    assert.equal(pass.camera.far, 3840, "native far plane restored");
  } finally { runtime.deactivate(); }
});

test("disable also restores the native clip planes", () => {
  const { runtime, render, pass } = setup({ cameraZ: 300 });
  render();
  assert.notEqual(pass.camera.far, 3840);
  runtime.deactivate();
  assert.equal(pass.camera.near, 1);
  assert.equal(pass.camera.far, 3840);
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
