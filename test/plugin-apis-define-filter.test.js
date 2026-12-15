"use strict";

// defineFilter disposes its ShaderMaterial exactly once on unload, even when
// the effect's own onUnload already disposed it, and tolerates a missing pass.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

function host() {
  let disposeCalls = 0;
  let geometryDisposals = 0;
  const unloadedAssets = [];
  class ShaderMaterial {
    constructor(parameters) {
      Object.assign(this, parameters);
      this.defines = {};
    }

    dispose() {
      disposeCalls += 1;
    }
  }
  class ShaderPass {
    constructor(material) {
      this.material = material;
      this.uniforms = material.uniforms;
      this.quad = { geometry: { dispose() { geometryDisposals++; } } };
    }
  }
  const assets = {
    created: [],
    createFromPreset: (type, source) => ({ type, source }),
    load: (preset) => {
      assets.created.push(preset);
      return preset;
    },
    unload: (asset) => unloadedAssets.push(asset),
  };
  const context = {
    console,
    PZ: {
      asset: { type: { SHADER: 1 }, shader: class Shader { async getShader() { return "void main() {}"; } } },
      property: { type: { OPTION: 6 } },
    },
    THREE: { ShaderMaterial, ShaderPass },
  };
  vm.runInNewContext(fs.readFileSync("zoidium/plugin-apis.js", "utf8"), context);
  return {
    apis: context.ZoidiumPluginApis,
    PZ: context.PZ,
    assets,
    unloadedAssets,
    disposeCount: () => disposeCalls,
    geometryCount: () => geometryDisposals,
  };
}

function fakeEffect(overrides = {}) {
  return {
    properties: { addAll() {}, load() {} },
    parentProject: { assets: overrides.assets },
    parentLayer: { properties: { resolution: { get: () => [1920, 1080] } } },
    _zoidiumGetAsset: () => "void main() {}",
    shaderUrl: "/plugins/fixture/filter.glsl",
  };
}

const spec = {
  properties: { enabled: { value: 1 } },
  uniforms: {},
  fragShader: "void main() {}",
  onUnload: (effect) => effect.pass.material.dispose(),
};

test("default filter update honors string OPTION enabled values", async () => {
  const harness = host();
  const effect = fakeEffect({ assets: harness.assets });
  harness.apis.defineFilter.call(effect, { properties: {}, uniforms: {}, fragShader: "void main() {}" });
  await effect.load({});
  let value = "0";
  effect.properties.enabled = { definition: { type: harness.PZ.property.type.OPTION }, get: () => value };
  effect.update(0);
  assert.equal(effect.pass.enabled, false);
  value = "1";
  effect.update(0);
  assert.equal(effect.pass.enabled, true);
  assert.equal(effect.properties.enabled.get(), "1");
  effect.unload();
});

test("unload disposes the filter material idempotently", async () => {
  const harness = host();
  const effect = fakeEffect({ assets: harness.assets });
  harness.apis.defineFilter.call(effect, spec);
  await effect.load({});
  effect.unload();
  assert.equal(harness.disposeCount(), 1);
  effect.unload();
  assert.equal(harness.disposeCount(), 1, "expected a repeated unload to stay disposed once");
});

test("unload without an onUnload dispose still releases the material", async () => {
  const harness = host();
  const effect = fakeEffect({ assets: harness.assets });
  harness.apis.defineFilter.call(effect, { properties: {}, uniforms: {}, fragShader: "void main() {}" });
  await effect.load({});
  effect.unload();
  assert.equal(harness.disposeCount(), 1);
});

test("unload tolerates a missing pass", async () => {
  const harness = host();
  const effect = fakeEffect({ assets: harness.assets });
  harness.apis.defineFilter.call(effect, { properties: {}, uniforms: {}, fragShader: "void main() {}" });
  await effect.load({});
  effect.pass = null;
  assert.doesNotThrow(() => effect.unload());
  assert.equal(harness.disposeCount(), 0);
});

test("repeated filter lifetimes release every pass geometry", async () => {
  const harness = host();
  for (let i = 0; i < 20; i++) {
    const effect = fakeEffect({ assets: harness.assets });
    harness.apis.defineFilter.call(effect, { properties: {}, fragShader: "void main() {}" });
    await effect.load({});
    effect.unload();
  }
  assert.equal(harness.geometryCount(), 20);
});

test("shared material texture disposal disposes the texture and tolerates a detached material", () => {
  const harness = host();
  let disposed = 0;
  const material = {
    asset: { key: "map" },
    threeObj: { uniforms: { map: { value: { dispose() { disposed += 1; } } } } },
    get parentProject() { throw new TypeError("Cannot read properties of null (reading 'parentObject')"); },
  };
  assert.doesNotThrow(() => harness.apis.materials.disposeTexture(material, "asset", "map"));
  assert.equal(material.asset, null);
  assert.equal(material.threeObj.uniforms.map.value, null);
  assert.equal(disposed, 1);

  let attachedDisposed = 0;
  const attachedAsset = { key: "attached" };
  const attached = {
    asset: attachedAsset,
    threeObj: { uniforms: { map: { value: { dispose() { attachedDisposed += 1; } } } } },
    parentProject: { assets: harness.assets },
  };
  harness.apis.materials.disposeTexture(attached, "asset", "map");
  assert.equal(attached.asset, null);
  assert.equal(attached.threeObj.uniforms.map.value, null);
  assert.deepEqual(harness.unloadedAssets, [attachedAsset]);
  assert.equal(attachedDisposed, 1);
});
