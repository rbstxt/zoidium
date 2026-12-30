"use strict";
const test = require("node:test");
require("../zoidium/plugin-apis.js");
const { installFrameSamplerContext } = global.ZoidiumPluginApis;
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const math = require("../plugins/native-fx/smart-motion-blur/math.js");
const flow = require("../plugins/native-fx/smart-motion-blur/flow.js");

test("Smart Motion Blur has stable serialized properties and native identity", () => {
  assert.equal(math.ID, "smartmotionblur");
  const props = math.properties({ NUMBER: 42, OPTION: 43 });
  assert.deepEqual(Object.keys(props), [
    "enabled",
    "amount",
    "sensitivity",
    "smoothness",
    "maxDisplacement",
    "analysis",
    "quality",
    "view",
    "reconstruction",
  ]);
  assert.deepEqual(
    Object.values(props).map((property) => property.value),
    [1, 0.5, 70, 50, 256, 0, 0, 0, 0],
  );
  assert.ok(Object.values(props).every((property) => property.dynamic));
  assert.equal(props.analysis.items, "Both;Previous;Next");
  assert.equal(props.quality.items, "Balanced;High");
  assert.equal(props.view.items, "Result;Motion Vectors;Confidence");
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, "../plugins/native-fx/manifest.json")),
  );
  assert.equal(
    manifest.nativeEffects.find((e) => e.id === math.ID).name,
    math.DISPLAY_NAME,
  );
});

test("shutter taps use project frames, centered midpoint quadrature and a single shutter span", () => {
  assert.deepEqual(math.offsets(0), [-1, 1]);
  assert.deepEqual(math.offsets(1), [-1]);
  assert.deepEqual(math.offsets(2), [1]);
  for (const amount of [0, 0.25, 0.5, 1]) {
    const times = math.shutterTimes(amount, 32);
    assert.ok(times.every((t) => Math.abs(t) <= amount / 2));
    assert.equal(times[0], -times.at(-1));
    assert.ok(Math.abs(times.reduce((a, b) => a + b, 0)) < 1e-12);
    assert.ok(Math.abs(times.at(-1) - times[0] + amount / 32 - amount) < 1e-12);
  }
});

test("capture counts stay powers of two at least 8 across all shutter lengths", () => {
  assert.equal(math.captureCount(0, 0.5), 32);
  assert.equal(math.captureCount(1, 0.5), 64);
  assert.equal(math.captureCount(0, 1), 32);
  assert.equal(math.captureCount(1, 1), 64);
  assert.equal(math.captureCount(0, 0.25), 16);
  assert.equal(math.captureCount(1, 0.25), 32);
  assert.equal(math.captureCount(0, 0.125), 8);
  assert.equal(math.captureCount(1, 0.125), 16);
  for (const quality of [0, 1]) {
    for (let step = 0; step <= 100; step++) {
      const count = math.captureCount(quality, step / 100);
      assert.ok(count >= 8 && count <= 64, `count=${count} out of range`);
      assert.equal(count & (count - 1), 0, `count=${count} is not a power of two`);
    }
  }
});

test("flow.neighbors ignores duplicate clip-edge taps and picks nearest sides", () => {
  assert.deepEqual(flow.neighbors([{ frame: 0 }, { frame: 1 }], 0), {
    previous: null,
    next: { frame: 1 },
  });
  assert.deepEqual(flow.neighbors([{ frame: 9 }, { frame: 10 - 1e-9 }], 10), {
    previous: { frame: 9 },
    next: null,
  });
  assert.deepEqual(flow.neighbors([{ frame: 7 }, { frame: 7 }], 7), {
    previous: null,
    next: null,
  });
  assert.deepEqual(flow.neighbors([{ frame: 49 }, { frame: 50 }, { frame: 52 }, { frame: 53 }], 51), {
    previous: { frame: 50 },
    next: { frame: 52 },
  });
  assert.deepEqual(flow.neighbors([{ frame: 0.5 - 1e-8 }, { frame: 0 }], 0.5), {
    previous: { frame: 0 },
    next: null,
  });
});

test("native entry uses the bundle loader, project tap times, and exact active UV scale", () => {
  let spec, rendered;
  const getAsset = () => "bundled";
  const effect = {
    _zoidiumGetAsset: getAsset,
    _zoidiumFrameSamplerFrame: 7,
    parentProject: { sequence: { properties: { resolution: { get: () => [1920, 1080] } } } },
    parentLayer: { tryGetParentOfType: () => ({ start: 40 }) },
    properties: { load() {} },
  };
  const stub = {
    create() {
      return {
        render(...args) { rendered = args; },
        reduceBatch() {},
        dispose() {},
      };
    },
  };
  const api = {
    gl: {},
    modules: {
      createRequire(resolver, options) {
        assert.equal(typeof resolver, "function");
        assert.equal(options.root, "./plugins/native-fx/smart-motion-blur/");
        return (name) => (name === "./math.js" ? math : stub);
      },
    },
    installFrameSamplerContext,
    defineFrameSampler(value) {
      spec = value;
      Object.assign(this, value.lifecycle);
    },
  };
  const PZ = {
    clip: class {},
    layer: { scene: class {} },
    property: { type: { NUMBER: 1, OPTION: 2 } },
    zoidium: {
      temporal: { resolveFrameSamples: () => [{ frame: 46 }, { frame: 48 }] },
    },
  };
  const THREE = {
    Vector2: class {
      constructor(horizontal, vertical) {
        this.x = horizontal;
        this.y = vertical;
      }
    },
  };
  const source = fs.readFileSync(
    path.join(__dirname, "../plugins/native-fx/effects/smartmotionblur.js"),
    "utf8",
  );
  new Function("PZ", "THREE", "ZoidiumPluginApis", source).call(
    effect,
    PZ,
    THREE,
    api,
  );
  effect.load({});
  effect.pass.uniforms.uvScale.value = { x: 0.5, y: 0.25 };
  effect.pass.render({}, {}, { width: 1024, height: 1024 });
  assert.equal(rendered[4], 47);
  assert.deepEqual(rendered[5].scale, [0.5, 0.25]);
  assert.equal(rendered[5].detail, 240);
  assert.deepEqual(spec.getRequest(effect, 7).frames, [-1, 1]);
  effect.properties.enabled = { get: () => 0 };
  assert.equal(spec.getRequest(effect, 7).enabled, false);
  effect.update(7);
  assert.equal(effect.pass.enabled, false);
  effect.properties.enabled = { get: () => 1 };
  effect.update(7);
  assert.equal(effect.pass.enabled, true);
  assert.equal(/\bfetch\s*\(/.test(source), false);
});

test("flow pyramid never reads its destination and bypasses allocation with no neighbors", () => {
  const draws = [], targets = [], disposed = [];
  const gl = {
    pass: (name, vertex) => ({ name, vertex }),
    points: (name, vertex, candidate) => ({ name, vertex, tries: candidate.length / 4 }),
    target(width, height, options = {}) {
      const target = { width, height, ...options, texture: { width, height } };
      targets.push(target);
      return target;
    },
    clearTargets() { disposed.push(...targets.splice(0)); },
    dispose() { disposed.push("all"); },
    gpuOwner: { isZoidiumGpuOwner: true, dispose() {} },
    draw(_renderer, pass, output, uniforms) {
      for (const value of Object.values(uniforms)) {
        assert.notEqual(value, output.texture, "a pass cannot sample its own destination");
      }
      draws.push({ pass: pass.name, output, uniforms });
    },
  };
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve("../plugins/native-fx/smart-motion-blur/flow.js"), "utf8"), {
    module: mod, require: () => ({ create: () => gl }),
  });
  const engine = mod.exports.create({ HalfFloatType: "half" }, {}, () => "");
  const input = { width: 1920, height: 1080, texture: { id: "input" } };
  const output = { width: 1920, height: 1080, texture: { id: "output" } };

  // With only duplicate current-frame taps, result view copies directly without allocating.
  engine.render({}, output, input, [{ frame: 5, texture: {} }], 5, {
    scale: [1, 1], amount: 0.5, detail: 240, smoothing: 1.25, limit: 0.2, view: 0,
  });
  assert.equal(targets.length, 0);
  assert.deepEqual(draws.map(d => d.pass), ["copy"]);
  assert.equal(draws[0].uniforms.uImage, input.texture);

  draws.length = 0;
  engine.render({}, output, input, [{ frame: 5, texture: {} }], 5, {
    scale: [1, 1], amount: 0.5, detail: 240, smoothing: 1.25, limit: 0.2, view: 1,
  });
  assert.equal(targets.length, 0);
  assert.deepEqual(draws.map(d => d.pass), ["copy"]);
  assert.equal(draws[0].uniforms.uImage, input.texture);

  draws.length = 0;
  const prev = { frame: 4, texture: { id: "prev" } };
  const next = { frame: 6, texture: { id: "next" } };
  engine.render({}, output, input, [prev, next], 5, {
    scale: [1, 1], amount: 0.5, detail: 240, smoothing: 1.25, limit: 0.2, view: 0,
  });
  assert.ok(targets.length > 0);
  const named = name => draws.filter(d => d.pass === name);
  assert.equal(named("camera").length, 8, "four rounds for each neighbor");
  assert.ok(named("camera").every(d => d.output.width === 1 && d.output.depthBuffer), "every try lands on one pixel with a depth test");
  // The two neighbors end in one field of motion per frame.
  const [before, after] = named("sharpen");
  assert.deepEqual([before.uniforms.uRate, before.uniforms.uBoth], [1, 0]);
  assert.deepEqual([after.uniforms.uRate, after.uniforms.uBoth, after.uniforms.uBase], [-1, 1, before.output.texture]);
  assert.equal(draws.at(-1).pass, "blur");
  assert.equal(draws.at(-1).output, output);
  assert.equal(draws.at(-1).uniforms.uReach, 0.25);
  assert.equal(draws.at(-1).uniforms.uField, after.output.texture);
  assert.equal(engine.gpuOwner.isZoidiumGpuOwner, true);

  // The smallest previews still have a level to follow the motion on.
  for (const [width, height, detail] of [[240, 135, 240], [64, 36, 240], [1920, 1080, 480], [1920, 1080, 60]]) {
    draws.length = 0;
    engine.render({}, { ...output }, { ...input, width, height }, [prev], 5, { scale: [1, 1], amount: 0.5, detail, smoothing: 1.25, limit: 0.2, view: 0 });
    assert.ok(named("track").length >= 2);
    assert.ok(draws.every(d => Object.values(d.uniforms).every(value => value !== undefined && !Number.isNaN(value))));
  }
});
