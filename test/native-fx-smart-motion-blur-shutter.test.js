"use strict";
const test = require("node:test");
require("../zoidium/plugin-apis.js");
const { installFrameSamplerContext } = global.ZoidiumPluginApis;
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const math = require("../plugins/native-fx/smart-motion-blur/math.js");

test("automatic reconstruction samples scenes, while diagnostics and footage use flow", () => {
  for (const scene of [false, true]) {
    assert.equal(math.usesShutterSamples({}, scene), scene);
    assert.equal(math.usesShutterSamples({ reconstruction: 1 }, scene), false);
    assert.equal(math.usesShutterSamples({ reconstruction: 2 }, scene), true);
    assert.equal(math.usesShutterSamples({ view: 1, reconstruction: 2 }, scene), false);
    assert.equal(math.usesShutterSamples({ view: 2 }, scene), false);
  }
  assert.equal(math.captureCount(0), 32);
  assert.equal(math.captureCount(1), 64);
  assert.equal(math.captureCount(0, 0.5), 32);
  assert.equal(math.captureCount(1, 0.5), 64);
  assert.equal(math.captureCount(0, 0.25), 16);
  assert.equal(math.captureCount(1, 0.25), 32);
});

function shutterProbe() {
  const calls = [], disposed = [], module = { exports: {} };
  let allocations = 0;
  const gl = {
    pass: name => ({ name }),
    target(width, height) { allocations++; return { width, height, texture: {} }; },
    clearTargets() { disposed.push("targets"); },
    dispose() { disposed.push("all"); },
    gpuOwner: { isZoidiumGpuOwner: true, dispose() {} },
    draw(_renderer, pass, output, values) {
      for (const value of Object.values(values)) assert.notEqual(value, output.texture);
      const inputs = Object.entries(values).filter(([key]) => key !== "uScale");
      const result = {};
      for (const [, value] of inputs) {
        for (const [key, weight] of Object.entries(value.weights))
          result[key] = (result[key] || 0) + weight / inputs.length;
      }
      output.texture.weights = result;
      calls.push({ pass: pass.name, values });
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve(
    "../plugins/native-fx/smart-motion-blur/shutter.js"), "utf8"), {
    module, require: () => ({ create: () => gl }),
  });
  return { engine: module.exports.create({}, {}, () => ""), calls, disposed,
    allocations: () => allocations };
}

test("missing shutter captures copy the current input without allocating scratch targets", () => {
  const probe = shutterProbe(), output = { texture: {} };
  probe.engine.render({}, output, { texture: { weights: { current: 1 } } }, [], [0.5, 0.25]);
  assert.deepEqual(output.texture.weights, { current: 1 });
  assert.deepEqual(Array.from(probe.calls.at(-1).values.uScale), [0.5, 0.25]);
  assert.equal(probe.allocations(), 0);
});

test("native entry requests fractional scene taps and dispatches to shutter or flow", () => {
  class Scene {}
  const counts = { flow: 0, shutter: 0, flowDisposed: 0, shutterDisposed: 0 };
  let spec, rendered;
  const settings = { amount: 0.5, sensitivity: 70, smoothness: 100,
    maxDisplacement: 151, analysis: 1, quality: 0, view: 0, reconstruction: 0 };
  const effect = {
    _zoidiumGetAsset() {}, parentLayer: new Scene(),
    _zoidiumFrameSamplerFrame: 7,
    parentProject: { sequence: { properties: { resolution: { get: () => [1920, 1080] } } } },
    properties: Object.fromEntries(Object.keys(settings).map(key => [key, { get: () => settings[key] }])),
  };
  effect.properties.load = () => {};
  effect.parentLayer.tryGetParentOfType = () => ({ start: 40 });
  const factories = Object.fromEntries(["flow", "shutter"].map(mode => [mode, {
    create() {
      counts[mode]++;
      return {
        render(...args) { rendered = { mode, args }; },
        reduceBatch() {},
        dispose() { counts[mode + "Disposed"]++; },
      };
    },
  }]));
  const PZ = {
    layer: { scene: Scene }, clip: class {}, property: { type: { NUMBER: 0, OPTION: 1 } },
    zoidium: { temporal: { resolveFrameSamples: () => [{ frame: 47, texture: {} }] } },
  };
  const api = {
    gl: {}, modules: { createRequire: () => name => name === "./math.js" ? math
      : factories[name === "./shutter.js" ? "shutter" : "flow"] },
    installFrameSamplerContext,
    defineFrameSampler(value) { spec = value; Object.assign(this, value.lifecycle); },
  };
  const THREE = { Vector2: class { constructor(x, y) { this.x = x; this.y = y; } } };
  new Function("PZ", "THREE", "ZoidiumPluginApis", fs.readFileSync(require.resolve(
    "../plugins/native-fx/effects/smartmotionblur.js"), "utf8")).call(effect, PZ, THREE, api);
  effect.load({});
  assert.deepEqual(spec.getRequest(effect, 7).frames, math.shutterTimes(0.5, 32));
  assert.equal(spec.getRequest(effect, 7).preserveInputRGB, true);
  assert.equal(typeof spec.getRequest(effect, 7).reduceSamples, "function");
  effect.pass.uniforms.uvScale.value = { x: 0.5, y: 0.25 };
  effect.pass.render({}, {}, { width: 1024, height: 1024 });
  assert.equal(rendered.mode, "shutter");
  assert.deepEqual(rendered.args[4], [0.5, 0.25]);
  settings.quality = 1;
  assert.deepEqual(spec.getRequest(effect, 7).frames, math.shutterTimes(0.5, 64));
  settings.view = 1;
  assert.deepEqual(spec.getRequest(effect, 7).frames, [-1]);
  assert.equal(spec.getRequest(effect, 7).preserveInputRGB, true);
  effect.pass.render({}, {}, { width: 1024, height: 1024 });
  assert.equal(rendered.mode, "flow");
  assert.equal(rendered.args[4], 47);
  settings.sensitivity = 0;
  assert.equal(spec.getRequest(effect, 7).enabled, false);
  effect.unload();
  assert.equal(counts.flowDisposed, 1);
  assert.equal(counts.shutterDisposed, 1);
});

test("streamed eight-tap means preserve equal weights and active UV scale for 8, 16, 32, and 64 taps", () => {
  for (const count of [8, 16, 32, 64]) {
    const probe = shutterProbe(), output = { texture: {} };
    const groups = [];
    for (let i = 0; i < count; i += 8) {
      const target = { texture: {}, width: 80, height: 40, viewport: { z: 80, w: 40 } };
      probe.engine.reduceBatch({}, target, Array.from({ length: 8 }, (_, j) => ({
        texture: { weights: { [i + j]: 1 } },
        target: { width: 80, height: 40, viewport: { z: 40, w: 10 } },
      })));
      groups.push({ target, texture: target.texture });
      assert.deepEqual(Array.from(probe.calls.at(-1).values.uScale), [0.5, 0.25]);
    }
    probe.engine.reduceBatch({}, output, groups);
    for (let i = 0; i < count; i++) assert.equal(output.texture.weights[i], 1 / count);
    assert.deepEqual(Array.from(probe.calls.at(-1).values.uScale), [1, 1]);
    const input = { width: 80, height: 40, texture: { weights: { current: 1 } } };
    probe.engine.render({}, { texture: {} }, input, [{ texture: output.texture, reducedCount: count }], [0.5, 0.25]);
    assert.deepEqual(Array.from(probe.calls.at(-1).values.uScale), [1, 1]);
    assert.equal(probe.allocations(), 0);
  }
});

test("a replaced project frees the passes and targets of Smart Motion Blur", () => {
  const { create } = require("../plugins/native-fx/smart-motion-blur/gl.js");
  const freed = [];
  const THREE = { Vector2: class {}, ShaderMaterial: class {}, ShaderPass: class { constructor(material) { this.material = material; } },
    Scene: class { add() {} }, Camera: class {}, BufferAttribute: class {}, BufferGeometry: class { addAttribute() {} },
    Points: class { constructor(geometry, material) { Object.assign(this, { geometry, material }); } } };
  const gl = create(THREE, {
    createRenderTarget: () => ({ target: true }),
    disposeTarget: target => freed.push(target), disposePass: pass => freed.push(pass),
  }, () => "");
  const pass = gl.pass("copy"), points = gl.points("camera", "camera-vertex", new Float32Array(8)), target = gl.target(8, 8);
  assert.equal(gl.gpuOwner.isZoidiumGpuOwner, true);
  gl.gpuOwner.dispose();
  assert.deepEqual(freed, [target, pass, points]);
  gl.dispose();
  assert.deepEqual(freed, [target, pass, points, target, pass, points], "unload still knows its resources");
  for (const file of ["shutter", "flow"]) {
    const part = require("../plugins/native-fx/smart-motion-blur/" + file + ".js");
    assert.equal(part.create(THREE, {}, () => "").gpuOwner?.isZoidiumGpuOwner, true, file);
  }
});
