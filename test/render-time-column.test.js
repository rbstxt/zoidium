"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { install, fakeGpu } = require("./helpers/render-time-harness");

test("Render Time starts hidden, persists the browser preference, and leaves hidden preview uninstrumented", () => {
  const setup = install();
  const { api, clock, draw, compositor, makeLayer, makeEffect, storage, window } = setup;
  const original = compositor.renderEffects;
  const pass = makeEffect(2);
  const render = pass.pass.render;
  const layer = makeLayer({ cost: 3, effects: [pass] });
  assert.equal(api.enabled, false);
  draw(layer);
  assert.equal(clock.calls, 0);
  assert.equal(compositor.renderEffects, original);
  assert.equal(pass.pass.render, render);
  api.setEnabled(true);
  assert.equal(install({ storage }).api.enabled, true);
  draw(layer);
  assert.ok(clock.calls > 0);
  api.setEnabled(false);
  assert.equal(window.ZoidiumRenderTimeActive, null);
  const previous = clock.calls;
  draw(layer);
  assert.equal(clock.calls, previous);
  assert.equal(install({ storage }).api.enabled, false);
});

test("layer and composite timings include their own draws, nested layers, and grouped effects exactly once", () => {
  const { api, draw, makeLayer, makeEffect, Group, sample, compositor } = install();
  api.setEnabled(true);
  const pass = makeEffect(5);
  const disabled = makeEffect(20, false);
  const bypassed = Object.assign(makeEffect(30), { bypassed: true });
  const group = new Group([pass, disabled, bypassed]);
  const child = makeLayer({ cost: 3, effects: [group] });
  const scene = makeLayer({ cost: 2, objects: [child], effects: [makeEffect(4)] });
  const original = compositor.renderLayer;
  draw(scene);
  assert.equal(sample(scene).cpuMs, 14);
  assert.equal(sample(child).cpuMs, 8);
  assert.equal(sample(group).cpuMs, 5);
  assert.equal(sample(pass).cpuMs, 5);
  assert.equal(sample(disabled), null);
  assert.equal(sample(bypassed), null);
  assert.equal(compositor.renderLayer, original);
  assert.equal(sample(scene).gpuStatus, "unavailable");
  assert.equal(sample(scene).gpuMs, null);
});

test("smoothing uses successive rendered samples and resets when a layer stops drawing", () => {
  const { api, draw, makeLayer, sample } = install();
  const layer = makeLayer({ cost: 10 });
  api.setEnabled(true);
  draw(layer, 1);
  assert.equal(sample(layer).cpuMs, 10);
  layer.cost = 30;
  draw(layer, 2);
  assert.equal(sample(layer).cpuMs, 15);
  draw(makeLayer({ cost: 1 }), 3);
  assert.equal(sample(layer), null);
  draw(layer, 4);
  assert.equal(sample(layer).cpuMs, 30);
});

test("temporal sample draws count toward their effect and layer; cached samples and output are identified", () => {
  const { api, clock, draw, compositor, viewport, makeLayer, makeEffect, sample, sequence, editor } = install();
  const effect = makeEffect(3);
  const layer = makeLayer({ cost: 2, effects: [effect] });
  const track = { getCurrentClip: () => ({ object: layer }) };
  sequence.videoTracks = [track];
  api.setEnabled(true);
  const session = api.prepare(viewport, 8);
  session.measureSample(effect, layer, () => { clock.time += 12; });
  session.reuseSample(effect);
  draw(layer, 8, session);
  assert.equal(sample(effect).cpuMs, 15);
  assert.equal(sample(effect).samplesCached, true);
  assert.equal(sample(layer).cpuMs, 17);
  assert.equal(api.readTrack(editor, track).budget, 40);
  api.cached(viewport, 8);
  assert.equal(sample(effect).cached, true);
  assert.equal(api.readTrack(editor, track).cached, true);
  assert.equal(compositor._sequence, sequence);
});

test("preview instrumentation never measures an export or publishes after a failed draw", () => {
  const { api, clock, draw, compositor, viewport, makeLayer, sample } = install();
  const layer = makeLayer({ cost: 5 });
  api.setEnabled(true);
  const calls = clock.calls;
  api.draw({ ...viewport }, 1, compositor.renderLayer, compositor, [layer]);
  assert.equal(clock.calls, calls);
  assert.equal(sample(layer), null);
  assert.throws(() => api.draw(viewport, 1, () => {
    compositor.renderLayer(layer);
    throw new Error("draw failed");
  }), /draw failed/);
  assert.equal(sample(layer), null);
  draw(layer, 2);
  assert.equal(sample(layer).cpuMs, 5);
});

test("GPU query segments add to parent totals without blocking or nesting queries", () => {
  const gpu = fakeGpu();
  const { api, draw, makeLayer, makeEffect, sample } = install(gpu);
  const pass = makeEffect(50);
  const layer = makeLayer({ cost: 70, effects: [pass] });
  api.setEnabled(true);
  draw(layer);
  assert.equal(sample(layer).cpuMs, 120);
  assert.equal(sample(pass).cpuMs, 50);
  assert.equal(sample(layer).gpuMs, null);
  assert.equal(sample(layer).gpuStatus, "pending");
  assert.equal(gpu.queries.size, 3);
  gpu.resolve();
  assert.equal(sample(pass).gpuMs, 2);
  assert.equal(sample(pass).gpuStatus, "available");
  assert.equal(sample(layer).gpuMs, 6);
  assert.equal(sample(layer).cpuMs, 120);
  assert.equal(gpu.queries.size, 0);
});

test("desired contract: CPU and GPU remain available together", () => {
  const gpu = fakeGpu({ ready: true });
  const { api, draw, makeLayer, sample } = install(gpu);
  const layer = makeLayer({ cost: 7 });
  api.setEnabled(true);
  draw(layer);
  assert.equal(sample(layer).cpuMs, 7);
  assert.equal(sample(layer).gpuMs, 2);
  assert.equal(sample(layer).gpuStatus, "available");
  assert.equal(sample(layer).gpuFrame, 0);
  assert.equal(sample(layer).gpuAge, 0);
});

test("desired contract: no GPU timer has an explicit unavailable value", () => {
  const { api, draw, makeLayer, sample } = install();
  const layer = makeLayer({ cost: 7 });
  api.setEnabled(true);
  draw(layer);
  assert.equal(sample(layer).cpuMs, 7);
  assert.equal(sample(layer).gpuMs, null);
  assert.equal(sample(layer).gpuStatus, "unavailable");
  assert.equal(sample(layer).gpuFrame, null);
});

test("desired contract: CPU is published while GPU results are pending", () => {
  const gpu = fakeGpu();
  const { api, draw, makeLayer, sample } = install(gpu);
  const layer = makeLayer({ cost: 7 });
  api.setEnabled(true);
  draw(layer);
  assert.ok(sample(layer), "CPU timing must not wait for GPU availability");
  assert.equal(sample(layer).cpuMs, 7);
  assert.equal(sample(layer).gpuMs, null);
  assert.equal(sample(layer).gpuStatus, "pending");
});

test("siblings keep their own GPU queries: scene 11, adjustment 59, effect 19", () => {
  const gpu = fakeGpu({ durations: [11, 17, 19, 23] });
  const h = install(gpu);
  const pass = h.makeEffect(5);
  const scene = h.makeLayer({ cost: 40 });
  const adjustment = h.makeLayer({ cost: 2, effects: [pass] });
  h.api.setEnabled(true);
  h.api.draw(h.viewport, 0, function () { this.renderLayer(scene); this.renderLayer(adjustment); },
    h.compositor, []);
  assert.equal(h.sample(scene).gpuMs, null);
  gpu.resolve();
  assert.equal(h.sample(scene).gpuMs, 11);
  assert.equal(h.sample(adjustment).gpuMs, 59);
  assert.equal(h.sample(pass).gpuMs, 19);
  assert.equal(h.sample(scene).cpuMs, 40);
  assert.equal(h.sample(adjustment).cpuMs, 7);
  assert.equal(h.sample(pass).cpuMs, 5);
  assert.equal(h.sample(adjustment).gpuStatus, "available");
});

test("a fifth frame publishes CPU and keeps four pending GPU frames useful", () => {
  const gpu = fakeGpu();
  const { api, draw, makeLayer, sample } = install(gpu);
  const layer = makeLayer({ cost: 7 });
  api.setEnabled(true);
  for (let i = 0; i < 4; i++) draw(layer, i);
  assert.equal(gpu.queries.size, 4);
  assert.equal(sample(layer).gpuStatus, "pending");
  draw(layer, 4);
  assert.equal(sample(layer).cpuFrame, 4);
  assert.equal(sample(layer).cpuMs, 7);
  assert.equal(sample(layer).gpuMs, null);
  assert.equal(sample(layer).gpuStatus, "busy");
  assert.equal(gpu.queries.size, 4);
  gpu.resolve();
  assert.equal(sample(layer).cpuFrame, 4);
  assert.equal(sample(layer).gpuMs, 2);
  assert.equal(sample(layer).gpuFrame, 3);
  assert.equal(sample(layer).gpuAge, 1);
  assert.equal(gpu.queries.size, 0);
});

test("older GPU frames resolved late never replace a newer completed sample", () => {
  const gpu = fakeGpu({ durations: [11, 13, 17, 19] });
  const { api, draw, makeLayer, sample } = install(gpu);
  const layer = makeLayer({ cost: 7 });
  api.setEnabled(true);
  for (let i = 0; i < 4; i++) draw(layer, i);
  gpu.resolveOnly([2, 3]);
  assert.equal(sample(layer).gpuFrame, 3);
  assert.equal(sample(layer).gpuMs, 17.5);
  gpu.resolveOnly([0, 1]);
  assert.equal(sample(layer).gpuFrame, 3);
  assert.equal(sample(layer).gpuMs, 17.5);
  assert.equal(sample(layer).cpuFrame, 3);
  assert.equal(gpu.queries.size, 0);
});

test("a looped sequence accepts new GPU samples after the frame number wraps", () => {
  const gpu = fakeGpu();
  const h = install(gpu);
  const layer = h.makeLayer({ cost: 2 });
  h.api.setEnabled(true);
  h.draw(layer, 9);
  gpu.resolve();
  assert.equal(h.sample(layer).gpuFrame, 9);
  h.draw(layer, 0);
  gpu.resolve();
  assert.equal(h.sample(layer).gpuFrame, 0);
  assert.equal(h.sample(layer).gpuMs, 2);
});

test("no metric crosses a project, sequence or active clip boundary", () => {
  const gpu = fakeGpu();
  const h = install(gpu);
  const layer = h.makeLayer({ cost: 7 });
  h.api.setEnabled(true);
  h.draw(layer, 0);
  gpu.resolve();
  assert.equal(h.sample(layer).gpuMs, 2);

  const next = { properties: { rate: { get: () => 25 } }, videoTracks: [] };
  h.compositor._sequence = next;
  h.editor.sequence = next;
  h.draw(layer, 1);
  assert.equal(h.sample(layer).cpuMs, 7);
  assert.equal(h.sample(layer).gpuMs, null);
  assert.equal(h.sample(layer).gpuFrame, null);
  gpu.resolve();
  assert.equal(h.sample(layer).gpuMs, 2);
  assert.equal(h.sample(layer).gpuFrame, 1);

  h.editor.project = {};
  h.draw(layer, 2);
  assert.equal(h.sample(layer).cpuMs, 7);
  assert.equal(h.sample(layer).cpuFrame, 2);
  assert.equal(h.sample(layer).gpuMs, null);
  assert.equal(h.sample(layer).gpuFrame, null);
});

test("a track row pairs CPU and GPU only for the same active layer", () => {
  const gpu = fakeGpu();
  const h = install(gpu);
  const first = h.makeLayer({ cost: 1 });
  const second = h.makeLayer({ cost: 2 });
  let current = first;
  const track = { getCurrentClip: () => ({ object: current }) };
  h.sequence.videoTracks = [track];
  h.api.setEnabled(true);
  h.draw(first, 0);
  gpu.resolve();
  assert.equal(h.api.readTrack(h.editor, track).gpuMs, 2);
  current = second;
  h.draw(second, 1);
  const value = h.api.readTrack(h.editor, track);
  assert.equal(value.cpuMs, 2);
  assert.equal(value.gpuMs, null);
  assert.equal(value.gpuFrame, null);
  assert.equal(value.cpuFrame, 1);
});

test("GPU failures report an explicit reason and never a numeric sample", () => {
  let gpu = fakeGpu();
  const h = install(gpu);
  h.api.setEnabled(true);
  const layer = h.makeLayer({ cost: 5 });
  h.draw(layer);
  gpu.resolve({ disjoint: true });
  assert.equal(h.sample(layer).gpuMs, null);
  assert.equal(h.sample(layer).gpuStatus, "disjoint");
  assert.equal(h.sample(layer).cpuMs, 5);

  const lost = install(gpu = fakeGpu());
  lost.api.setEnabled(true);
  const lostLayer = lost.makeLayer({ cost: 6 });
  lost.draw(lostLayer);
  gpu.lose();
  gpu.resolve();
  assert.equal(lost.sample(lostLayer).gpuMs, null);
  assert.equal(lost.sample(lostLayer).gpuStatus, "disjoint");

  const busy = install(gpu = fakeGpu());
  busy.api.setEnabled(true);
  const release = gpu.hold();
  const busyLayer = busy.makeLayer({ cost: 3 });
  busy.draw(busyLayer);
  release();
  assert.equal(busy.sample(busyLayer).gpuMs, null);
  assert.equal(busy.sample(busyLayer).gpuStatus, "busy");

  const limited = install(gpu = fakeGpu({ ready: true }));
  limited.api.setEnabled(true);
  const effects = Array.from({ length: 200 }, () => limited.makeEffect(0));
  const limitedLayer = limited.makeLayer({ cost: 1, effects });
  limited.draw(limitedLayer);
  assert.equal(limited.sample(limitedLayer).gpuMs, null);
  assert.equal(limited.sample(limitedLayer).gpuStatus, "limit");
  assert.equal(gpu.queries.size, 0);

  const timed = install(gpu = fakeGpu());
  timed.api.setEnabled(true);
  const slowLayer = timed.makeLayer({ cost: 4 });
  timed.draw(slowLayer);
  timed.clock.time = 4000;
  gpu.flush();
  assert.equal(timed.sample(slowLayer).gpuMs, null);
  assert.equal(timed.sample(slowLayer).gpuStatus, "timeout");
  assert.equal(gpu.queries.size, 0);

  const badGpu = fakeGpu({ invalid: true });
  const bad = install(badGpu);
  bad.api.setEnabled(true);
  const badLayer = bad.makeLayer({ cost: 2 });
  bad.draw(badLayer);
  badGpu.resolve();
  assert.equal(bad.sample(badLayer).gpuMs, null);
  assert.equal(bad.sample(badLayer).gpuStatus, "disjoint");
});

test("CPU and GPU smooth independently and reset across cached or incompatible samples", () => {
  const gpu = fakeGpu({ ready: true, durations: [10, 2, 4] });
  const h = install(gpu);
  const layer = h.makeLayer({ cost: 10 });
  h.api.setEnabled(true);
  h.draw(layer, 0);
  assert.equal(h.sample(layer).cpuMs, 10);
  assert.equal(h.sample(layer).gpuMs, 10);
  layer.cost = 30;
  h.draw(layer, 1);
  assert.equal(h.sample(layer).cpuMs, 15);
  assert.equal(h.sample(layer).gpuMs, 8);

  h.api.cached(h.viewport, 1);
  assert.equal(h.sample(layer).cached, true);
  h.draw(layer, 2);
  assert.equal(h.sample(layer).cpuMs, 30);
  assert.equal(h.sample(layer).gpuMs, 4);
});

test("a sequence change restarts CPU smoothing", () => {
  const { api, draw, makeLayer, sample, compositor, editor } = install();
  const layer = makeLayer({ cost: 10 });
  api.setEnabled(true);
  draw(layer, 0);
  assert.equal(sample(layer).cpuMs, 10);
  layer.cost = 30;
  draw(layer, 1);
  assert.equal(sample(layer).cpuMs, 15);
  const next = { properties: { rate: { get: () => 25 } } };
  compositor._sequence = next;
  editor.sequence = next;
  draw(layer, 2);
  assert.equal(sample(layer).cpuMs, 30);
});

test("disjoint GPU results and hiding release their queries", () => {
  const gpu = fakeGpu();
  const { api, draw, makeLayer } = install(gpu);
  api.setEnabled(true);
  draw(makeLayer({ cost: 7 }));
  assert.equal(gpu.queries.size, 1);
  assert.equal(gpu.callbacks.size, 1);
  api.setEnabled(false);
  assert.equal(gpu.queries.size, 0);
  assert.equal(gpu.callbacks.size, 0);
});

test("WebGL2 adapter uses core query objects and converts nanoseconds", () => {
  let active = null;
  let deleted = false;
  const calls = [];
  const ext = { TIME_ELAPSED_EXT: 10, GPU_DISJOINT_EXT: 11 };
  const gl = {
    CURRENT_QUERY: 12, QUERY_RESULT_AVAILABLE: 13, QUERY_RESULT: 14,
    getExtension(name) { calls.push(name); return name === "EXT_disjoint_timer_query_webgl2" ? ext : null; },
    getQuery: () => active,
    createQuery: () => ({}),
    beginQuery(target, query) { assert.equal(target, 10); active = query; },
    endQuery(target) { assert.equal(target, 10); active = null; },
    getParameter: () => false,
    getQueryParameter(_query, parameter) { return parameter === 13 ? true : 9e6; },
    deleteQuery() { deleted = true; },
  };
  const h = install({ gl });
  const timer = h.window.ZoidiumRenderTimeGpu.create(gl);
  timer.check();
  const query = timer.begin();
  assert.equal(timer.begin(), null);
  assert.equal(timer.active(), true);
  timer.end();
  assert.equal(timer.ready(query), true);
  assert.equal(timer.milliseconds(query), 9);
  timer.remove(query);
  assert.equal(deleted, true);
  assert.equal(calls[0], "EXT_disjoint_timer_query_webgl2");
});
