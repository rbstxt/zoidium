"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { host } = require("./helpers/temporal-sampler-host.cjs");
const START = 10, inputAt = frame => Math.floor(frame) * 7 + 3;
// The output at a frame depends on every output before it and on their order.
const combine = (input, previous) => (input + previous * 31) % 1000003;
function expected(frame, first = 0, amount = 0, input = inputAt) {
  let value = 0;
  for (let at = first; at < frame; at += 1) value = combine(input(at) + amount, value);
  return combine(input(frame) + amount, value);
}
function setup({ adjustment = false, video = false } = {}) {
  const h = host(adjustment), { state, root, effect, owner, source, ownerClip, sequence, sandbox } = h;
  if (!video) sequence.videoSchedules = [];
  Object.assign(sandbox, { setTimeout, performance });
  sandbox.THREE.DataTexture = class { dispose() { this.disposed = true; } };
  const targets = new Set();
  sandbox.THREE.WebGLRenderTarget = class extends sandbox.THREE.WebGLRenderTarget {
    constructor(...args) { super(...args); targets.add(this); }
    dispose() { super.dispose(); targets.delete(this); }
  };
  source.texture = { get frame() { return inputAt(source.frame); } };
  const model = { amount: 0, enabled: null, readsProject: false, steps: 0, draws: 0, frames: [] };
  let revision = 0;
  sequence.toJSON = () => ({ revision });
  effect.toJSON = () => ({ type: 1, amount: model.amount });
  effect.parent = owner;
  effect.pass = { uniforms: { uvScale: { value: { x: 0.5, y: 0.5 } } } };
  effect._zoidiumFrameSampler = { getRequest: () => ({ enabled: true, frames: [0],
    feedback: { isEnabled: model.enabled, readsProject: model.readsProject } }) };
  effect.prepare = async (frame, context) => { await state.prepareFeedback(effect, frame, context); effect._zoidiumFrameSamplerFrame = frame; };
  effect.draw = compositor => {
    const history = state.resolveFeedback(effect);
    if (!history) throw new Error("unavailable");
    model[compositor === root ? "draws" : "steps"] += 1;
    if (compositor !== root) model.frames.push(effect._zoidiumFrameSamplerFrame);
    const previous = history.texture ? history.texture.target.value : 0;
    compositor.readBuffer.value = combine(compositor.readBuffer.value + model.amount, previous);
    history.store(compositor.readBuffer);
  };
  owner.effects = [effect];
  const prototype = h.PZ.compositor.prototype;
  prototype.renderEffects = function (effects) {
    for (const item of effects) { if (item.draw) item.draw(this); else this.readBuffer.value += item.add || 0; }
  };
  state.originalRenderSequence = function (frame) {
    this.clear(0);
    for (const track of sequence.videoTracks) {
      const clip = track.getCurrentClip(frame);
      clip.object.update(frame - clip.start);
      this.renderLayer(clip.object);
    }
  };
  async function render(frame, context) {
    const project = ownerClip.start + frame;
    await effect.prepare(frame, { sequence, frameSamplerRoot: root, ...context });
    root.renderSequence(project);
    return root.screenBuffers[0].value;
  }
  const history = () => [...state.frameSamplerRuntimes.get(root).feedback.get(effect).values()][0];
  return { ...h, model, render, targets, history, edit() { revision += 1; } };
}
test("a seek draws the same output as playback from the first frame", async () => {
  const played = setup(), sought = setup();
  for (let frame = 0; frame <= 30; frame += 1) assert.equal(await played.render(frame), expected(frame), "frame " + frame);
  // Playback keeps each drawn output, so it never draws an earlier frame again.
  assert.equal(played.model.steps, 0); assert.equal(played.model.draws, 31);
  assert.equal(await sought.render(30), expected(30)); assert.equal(sought.model.steps, 30);
  for (const h of [played, sought]) for (const frame of [0, 12, 30, 5, 29, 1]) assert.equal(await h.render(frame), expected(frame), "seek " + frame);
});
test("the history starts empty at the first frame", async () => {
  const h = setup();
  assert.equal(await h.render(0), expected(0)); assert.equal(h.model.steps, 0);
  assert.equal(h.history().empty.disposed, undefined);
});
test("checkpoints bound the work of a seek and the number of kept outputs", async () => {
  const h = setup();
  await h.render(95); assert.equal(h.model.steps, 95);
  const { MAX_OUTPUTS } = h.parts.feedback;
  assert.ok(h.targets.size <= MAX_OUTPUTS + 4, h.targets.size + " targets");
  assert.ok(h.history().outputs.size <= MAX_OUTPUTS);
  h.model.steps = 0;
  assert.equal(await h.render(60), expected(60));
  assert.ok(h.model.steps < 35, h.model.steps + " steps");
});
test("checkpoints spread over a long clip", async () => {
  const h = setup();
  await h.render(200); h.model.steps = 0;
  assert.equal(await h.render(100), expected(100)); assert.ok(h.model.steps < 40, h.model.steps + " steps");
});
test("an edit of the effect or of its input draws the history again in the same targets", async () => {
  const h = setup();
  await h.render(10); const targets = new Set(h.targets);
  h.model.amount = 5; h.model.steps = 0;
  assert.equal(await h.render(10), expected(10, 0, 5)); assert.equal(h.model.steps, 10);
  h.edit(); h.model.steps = 0;
  assert.equal(await h.render(10), expected(10, 0, 5)); assert.equal(h.model.steps, 10);
  assert.deepEqual(new Set(h.targets), targets);
});
test("a finished font or image starts the history again", async () => {
  const listeners = {}, h = setup();
  h.sandbox.document = { addEventListener(name, run) { listeners[name] = run; } };
  require("node:vm").runInContext(require("node:fs").readFileSync("plugins/core/temporal-feedback.js", "utf8"), h.sandbox);
  await h.render(6); listeners["zoidium:asset-reloaded"](); h.model.steps = 0;
  assert.equal(await h.render(6), expected(6)); assert.equal(h.model.steps, 6);
});
test("a cut clip continues the history of the frames before the cut", async () => {
  const h = setup();
  h.ownerClip.properties.zoidiumClockOffset = 12;
  // The right part starts 12 frames later, so its local frame 0 shows source frame 12.
  h.source.texture = { get frame() { return inputAt(h.source.frame + 12); } };
  assert.equal(await h.render(0), expected(12)); assert.equal(await h.render(8), expected(20));
  assert.equal(Math.min(...h.model.frames), -12);
});
test("the history starts again after a frame where the effect is off", async () => {
  const h = setup();
  h.model.enabled = frame => frame !== 4 && frame !== 7;
  assert.equal(await h.render(12), expected(12, 8)); assert.equal(h.model.steps, 4);
  assert.equal(await h.render(6), expected(6, 5)); assert.equal(await h.render(8), expected(8, 8));
});
test("a fractional frame reads the output of the last whole frame before it", async () => {
  const h = setup();
  assert.equal(await h.render(9.5), combine(inputAt(9.5), expected(9)));
  assert.equal(await h.render(10), expected(10));
});
test("the motion blur shutter finds the outputs it reads", async () => {
  const h = setup();
  Object.assign(h.sequence.properties, { motionBlur: { get: () => 1 }, motionBlurShutter: { get: () => 0.9 } });
  await h.effect.prepare(10, { sequence: h.sequence, frameSamplerRoot: h.root });
  assert.equal(h.model.steps, 11);
});
test("an adjustment history uses the lower layers at each earlier frame", async () => {
  const h = setup({ adjustment: true });
  // The lower clip starts five frames later than the adjustment clip.
  const input = frame => inputAt(frame + 5 - START);
  for (const frame of [9, 10, 3]) assert.equal(await h.render(frame), expected(frame, 0, 0, input));
});
test("an undecoded video is never drawn into the history", async () => {
  const h = setup({ video: true });
  h.source.texture = { frame: 99 };
  h.root.renderSequence(START);
  assert.throws(() => h.root.renderSequence(START + 5), /unavailable/);
  assert.equal(await h.render(3), combine(99, expected(2, 0, 0, frame => frame)));
  assert.deepEqual(h.decoded.map(Math.round).slice(0, 3), [0, 1, 2]);
});
test("a draw without preparation still draws the exact history", () => {
  const h = setup();
  h.root.renderSequence(START + 9);
  assert.equal(h.root.screenBuffers[0].value, expected(9));
});
test("deletion, a resize, and unload release every history target", async () => {
  const h = setup();
  for (let round = 0; round < 5; round += 1) {
    await h.render(20); assert.ok(h.targets.size > 0);
    const { empty } = h.history();
    h.state.releaseFeedback(h.effect); assert.equal(empty.disposed, true);
    assert.equal([...h.targets].filter(target => target.value !== undefined && target.width === 80).filter(target =>
      ![...h.state.frameSamplerRuntimes.get(h.root).captures].some(c => [c.readBuffer, c.writeBuffer, ...c.screenBuffers].includes(target))).length, 0);
  }
  const before = h.targets.size;
  await h.render(20); h.root.setSize(40, 20); assert.equal(h.targets.size, before);
  await h.render(20); h.root.unload(); assert.equal([...h.targets].length, before);
});
test("a restored graphics context starts an empty history", async () => {
  const h = setup(), listeners = new Map();
  h.root.renderer.domElement = { addEventListener: (name, run) => listeners.set(name, run), removeEventListener: name => listeners.delete(name) };
  await h.render(8); listeners.get("webglcontextrestored")();
  assert.equal(listeners.size, 0); h.model.steps = 0;
  assert.equal(await h.render(8), expected(8)); assert.equal(h.model.steps, 8);
});
test("export reports the frame of a failed history and stops on cancel", async () => {
  const h = setup(), policy = { check() {} };
  assert.equal(await h.render(6, { exportPolicy: policy }), expected(6));
  h.edit();
  policy.check = () => { if (h.model.steps >= 8) throw new Error("cancelled"); };
  await assert.rejects(h.effect.prepare(9, { sequence: h.sequence, frameSamplerRoot: h.root, exportPolicy: policy }), /cancelled/);
});
test("an output that a prepared export sample reads is never overwritten", async () => {
  const h = setup();
  await h.render(1);
  const runtime = h.state.frameSamplerRuntimes.get(h.root), pins = runtime.exportPins = new Set();
  await h.render(2);
  const pinned = h.history().outputs.get(1).target, { value } = pinned;
  assert.ok(pins.has(pinned));
  // Keep only this pin, and then need far more outputs than the history holds.
  pins.clear(); pins.add(pinned); runtime.exportPins = { has: target => pins.has(target), add() {} };
  await h.render(90);
  assert.equal(pinned.value, value); assert.equal(h.history().outputs.get(1)?.target, pinned);
});
test("a transparent export never keeps the output that it drew", async () => {
  const h = setup(), kept = [];
  for (const transparentBackground of [false, true]) {
    const exportPolicy = { check() {}, transparentBackground };
    h.edit(); await h.effect.prepare(4, { sequence: h.sequence, frameSamplerRoot: h.root, exportPolicy });
    h.root.__zoidiumExportPolicy = exportPolicy;
    h.root.renderSequence(START + 4);
    kept.push(h.history().outputs.has(4));
  }
  assert.deepEqual(kept, [true, false]);
});
test("a paused viewport stops a history for a frame that it left", async () => {
  const h = setup(); let time = 0;
  h.sandbox.performance = { now: () => (time += 20) };
  const feedback = { aborted: false, playing: () => false, isCurrent: () => h.model.steps < 6 };
  await h.effect.prepare(40, { sequence: h.sequence, frameSamplerRoot: h.root, feedback });
  assert.equal(feedback.aborted, true); assert.ok(h.model.steps < 10);
  // The finished part stays, so the next frame continues from it.
  const steps = h.model.steps;
  assert.equal(await h.render(20), expected(20)); assert.equal(h.model.steps, 20); assert.ok(steps > 0);
});
test("playback shows the newest finished frame when the history falls behind", async () => {
  const h = setup(), drawn = []; let time = 0;
  h.sandbox.performance = { now: () => (time += 20) };
  const playback = h.viewport.editor.playback; playback.speed = 1; playback.currentFrame = START + 60;
  const render = h.state.originalRenderSequence;
  h.state.originalRenderSequence = function (frame) {
    render.call(this, frame); drawn.push([frame - START, this.screenBuffers[0].value]);
    if (frame - START === 60) playback.speed = 0;
  };
  h.viewport._render();
  for (let wait = 0; wait < 500 && drawn.at(-1)?.[0] !== 60; wait += 1) await new Promise(resolve => setTimeout(resolve, 2));
  assert.equal(drawn.at(-1)[0], 60); assert.ok(drawn.length > 2, drawn.length + " draws");
  for (const [index, [frame, value]] of drawn.entries()) {
    assert.equal(value, expected(frame)); if (index) assert.ok(frame > drawn[index - 1][0]);
  }
});
