"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const support = require("../plugins/sglow-hq-v2-preview/support.js");

// S_Glow shares one set of compositor hooks among every loaded instance.
function host() {
  class Compositor { renderLayer() { return "native"; } renderSequence() {} unload() {} setSize() {} }
  const native = Compositor.prototype.renderLayer;
  return { PZ: { compositor: Compositor, effect: { group: class {} } }, native };
}

test("releasing an S_Glow twice keeps the hooks a later instance installed", () => {
  const { PZ, native } = host();
  const proto = PZ.compositor.prototype;
  const first = {}, second = {};
  const releaseFirst = support.install(first, PZ, {}, {});
  releaseFirst();
  assert.equal(proto.renderLayer, native);
  const releaseSecond = support.install(second, PZ, {}, {});
  const hook = proto.renderLayer;
  assert.notEqual(hook, native);
  releaseFirst();
  assert.equal(proto.renderLayer, hook, "the stale release left the new hook in place");
  assert.equal(typeof second._sglowEnsureSequence, "function");
  const third = {};
  const releaseThird = support.install(third, PZ, {}, {});
  assert.equal(proto.renderLayer, hook, "a new instance joins the existing hooks");
  releaseSecond();
  assert.equal(proto.renderLayer, hook, "the hooks stay while an instance is loaded");
  releaseThird();
  assert.equal(proto.renderLayer, native);
});

test("releasing one S_Glow twice does not remove another loaded instance", () => {
  const { PZ, native } = host();
  const proto = PZ.compositor.prototype;
  const first = {}, second = {};
  const releaseFirst = support.install(first, PZ, {}, {});
  const releaseSecond = support.install(second, PZ, {}, {});
  releaseFirst();
  releaseFirst();
  assert.notEqual(proto.renderLayer, native);
  releaseSecond();
  assert.equal(proto.renderLayer, native);
});
