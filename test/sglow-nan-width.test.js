"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { nativeHost, core } = require("./expressions-plus-harness.js");
const skip = !fs.existsSync(core) && "the CM3 resource cache is not staged";

// Glow Width and its multipliers can come from expressions. NaN, or zero
// times an infinite multiplier, must render the unblurred glow instead of
// asking the AE Match blur for a NaN size.
function renderWith(cached) {
  const { PZ, context } = nativeHost();
  context.queueMicrotask = queueMicrotask;
  context.ZoidiumPluginApis = { gl: { createRenderTarget: (T, w, h, options) => new T.WebGLRenderTarget(w, h, options) } };
  context.effect = new PZ.effect();
  const source = fs.readFileSync(path.join(__dirname, "../plugins/sglow-hq-v2-preview/effects/sglow-hq-v2-preview.js"), "utf8");
  vm.runInContext(`(function(){${source}\n}).call(effect)`, context);
  return context.effect.load().then(() => {
    const effect = context.effect;
    effect.update(0);
    Object.assign(effect.cached, { engine: 1, brightness: 2 }, cached);
    const renderer = { getContext: () => ({ isContextLost: () => false }), extensions: { get: () => null },
      getClearColor: () => ({ clone() { return this; } }), getClearAlpha: () => 1,
      setClearColor() {}, render() {}, setRenderTarget() {}, getRenderTarget: () => null };
    try {
      effect.pass.render(renderer, {}, { width: 32, height: 32, texture: {} });
      const { uSharp, uGlowSize } = effect.compositeMat.uniforms;
      return { sharp: [...uSharp.value.toArray()], blurred: uGlowSize.value.x > 0 };
    } finally {
      effect.unload();
    }
  });
}

for (const [label, cached] of [
  ["a NaN Glow Width", { glowWidth: NaN }],
  ["NaN Width X and Width Y", { widthX: NaN, widthY: NaN }],
  ["NaN channel widths", { widthRed: NaN, widthGreen: NaN, widthBlue: NaN }],
  ["zero Glow Width with infinite multipliers", { glowWidth: 0, widthX: Infinity, widthY: Infinity }],
]) {
  test(`S_Glow AE Match renders without blur for ${label}`, { skip }, async () => {
    assert.deepEqual(await renderWith(cached), { sharp: [1, 1, 1], blurred: false });
  });
}

test("S_Glow AE Match still blurs the default glow", { skip }, async () => {
  assert.deepEqual(await renderWith({}), { sharp: [0, 0, 0], blurred: true });
});

test("S_Glow AE Match keeps a horizontal-only glow", { skip }, async () => {
  const { PZ, context } = nativeHost();
  context.queueMicrotask = queueMicrotask;
  context.ZoidiumPluginApis = { gl: { createRenderTarget: (T, w, h, options) => new T.WebGLRenderTarget(w, h, options) } };
  context.effect = new PZ.effect();
  const source = fs.readFileSync(path.join(__dirname, "../plugins/sglow-hq-v2-preview/effects/sglow-hq-v2-preview.js"), "utf8");
  vm.runInContext(`(function(){${source}\n}).call(effect)`, context);
  await context.effect.load();
  const effect = context.effect;
  effect.update(0);
  Object.assign(effect.cached, { engine: 1, widthY: 0 });
  const renderer = { getContext: () => ({ isContextLost: () => false }), extensions: { get: () => null },
    getClearColor: () => ({ clone() { return this; } }), getClearAlpha: () => 1,
    setClearColor() {}, render() {}, setRenderTarget() {}, getRenderTarget: () => null };
  try {
    effect.pass.render(renderer, {}, { width: 32, height: 32, texture: {} });
    assert.deepEqual([...effect.blurMat.uniforms.uCenter.value.toArray()], [1, 1, 1]);
  } finally {
    effect.unload();
  }
});
