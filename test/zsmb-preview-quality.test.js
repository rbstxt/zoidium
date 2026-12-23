"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const effectSource = fs.readFileSync(
  path.join(__dirname, "../plugins/smart-motion-blur-lite/effect.js"),
  "utf8",
);

class AdjustmentLayer {}

function makeTHREE(counter) {
  class Vector2 {
    constructor(x = 1, y = 1) { this.x = x; this.y = y; }
    set(x, y) { this.x = x; this.y = y; return this; }
    copy(other) { return this.set(other.x, other.y); }
  }
  class Material {
    constructor(options) { Object.assign(this, options); }
    dispose() {}
  }
  class ShaderPass {
    constructor(material) { this.material = material; this.uniforms = material.uniforms; }
    render() {}
  }
  if (!counter) return { Vector2, ShaderMaterial: Material, ShaderPass, NoBlending: 0, LinearFilter: 1, RGBAFormat: 2, HalfFloatType: 3 };
  const Geometry = counter.track(class { addAttribute() {} }, "geometry");
  class Points { constructor(geometry, material) { Object.assign(this, { geometry, material }); } }
  const TrackedMaterial = counter.track(class { constructor(options) { Object.assign(this, options); } }, "material");
  class TrackedPass extends ShaderPass { constructor(material) { super(material); this.quad = { geometry: new Geometry() }; } }
  return { Vector2, ShaderMaterial: TrackedMaterial, ShaderPass: TrackedPass, NoBlending: 0, LinearFilter: 1, RGBAFormat: 2, HalfFloatType: 3,
    Scene: class { add() {} }, Camera: class {}, BufferAttribute: class {}, BufferGeometry: Geometry, Points };
}

function propertyCollection(initial = {}) {
  const values = {
    quality: 1,
    qualityPresetVersion: 2,
    enabled: 1,
    trackFrame: 0,
    amount: 0.5,
    sensitivity: 0.7,
    name: "ZSMB (beta 1.0)",
    ...initial,
  };
  const properties = {};
  for (const key of Object.keys(values)) {
    properties[key] = {
      animated: false,
      definition: {},
      get: () => values[key],
      set: (value) => { values[key] = value; },
    };
  }
  properties.load = (data) => {
    for (const [key, value] of Object.entries(data || {})) {
      if (Object.prototype.hasOwnProperty.call(values, key)) values[key] = value;
    }
  };
  properties.values = values;
  return properties;
}

function loadDefinition({ compositor, properties = propertyCollection(), counter, adjustment = false, realFlow = false } = {}) {
  let definition = null;
  const flowCalls = [];
  const sandbox = {
    console,
    THREE: makeTHREE(counter),
    properties,
    parentLayer: adjustment
      ? Object.assign(new AdjustmentLayer(), { tryGetParentOfType: () => ({ start: 0 }) })
      : { tryGetParentOfType: () => ({ start: 0 }) },
    parentProject: { sequence: { properties: { resolution: { get: () => [1920, 1080] } } } },
    _zoidiumGetAsset: () => "",
    PZ: {
      clip: class {},
      layer: { adjustment: AdjustmentLayer },
      property: { type: { NUMBER: 0, OPTION: 10 } },
      compositor,
      zoidium: { temporal: { resolveFrameSamples: () => [] } },
    },
    ZoidiumPluginApis: {
      gl: {
        createRenderTarget: (_THREE, width, height) => ({ width, height, texture: {}, dispose() {} }),
        disposeTarget: target => target?.dispose?.(),
        disposePass: pass => { if (counter && pass) { pass.material.dispose(); pass.quad.geometry.dispose(); } },
      },
      modules: {
        createRequire: (_getAsset, { root }) => (name) => {
          if (name === "./flow.js" && root === "/plugins/native-fx/smart-motion-blur/") {
            if (realFlow) return require("../plugins/native-fx/smart-motion-blur/flow.js");
            return { create: () => ({ render(...args) { flowCalls.push(args); }, dispose() {} }) };
          }
          if (name === "./tooltips.js") return { install: () => ({ release() {} }) };
          if (name === "./video-decoder.js") return { create: () => ({ decode: async () => null, dispose() {} }) };
          throw new Error("Unexpected ZSMB module: " + root + name);
        },
      },
      defineFrameSampler(spec) { definition = spec; },
      installFrameSamplerContext() {},
    },
  };
  vm.createContext(sandbox);
  new vm.Script(effectSource, { filename: "smart-motion-blur-lite/effect.js" }).runInContext(sandbox);
  return { definition, sandbox, properties, flowCalls };
}

test("Quality is visible with the four levels and defaults to 1/2", () => {
  const { definition } = loadDefinition();
  assert.equal(definition.properties.quality.visible, undefined, "a visible property omits the flag");
  assert.equal(definition.properties.quality.name, "Quality");
  assert.equal(definition.properties.quality.value, 1);
  assert.deepEqual(definition.properties.quality.items, "Full;1/2;1/4;1/8");
  assert.equal(definition.properties.qualityPresetVersion.value, 2);
  assert.doesNotMatch(definition.properties.quality.description, /\b(?:Panzoid|Clipmaker|Player\+|CM3)\b/);
});

test("a project saved with assets 295 through 301 keeps its stored meaning", () => {
  for (const quality of [0, 1]) {
    const { definition, sandbox, properties } = loadDefinition();
    properties.values.quality = 1;
    definition.lifecycle.load.call(sandbox, { properties: { quality, qualityPresetVersion: 1 } });
    assert.equal(properties.values.quality, quality);
    assert.equal(properties.values.qualityPresetVersion, 2, "saving marks the new preset version");
    definition.lifecycle.unload.call(sandbox);
  }
});

test("the old mapping still applies to projects saved before preset version 2", () => {
  for (const [stored, version] of [[2, 0], [3, 0], [2, 1], [3, 1], [7, 1]]) {
    const { definition, sandbox, properties } = loadDefinition();
    definition.lifecycle.load.call(sandbox, { properties: { quality: stored, qualityPresetVersion: version } });
    assert.equal(properties.values.quality, 1, `quality ${stored} with version ${version}`);
    definition.lifecycle.unload.call(sandbox);
  }
});

test("preset version 2 projects keep 1/4 and 1/8", () => {
  for (const quality of [0, 1, 2, 3]) {
    const { definition, sandbox, properties } = loadDefinition();
    definition.lifecycle.load.call(sandbox, { properties: { quality, qualityPresetVersion: 2 } });
    assert.equal(properties.values.quality, quality);
    definition.lifecycle.unload.call(sandbox);
  }
});

test("a new effect saves the 1/2 default with preset version 2", () => {
  const { definition, sandbox, properties } = loadDefinition();
  definition.lifecycle.load.call(sandbox, undefined);
  assert.equal(properties.values.quality, 1);
  assert.equal(properties.values.qualityPresetVersion, 2);
  definition.lifecycle.unload.call(sandbox);
});

test("an animated legacy Quality keeps its keyframes", () => {
  const { definition, sandbox, properties } = loadDefinition();
  properties.quality.animated = true;
  properties.values.quality = 3;
  definition.lifecycle.load.call(sandbox, { properties: { quality: 3, qualityPresetVersion: 1 } });
  assert.equal(properties.values.quality, 3);
  assert.equal(properties.values.qualityPresetVersion, 2);
  definition.lifecycle.unload.call(sandbox);
});

test("the sampler request reuses current input only on adjustment layers and scales flow detail with Quality", () => {
  for (const adjustment of [false, true]) {
    const { definition, sandbox, properties, flowCalls } = loadDefinition({ adjustment });
    definition.lifecycle.load.call(sandbox, { properties: {} });
    const request = definition.getRequest(sandbox, 24);
    assert.deepEqual(Array.from(request.frames), adjustment ? [-1, 0] : [-1]);
    assert.equal(request.reuseCurrentInput, adjustment);
    for (const [quality, expectedDetail] of [[0, 480], [1, 240], [2, 120], [3, 60]]) {
      properties.values.quality = quality;
      sandbox.pass.render({}, {}, { width: 1920, height: 1080, texture: {} });
      assert.equal(flowCalls.at(-1)[5].detail, expectedDetail);
      assert.ok(Math.abs(flowCalls.at(-1)[5].limit - 0.49) < 1e-9, "the default follows half a frame height of motion");
    }
    definition.lifecycle.unload.call(sandbox);
  }
});

test("Previous still reads the frame before a cut", () => {
  const { definition, sandbox } = loadDefinition();
  definition.lifecycle.load.call(sandbox, { properties: {} });
  const frames = frame => Array.from(definition.getRequest(sandbox, frame).frames);
  assert.deepEqual(frames(0), [1], "the first frame of a clip has no frame before it");
  sandbox.properties.zoidiumClockOffset = 40;
  assert.equal(sandbox.zoidiumClipClock, true);
  assert.deepEqual(frames(0), [-1]);
  assert.equal(definition.getRequest(sandbox, 0).enabled, true);
  definition.lifecycle.unload.call(sandbox);
});

for (const [quality, label] of ["Full", "1/2", "1/4", "1/8"].entries()) {
  test(`ZSMB captures every tracked Scene at ${label} using the shared Camera+ at each tap`, () => {
    const { definition, sandbox: effect, properties } = loadDefinition({ adjustment: true });
    definition.lifecycle.load.call(effect, { properties: { quality, qualityPresetVersion: 2 } });
    const request = definition.getRequest(effect, 12);
    assert.equal(request.enabled, true);
    assert.equal(properties.values.quality, quality);

    const harness = require("./camera-plus-harness");
    const { PZ, THREE, context } = harness.createContext();
    PZ.layer.adjustment = class extends PZ.layer {};
    PZ.layer.composite = class extends PZ.layer {};
    const runtime = harness.loadRuntime();
    const draws = [];
    const sceneIndices = new Map();
    let camera;
    PZ.compositor.prototype.renderLayer = function (layer) {
      if (layer instanceof PZ.layer.scene) {
        draws.push([sceneIndices.get(layer), layer.pass.camera === camera.threeObj, layer.pass.camera?.position.x]);
      }
      this.renderEffects(layer.effects, 1, 1);
    };
    runtime.activate(context);

    function track(layer, start, track3d = false, enabled = true) {
      const track = new PZ.track.video();
      const clip = { object: layer, parent: track, start, length: 30 };
      layer.parent = clip;
      Object.assign(track, { clips: [clip], enabled, track3d,
        getCurrentClip: frame => frame >= start && frame < start + clip.length ? clip : null });
      return track;
    }

    try {
      const scenes = Array.from({ length: 3 }, () => new PZ.layer.scene());
      scenes.forEach((scene, index) => sceneIndices.set(scene, index));
      const untrackedScene = new PZ.layer.scene();
      const cameraLayer = PZ.layer.create(9);
      cameraLayer.load({ objects: [] });
      camera = cameraLayer.getCamera(0);
      const update = camera.update;
      const cameraFrames = [];
      camera.update = function (frame) {
        update.call(this, frame);
        cameraFrames.push(frame);
        this.threeObj.position.x = frame;
      };
      const cameraTrack = track(cameraLayer, 5);
      const owner = track(new PZ.layer.adjustment(), 0);
      // Prepare the scene at a different local time so camera lookup must use
      // the sampled project frame instead of inferring it from scene state.
      for (const scene of scenes) scene.update(1);
      const sequence = { videoTracks: [...scenes.map((scene, i) => track(scene, i + 2, true)),
        track(untrackedScene, 0), owner, cameraTrack] };
      const capture = Object.create(PZ.compositor.prototype);
      const renderer = { setClearColor() {} };
      Object.assign(capture, {
        _sequence: sequence, renderer, clear() {}, renderEffects() {},
        readBuffer: { viewport: { z: 40, w: 20 } },
      });
      const state = { contexts: [], evaluatingLayers: new WeakSet() };
      const prepared = new Map(scenes.map(scene => {
        scene.__zoidiumTemporalUpdateRevision = 1;
        return [scene, 1];
      }));
      const stage = {
        layer: owner.clips[0].object, clip: owner.clips[0], effect,
        effectIndex: 0, trackIndex: sequence.videoTracks.indexOf(owner),
      };
      const parts = {
        sampler: {
          bindSampleTextures: () => () => {}, copyRenderTarget() {},
          getFrameSamplerInputFrame: (_stage, frame) => frame,
          getFrameSamplerCapture: () => capture, ownsFrameSamplerScope: () => false,
        },
      };
      const temporal = vm.createContext({ PZ, THREE, console, __zoidiumTemporalParts: parts });
      for (const file of ["temporal-math", "temporal-layers", "temporal-capture"]) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, "../plugins/core", file + ".js"), "utf8"), temporal);
      }
      const target = { viewport: new THREE.Vector4() };
      const sample = frame => parts.capture.captureFrameSamplerInput(state, capture, {}, stage, frame, 12, 1,
        target, [], { singleEvaluation: true, frameSamplerPreparedLayers: prepared, frameSamplerChangedLayers: new Set() }, true);

      for (const offset of request.frames) {
        const frame = 12 + offset;
        assert.equal(sample(frame), true);
        assert.deepEqual(draws.splice(0), scenes.map((_, index) => [index, true, frame - 5]));
        // The ordinary render hook must use the resolved camera once per Scene.
        assert.equal(cameraFrames.filter(time => time === frame - 5).length, scenes.length);
      }
      cameraTrack.enabled = false;
      assert.equal(sample(12), true);
      assert.deepEqual(draws, [], "a missing master still leaves camera-less Scenes out of the sample");
    } finally {
      runtime.deactivate();
      definition.lifecycle.unload.call(effect);
    }
  });
}

test("Previous samples the clip edge at a fractional frame before frame one", () => {
  const { definition, sandbox } = loadDefinition({ adjustment: true });
  definition.lifecycle.load.call(sandbox, { properties: {} });
  const request = definition.getRequest(sandbox, 0.5);
  assert.equal(request.enabled, true);
  assert.deepEqual(Array.from(request.frames), [-1, 0]);
  const { planExplicitFrameSamples } = require("../plugins/core/temporal-math.js");
  assert.deepEqual(planExplicitFrameSamples(0.5, Array.from(request.frames), 0, 9).map(sample => sample.frame), [0, 0.5]);
  definition.lifecycle.unload.call(sandbox);
});

test("tracking requests preserve clip-start behavior for both directions", () => {
  const { definition, sandbox, properties } = loadDefinition();
  definition.lifecycle.load.call(sandbox, { properties: {} });
  for (const trackFrame of [0, 1]) {
    properties.values.trackFrame = trackFrame;
    for (const frame of [-1, -0.5, 0, 0.5, 1]) {
      const request = definition.getRequest(sandbox, frame);
      assert.equal(request.enabled, trackFrame === 1 || frame >= 0,
        `trackFrame=${trackFrame}, frame=${frame}`);
      assert.equal(request.frames[0], trackFrame === 1 || frame === 0 ? 1 : -1);
    }
  }
  definition.lifecycle.unload.call(sandbox);
});

test("unloading releases all ZSMB flow pass resources", () => {
  const { resourceCounter } = require("./helpers/resource-counter.js");
  const counter = resourceCounter();
  const { definition, sandbox } = loadDefinition({ counter, realFlow: true });
  definition.lifecycle.load();
  sandbox.pass.render({}, {}, { width: 32, height: 32, texture: {} });
  definition.lifecycle.unload();
  definition.lifecycle.unload();
  counter.assertDisposed();
});
