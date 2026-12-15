"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { nativeHost, core } = require("./expressions-plus-harness.js");
const skip = !fs.existsSync(core) && "the CM3 resource cache is not staged";

// CM3 can unload an effect and load the same instance again. S_Glow's
// compositor support (Expand Borders, project-size processing and the
// settings rows) must return with it, and released buffers must not be reused.
test("S_Glow reinstalls its compositor support when it loads again", { skip }, async () => {
  const { PZ, context } = nativeHost();
  const proto = PZ.compositor.prototype, native = proto.renderLayer;
  context.queueMicrotask = queueMicrotask;
  context.document = { head: { appendChild() {} }, createElement: () => ({ remove() {} }) };
  const support = require("../plugins/sglow-hq-v2-preview/support.js");
  context.ZoidiumPluginApis = {
    gl: { createRenderTarget: (T, w, h, options) => new T.WebGLRenderTarget(w, h, options) },
    modules: { createRequire: () => name => { assert.equal(name, "./support.js"); return support; } },
  };
  context.effect = new PZ.effect();
  context.effect._zoidiumGetAsset = () => "";
  const source = fs.readFileSync(path.join(__dirname, "../plugins/sglow-hq-v2-preview/effects/sglow-hq-v2-preview.js"), "utf8");
  vm.runInContext(`(function(){${source}\n}).call(effect)`, context);
  const effect = context.effect;
  try {
    await effect.load();
    assert.equal(typeof effect._sglowEnsureSequence, "function");
    assert.notEqual(proto.renderLayer, native);
    effect.borderResources = { dispose() {} };
    effect.unload();
    assert.equal(proto.renderLayer, native);
    assert.equal(effect.borderResources, null, "released border buffers are dropped");
    await effect.load();
    assert.equal(typeof effect._sglowEnsureSequence, "function");
    assert.notEqual(proto.renderLayer, native, "the shared render hook returns");
  } finally {
    effect.unload();
  }
  assert.equal(proto.renderLayer, native);
});
