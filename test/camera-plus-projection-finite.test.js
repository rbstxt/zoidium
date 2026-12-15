"use strict";

// Camera+ projection with film settings that read back as NaN or Infinity
// (a broken expression) or a zoom of zero or less: the rendered camera must
// stay finite and use the same fallbacks as the field of view readout.

const assert = require("node:assert/strict");
const test = require("node:test");

const harness = require("./camera-plus-harness.js");

function makeCamera() {
  const ctx = harness.createContext();
  const runtime = harness.loadRuntime();
  runtime.activate(ctx.context);
  const camera = ctx.registry.instantiate("zoidium:camera-plus/camera");
  camera.getSequenceResolution = () => [1920, 1080];
  return { runtime, camera };
}

function breakProperty(camera, key, value) {
  camera.properties[key].get = () => value;
}

test("a NaN focal length renders the field of view the panel shows", () => {
  const { runtime, camera } = makeCamera();
  try {
    breakProperty(camera, "focalLength", NaN);
    camera.updateProjection(0);
    assert.ok(Number.isFinite(camera.threeObj.fov));
    assert.ok(Math.abs(camera.threeObj.fov - camera.getFieldOfView(0)[1]) < 1e-9);
  } finally {
    runtime.deactivate();
  }
});

test("a broken or non-positive zoom never reaches the perspective camera", () => {
  for (const zoom of [NaN, Infinity, 0, -2]) {
    const { runtime, camera } = makeCamera();
    try {
      breakProperty(camera, "zoom", zoom);
      camera.updateProjection(0);
      assert.ok(Number.isFinite(camera.threeObj.zoom) && camera.threeObj.zoom > 0, "zoom " + zoom + " -> " + camera.threeObj.zoom);
    } finally {
      runtime.deactivate();
    }
  }
});

test("broken film offsets and sensor keep the projection finite", () => {
  const { runtime, camera } = makeCamera();
  try {
    breakProperty(camera, "filmOffsetX", NaN);
    breakProperty(camera, "filmOffsetY", Infinity);
    breakProperty(camera, "filmGate", NaN);
    camera.updateProjection(0);
    const three = camera.threeObj;
    for (const value of [three.filmGauge, three.filmOffset, three.fov, three.projectionMatrix.elements[9]]) {
      assert.ok(Number.isFinite(value), String(value));
    }
    assert.equal(three.filmGauge, 36, "the sensor falls back to 36 mm like the readout");
  } finally {
    runtime.deactivate();
  }
});

test("a numeric sensor string from an older project keeps its gate", () => {
  const { runtime, camera } = makeCamera();
  try {
    breakProperty(camera, "filmGate", "21.95");
    camera.updateProjection(0);
    assert.equal(camera.threeObj.filmGauge, 21.95);
  } finally {
    runtime.deactivate();
  }
});

test("an orthographic Camera+ with a broken zoom or offset keeps finite bounds", () => {
  const { runtime, camera } = makeCamera();
  try {
    camera.properties.projection.set("orthographic");
    breakProperty(camera, "zoom", NaN);
    breakProperty(camera, "filmOffsetX", NaN);
    breakProperty(camera, "filmOffsetY", -Infinity);
    camera.updateProjection(0);
    const three = camera.threeObj;
    assert.equal(three.isOrthographicCamera, true);
    for (const key of ["left", "right", "top", "bottom"]) assert.ok(Number.isFinite(three[key]), key + " " + three[key]);
    assert.equal(three.right - three.left, 0.1 * 1920, "zoom falls back to 1");
  } finally {
    runtime.deactivate();
  }
});
