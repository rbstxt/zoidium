"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { nativeHost } = require("./expressions-plus-harness.js");
const { resourceCounter } = require("./helpers/resource-counter.js");

const root = path.join(__dirname, "..");

function fileAsset(kind, url) {
  const clean = String(url).replace(/^\.\//, "").split("?")[0];
  const file = path.join(root, clean);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined;
}

function requireFrom(getAsset, rootDir, globals) {
  const cache = new Map();
  const load = (id, dir) => {
    const full = path.posix.normalize(id.startsWith(".") ? path.posix.join(dir, id) : id);
    if (!full.startsWith(rootDir)) throw new Error("outside plugin root");
    if (cache.has(full)) return cache.get(full).exports;
    const source = getAsset("text", full);
    if (typeof source !== "string") throw new Error("missing " + full);
    const module = { exports: {} };
    cache.set(full, module);
    const local = next => load(next, path.posix.dirname(full) + "/");
    new Function("module", "exports", "require", "PZ", "THREE", "ZoidiumPluginApis", source)(
      module, module.exports, local, globals.PZ, globals.THREE, globals.ZoidiumPluginApis
    );
    return module.exports;
  };
  return id => load(id, rootDir);
}

function makeEffect(kind, resolution = [320, 180]) {
  const { PZ, THREE, context, document } = nativeHost();
  const counter = resourceCounter();
  for (const name of ["ShaderMaterial", "PlaneBufferGeometry", "WebGLRenderTarget"]) {
    THREE[name] = counter.track(THREE[name], name);
  }
  context.document = document;
  context.ZoidiumPluginApis = {
    gl: { createRenderTarget: (T, width, height, options) => new T.WebGLRenderTarget(width, height, options) },
    modules: {
      createRequire(getAsset, options) {
        const rootDir = path.posix.normalize(String(options.root || "./").replace(/\/?$/, "/"));
        return requireFrom(getAsset, rootDir, context);
      },
    },
  };
  const effect = new PZ.effect();
  effect.type = kind;
  effect._zoidiumGetAsset = fileAsset;
  const layer = resolution;
  Object.defineProperty(effect, "parentLayer", { value: { properties: { resolution: { get: () => layer } } }, configurable: true });
  const source = fs.readFileSync(path.join(root, "plugins/alipfx/effects/" + kind + ".js"), "utf8");
  vm.runInContext(`(function(){${source}\n}).call(effect)`, Object.assign(context, { effect }));
  return { effect, counter, layer, THREE, PZ };
}

const S_DEFAULTS = {
  Brightness: 69.2, Color: [1, 1, 1], Threshold: 0, Threshold_Add_Color: [0, 0, 0],
  Glow_Width: 179.6, Width_X: 1, Width_Y: 1, Width_Red: 1, Width_Green: 1.2, Width_Blue: 1.4,
  Show: 0, Combine: 2, Edge_Mode: 1, Affect_Alpha: 1, Glow_From_Alpha: 0,
  Glow_Under_Source: 0, Source_Opacity: 1, time: 0, Atmosphere_Amp: 0,
  Atmosphere_Freq: 1, Atmosphere_Detail: 0.6, Atmosphere_Seed: 0.12, Atmosphere_Speed: 1,
};
const D_DEFAULTS = {
  Radius: 1000, Intensity: 10, Threshold: 0, SoftKnee: 0.5, Streaks: 0, Chromatic: 0,
  Saturation: 0.8, Vignette: 0.6, Aspect_Ratio: 1, Aspect_Angle: 0, Tint_Mode: 0,
  Tint_Blend_Mode: 0, Color_Inner: [1, 0, 0], Color_Outer: [1, 0.5019607843137255, 0],
};

const BLUR_DEFAULTS = { Blurriness: 18.49, Blur_Dimensions: 0, Repeat_Edge_Pixels: 0 };

for (const [kind, defaults] of [["s-glow", S_DEFAULTS], ["deep-glow", D_DEFAULTS], ["gaussian-blur", BLUR_DEFAULTS]]) {
  test(`${kind} keeps its user parameters and omits dead controls`, async () => {
    const { effect } = makeEffect(kind);
    await effect.load(undefined);
    for (const [name, value] of Object.entries(defaults)) {
      if (name === "time") {
        assert.equal(effect.properties.time.keyframes[0].value, value);
        continue;
      }
      const actual = effect.properties[name].get(0);
      assert.deepEqual(Array.isArray(actual) ? Array.from(actual) : actual, value, name);
    }
    if (kind === "s-glow") {
      assert.equal(effect.propertyDefinitions.Glow_Width.name, "Glow Width");
      assert.equal(effect.propertyDefinitions.Threshold_Add_Color.name, "Threshold Add Color");
      assert.equal(effect.properties.Atmosphere, undefined);
    } else if (kind === "deep-glow") {
      assert.equal(effect.propertyDefinitions.SoftKnee.name, "SoftKnee");
      assert.equal(effect.properties.Gamma_Correction, undefined);
      assert.equal(effect.properties.Scene_Gamma, undefined);
    }
    effect.unload();
  });

  test(`${kind} releases every render target and material after resize and reload`, async () => {
    const { effect, counter, layer } = makeEffect(kind);
    const renderer = { extensions: { get: () => null }, render() {} };
    const read = { width: 320, height: 180, texture: {} };
    const write = { width: 320, height: 180 };
    await effect.load(undefined);
    effect.update(0);
    effect.pass.uniforms.uvScale.value.set(1, 1);
    effect.pass.render(renderer, write, read);
    layer[0] = 640; layer[1] = 360;
    read.width = 640; read.height = 360; write.width = 640; write.height = 360;
    effect.pass.render(renderer, write, read);
    effect.unload();
    counter.assertDisposed();
    assert.equal(effect.pass, null);
    // Loading the same instance again builds fresh resources and disposes them too.
    await effect.load(undefined);
    effect.update(0);
    effect.pass.render(renderer, write, read);
    effect.unload();
    counter.assertDisposed();
  });
}

test("s-glow hands Glow From Alpha to the bright pass and the composite", async () => {
  const { effect } = makeEffect("s-glow");
  await effect.load({ properties: { Glow_From_Alpha: { animated: false, keyframes: [{ frame: 0, value: 1, tween: 1 }] } } });
  effect.update(0);
  const seen = [];
  const renderer = {
    extensions: { get: () => null },
    render(scene) {
      const uniform = scene.children[0].material.uniforms.uGlowFromAlpha;
      if (uniform) seen.push(uniform.value);
    },
  };
  effect.pass.render(renderer, {}, { width: 320, height: 180, texture: {} });
  assert.deepEqual(seen, [1, 1]);
  effect.unload();
});

test("gaussian-blur draws only the directions and sizes it needs", async () => {
  const steps = async (Blurriness, Blur_Dimensions) => {
    const { effect } = makeEffect("gaussian-blur");
    const key = value => ({ animated: false, keyframes: [{ frame: 0, value, tween: 1 }] });
    await effect.load({ properties: { Blurriness: key(Blurriness), Blur_Dimensions: key(Blur_Dimensions) } });
    effect.update(0);
    const drawn = [], output = { width: 320, height: 180 };
    const render = (scene, camera, target) => {
      const { uAxis, uSigma } = scene.children[0].material.uniforms;
      drawn.push(`${uAxis ? "blur " + uAxis.value.toArray() + " " + uSigma.value.toFixed(1) : "copy"} ${target.width}x${target.height}`);
    };
    effect.pass.render({ extensions: { get: () => null }, render }, output, { width: 320, height: 180, texture: {} });
    effect.unload();
    return drawn;
  };
  assert.deepEqual(await steps(0, 0), ["copy 320x180"]);
  assert.deepEqual(await steps(8, 0), ["blur 1,0 8.0 320x180", "blur 0,1 8.0 320x180"]);
  assert.deepEqual(await steps(8, 1), ["blur 1,0 8.0 320x180"]);
  assert.deepEqual(await steps(16, 2), ["copy 320x90", "blur 0,1 8.0 320x90", "copy 320x180"]);
  assert.deepEqual(await steps(32, 0),
    ["copy 160x90", "copy 80x45", "blur 1,0 8.0 80x45", "blur 0,1 8.0 80x45", "copy 320x180"]);
});
