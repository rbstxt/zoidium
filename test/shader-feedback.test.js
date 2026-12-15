"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs");
const { nativeHost, core } = require("./expressions-plus-harness.js");
const { KINDS } = require("../plugins/shader-plus/kinds.js");
const { GUARD } = require("../plugins/shader-plus/feedback.js");
const { GUARD: TIME_GUARD } = require("../plugins/shader-plus/time-samples.js");
const { templates } = require("../plugins/shader-plus/code-templates.js");
const { installRuntime } = require("../plugins/shader-plus/runtime.js");
const { forHost } = require("../plugins/core/shader-pipeline.js");
const source = "precision highp float;\nuniform sampler2D Previous; varying vec2 vUvScaled; void main(){gl_FragColor=texture2D(Previous,vUvScaled);}";
const needsCache = { skip: !fs.existsSync(core) };
const plain = value => JSON.parse(JSON.stringify(value));
const record = (value = "0", name = "Previous") => ({ type: KINDS.feedback.create(), properties: { name }, value });
const timeRecord = value => ({ type: KINDS.timeSample.create(), properties: { name: "Past" }, keyframes: [{ frame: 0, value, tween: 1 }] });
function setup() {
  const host = nativeHost(), { PZ, THREE, patch } = host, dispose = [], calls = [];
  const history = { texture: null, empty: { empty: true }, store: output => calls.push(["store", output]) };
  const temporal = {
    releaseFrameSamplerTargets() {}, releaseFeedback: effect => calls.push(["release", effect]),
    async prepareFeedback(_effect, frame) { calls.push(["feedback", frame]); },
    async prepareFrameSamples(_effect, frame) { calls.push(["samples", frame]); },
    resolveFrameSamples: () => [{ texture: { sampled: true } }], resolveFeedback: () => h.history,
  };
  PZ.zoidium = { temporal };
  const pipeline = forHost(PZ, patch);
  const runtime = installRuntime({ PZ, THREE, patch, pipeline, onDispose: fn => dispose.push(fn), curves: {}, doc: {}, editor: () => null, presetFont: () => null });
  const h = { ...host, calls, history, pipeline, temporal,
    async effect(properties = [record()], shader = source) {
      const fx = new PZ.effect.shader();
      Object.defineProperty(fx, "parentProject", { value: { sequence: { properties: { rate: { get: () => 30 } } } } });
      Object.defineProperty(fx, "parentLayer", { value: { properties: { resolution: { get: () => [320, 180] } } } });
      await fx.load({ type: 1, properties: { fragShader: shader }, customProperties: plain(properties) });
      fx.update(10);
      return fx;
    },
    add(fx, data) { const p = PZ.property.create(data.type); fx.customProperties.push(p); p.load(data); return p; },
    dispose() { runtime.disposeAll(); for (const fn of dispose.reverse()) fn(); } };
  return h;
}
const run = (name, body) => test(name, needsCache, async () => { const h = setup(); try { await body(h); } finally { h.dispose(); } });
run("a Feedback property is a sampler that needs earlier frames", async h => {
  const fx = await h.effect();
  assert.equal(fx.pass.uniforms.Previous.type, "t");
  // CM3 defines an option as a number, which would replace the sampler name.
  assert.equal("Previous" in fx.pass.material.defines, false);
  assert.equal(fx.pass.material.defines.ZOIDIUM_SHADER_FEEDBACK, 1);
  assert.equal("ZOIDIUM_TIME_SAMPLES" in fx.pass.material.defines, false);
  const request = fx._zoidiumFrameSampler.getRequest(fx, 5);
  assert.equal(request.enabled, true); assert.deepEqual(plain(request.frames), [0]);
  assert.deepEqual(request.feedback, { isEnabled: null, readsProject: false });
  fx.properties.enabled.set(0); assert.equal(fx._zoidiumFrameSampler.getRequest(fx, 5).enabled, false);
  await fx.prepare(7); assert.deepEqual(h.calls, [["feedback", 7]]);
});
run("the first frame is transparent or the input, and later frames read the earlier output", async h => {
  const input = { texture: { input: true } }, output = {};
  for (const [value, first] of [["0", h.history.empty], ["1", input.texture]]) {
    const fx = await h.effect([record(value)]); let bound;
    fx.pass = { ...fx.pass, render() { bound = this.uniforms.Previous.value; } };
    fx.update(0);
    fx.pass.render({}, output, input); assert.equal(bound, first);
    h.history.texture = { earlier: true };
    fx.pass.render({}, output, input); assert.equal(bound, h.history.texture);
    h.history.texture = null;
  }
  assert.deepEqual(h.calls.filter(([name]) => name === "store").map(call => call[1] === output), [true, true, true, true]);
});
run("a missing history stops the draw instead of showing another image", async h => {
  const fx = await h.effect(); let message, drawn = false;
  fx.pass = { ...fx.pass, render() { drawn = true; } }; fx.update(10);
  fx.onShaderError.watch(value => { message = value; });
  h.history = null;
  assert.throws(() => fx.pass.render({}, {}, { texture: {} }), /Feedback history is unavailable/);
  assert.equal(drawn, false); assert.equal(fx.pass.enabled, false); assert.match(message, /Feedback history/);
});
run("Feedback and Time sample work in one shader", async h => {
  const fx = await h.effect([timeRecord(-2), record()]); const { defines } = fx.pass.material;
  assert.deepEqual([defines.ZOIDIUM_TIME_SAMPLES, defines.ZOIDIUM_SHADER_FEEDBACK], [1, 1]);
  const request = fx._zoidiumFrameSampler.getRequest(fx, 5);
  assert.deepEqual(plain(request.frames), [-2]); assert.ok(request.feedback);
  // The current frame's samples are prepared last, after the earlier frames used the sampler.
  await fx.prepare(5); assert.deepEqual(h.calls, [["feedback", 5], ["samples", 5]]);
  const saved = plain(fx), reopened = await h.effect(saved.customProperties, saved.properties.fragShader);
  assert.equal(saved.properties.fragShader, TIME_GUARD + GUARD + source);
  assert.equal(reopened.properties.fragShader.get(), source); assert.deepEqual(plain(reopened), saved);
});
run("a saved Feedback shader keeps its settings and stops an older build", async h => {
  for (const value of ["0", "1"]) {
    const fx = await h.effect([record(value)]), saved = plain(fx);
    assert.equal(saved.properties.fragShader, GUARD + source); assert.equal(saved.customProperties[0].value, value);
    assert.equal(fx.properties.fragShader.get(), source);
    const reopened = await h.effect(saved.customProperties, saved.properties.fragShader);
    assert.equal(reopened.properties.fragShader.get(), source); assert.deepEqual(plain(reopened), saved);
  }
  assert.match(GUARD, /#ifndef ZOIDIUM_SHADER_FEEDBACK\n#error Shader\+ Feedback requires Shader\+ v\d+ or newer\n#endif/);
  assert.equal(h.pipeline.preview(await h.effect(), source).defines.ZOIDIUM_SHADER_FEEDBACK, 1);
});
run("a numeric zero from the editor survives a save", async h => {
  const fx = await h.effect([{ ...record(), value: 0 }]);
  fx.customProperties[0].set(0);
  assert.equal(plain(fx).customProperties[0].value, "0");
  assert.equal(Number((await h.effect(plain(fx).customProperties)).customProperties[0].get()), 0);
});
run("a second Feedback property shows an error and stops an export", async h => {
  const fx = await h.effect(); let message; fx.onShaderError.watch(value => { message = value; });
  const second = h.add(fx, record("0", "Other"));
  fx.update(10); assert.match(message, /one Feedback property/); assert.equal(fx.pass.enabled, false);
  await assert.rejects(fx.prepare(10), /one Feedback property/);
  fx.customProperties.splice(fx.customProperties.indexOf(second), 1);
  fx.update(10); assert.equal(fx.pass.enabled, true);
});
run("the request reports an animated Enabled switch and inputs from other layers", async h => {
  const fx = await h.effect(), request = () => fx._zoidiumFrameSampler.getRequest(fx, 0).feedback;
  fx.properties.enabled.animated = true;
  fx.properties.enabled.addKeyframe(new h.PZ.keyframe(0, 6));
  const { isEnabled } = request(); assert.equal(isEnabled(0), true); assert.equal(isEnabled(8), false);
  const path = h.add(fx, { type: KINDS.path.create(), properties: { name: "Mask" }, value: "null" });
  assert.equal(request().readsProject, true);
  fx.customProperties.splice(fx.customProperties.indexOf(path), 1); assert.equal(request().readsProject, false);
  fx.properties.fragShader.set("uniform float ctl_Speed;" + source); assert.equal(request().readsProject, true);
});
run("an image property finishes loading before the first earlier frame is drawn", async h => {
  const fx = await h.effect(), image = { complete: false, async decode() { h.calls.push(["decoded"]); throw new Error("missing file"); } };
  fx.textures.set("image", { asset: { data: { image } } });
  await fx.prepare(3); assert.deepEqual(h.calls, [["decoded"], ["feedback", 3]]);
  fx.textures.clear();
});
run("removal, unload, project release, and plugin disable release the history", async h => {
  const fx = await h.effect([], "void main(){gl_FragColor=vec4(1.0);}"), { render } = fx.pass, baseline = JSON.stringify(fx);
  const released = () => h.calls.splice(0).filter(([name, effect]) => name === "release" && effect === fx).length;
  for (let round = 0; round < 20; round += 1) {
    const p = h.add(fx, record()); fx.update(10);
    assert.notEqual(fx.pass.render, render); assert.equal(fx._zoidiumFeedbackGpu.isZoidiumGpuOwner, true);
    fx.customProperties.splice(fx.customProperties.indexOf(p), 1);
    assert.ok(released() > 0); assert.equal(fx.pass.render, render);
    assert.equal(fx._zoidiumFeedbackGpu, undefined); assert.equal(fx._zoidiumFrameSampler, undefined);
  }
  assert.equal(JSON.stringify(fx), baseline);
  h.add(fx, record()); fx.update(10); fx._zoidiumFeedbackGpu.dispose(); assert.equal(released(), 1);
  fx.unload(); assert.ok(released() > 0);
  await fx.prepare(10); assert.equal(h.calls.length, 0);
  const other = await h.effect(); h.calls.length = 0; h.dispose();
  assert.ok(h.calls.some(([name, effect]) => name === "release" && effect === other)); assert.equal(other._zoidiumFrameSampler, undefined);
});
test("a project with a Feedback property requires Shader+", () => {
  const vm = require("node:vm"), sandbox = vm.createContext({ window: {}, PZ: {} });
  for (const file of ["zoidium/plugin-manager-state.js", "zoidium/plugin-manager-scanners.js"]) vm.runInContext(fs.readFileSync(file, "utf8"), sandbox);
  const found = plain(sandbox.window.ZoidiumPluginManagerInternals.projectPluginRequirements({ customProperties: [record()] }));
  assert.deepEqual(found.map(entry => entry.id), ["shader-plus"]);
});
run("the write-on template loads an animated brush", async h => {
  const template = templates.find(entry => entry.id === "write-on");
  const records = template.properties.map(spec => {
    const p = h.PZ.property.create(KINDS[spec.kind].create()); p.load(spec.data); p.properties.name.set(spec.name);
    if (spec.value !== undefined) p.set(spec.value);
    return plain(p);
  });
  const fx = await h.effect(records, template.source), [previous, brush] = fx.customProperties;
  assert.equal(previous.definition.zoidiumShader.kind, "feedback");
  assert.deepEqual([0, 20, 40].map(frame => Array.from(brush.get(frame))), [[0.15, 0.3], [0.5, 0.7], [0.85, 0.3]]);
  for (const name of ["Previous", "Brush", "Size", "Fade"]) assert.ok(fx.pass.uniforms[name], name);
});
