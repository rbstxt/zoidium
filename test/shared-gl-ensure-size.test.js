"use strict";

// ZoidiumPluginApis.gl.ensureSize with a size that is not a finite number
// (for example a NaN resolution): NaN never equals the stored size, so the
// target was resized, and its GPU storage dropped, on every frame.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function loadGl() {
  const sandbox = {};
  vm.createContext(sandbox);
  const file = path.join(__dirname, "../zoidium/shared/gl.js");
  vm.runInContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  return sandbox.ZoidiumSharedGl;
}

function fakeTarget(width, height) {
  const target = { width, height, resizes: 0 };
  target.setSize = (w, h) => {
    // Matches THREE.WebGLRenderTarget: a changed size disposes the storage.
    if (target.width !== w || target.height !== h) target.resizes += 1;
    target.width = w;
    target.height = h;
  };
  return target;
}

test("a non-finite or negative size leaves the target alone", () => {
  const Gl = loadGl();
  for (const [width, height] of [[NaN, 180], [320, NaN], [Infinity, 180], [320, -Infinity], [-1, 180], [undefined, 180]]) {
    const target = fakeTarget(320, 180);
    for (let frame = 0; frame < 3; frame += 1) {
      assert.equal(Gl.ensureSize(target, width, height), false, width + "x" + height);
    }
    assert.equal(target.resizes, 0, width + "x" + height);
    assert.equal(target.width, 320);
    assert.equal(target.height, 180);
  }
});

test("finite sizes still resize once", () => {
  const Gl = loadGl();
  const target = fakeTarget(320, 180);
  assert.equal(Gl.ensureSize(target, 640, 360), true);
  assert.equal(Gl.ensureSize(target, 640, 360), false);
  assert.equal(target.resizes, 1);
  assert.equal(Gl.ensureSize(null, 640, 360), false);
});
