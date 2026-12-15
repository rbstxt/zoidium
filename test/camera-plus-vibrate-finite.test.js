"use strict";

// Camera+ vibrate settings that are not finite numbers (a broken expression,
// an infinite frequency or amplitude) must leave the camera on its base pose
// instead of writing NaN or Infinity into it, which hides the whole scene.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const harness = require("./camera-plus-harness.js");

function loadVibrate(PZ, THREE) {
  const parts = {};
  const source = fs.readFileSync(path.join(harness.pluginDir, "vibrate.js"), "utf8");
  new Function("PZ", "THREE", "parts", source)(PZ, THREE, parts);
  return parts.vibrate;
}

function shake(settings, overrides = {}) {
  const { PZ, THREE } = harness.createContext();
  const vibrate = loadVibrate(PZ, THREE);
  const list = vibrate.createProperties(PZ);
  for (const [key, value] of Object.entries(settings)) list[key].set(value);
  // A broken expression reads back as a non-finite value at render time.
  for (const [key, value] of Object.entries(overrides)) list[key].get = () => value;
  const camera = new THREE.Object3D();
  const position = [10, 0, 80];
  const rotation = [0.1, 0.2, 0];
  camera.position.set(...position);
  camera.rotation.set(...rotation);
  vibrate.applyVibrate(list, 3.25, camera, position, rotation);
  return {
    position: [camera.position.x, camera.position.y, camera.position.z],
    rotation: [camera.rotation.x, camera.rotation.y, camera.rotation.z],
  };
}

const BASE = {
  enabled: 1,
  enablePosition: 1,
  positionAmplitude: [5, 3, 2],
  positionFrequency: 2,
  enableRotation: 1,
  rotationAmplitude: [4, 3, 2],
  rotationFrequency: 1.5,
  seed: 42,
};

function assertFinite(pose, label) {
  for (const value of [...pose.position, ...pose.rotation]) assert.ok(Number.isFinite(value), label + ": " + JSON.stringify(pose));
}

test("an infinite or NaN frequency keeps the base pose on that channel", () => {
  for (const frequency of [Infinity, -Infinity, NaN]) {
    const pose = shake(BASE, { positionFrequency: frequency, rotationFrequency: frequency });
    assertFinite(pose, "frequency " + frequency);
    assert.deepEqual(pose.position, [10, 0, 80]);
    assert.deepEqual(pose.rotation, [0.1, 0.2, 0]);
  }
});

test("a NaN seed keeps the base pose", () => {
  const pose = shake(BASE, { seed: NaN });
  assertFinite(pose, "seed NaN");
  assert.deepEqual(pose.position, [10, 0, 80]);
});

test("an infinite amplitude only skips the axes it breaks", () => {
  const healthy = shake(BASE);
  const pose = shake(BASE, { positionAmplitude: [Infinity, 3, 2] });
  assertFinite(pose, "amplitude");
  assert.equal(pose.position[0], 10, "the broken axis stays on its base value");
  assert.equal(pose.position[1], healthy.position[1], "other axes still shake");
  assert.equal(pose.position[2], healthy.position[2]);
});

test("relative shake around an infinite base value stays finite", () => {
  const { PZ, THREE } = harness.createContext();
  const vibrate = loadVibrate(PZ, THREE);
  const list = vibrate.createProperties(PZ);
  for (const [key, value] of Object.entries(BASE)) list[key].set(value);
  list.relative.set(1);
  const camera = new THREE.Object3D();
  camera.position.set(1, 2, 3);
  vibrate.applyVibrate(list, 1.5, camera, [Infinity, 0, 0], [0, 0, 0]);
  assert.equal(camera.position.x, 1);
  assert.ok(Number.isFinite(camera.position.y) && Number.isFinite(camera.position.z));
});

test("finite settings still shake exactly as before", () => {
  const pose = shake(BASE);
  assertFinite(pose, "healthy");
  assert.notDeepEqual(pose.position, [10, 0, 80]);
  assert.deepEqual(shake(BASE), pose);
});
