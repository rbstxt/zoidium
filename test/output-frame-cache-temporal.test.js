"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { harness, flush } = require("./helpers/output-frame-harness.js");
const { host } = require("./helpers/temporal-sampler-host.cjs");

function temporalHost() {
  const h = host(false);
  const { root, viewport, sequence, sandbox, PZ } = h;
  const presented = [], copied = [], timers = new Map();
  let nextTimer = 0, now = 0;
  const renderSequence = root.renderSequence;
  root.renderSequence = function (frame) {
    renderSequence.call(this, frame);
    viewport.lastFrame = frame;
    const pixel = frame > 30 ? h.owner.objects[0].frame : frame;
    presented.push([frame, pixel]);
    this.renderer.pixel = pixel;
  };
  Object.assign(sandbox, {
    document: { fonts: { status: "loaded", ready: Promise.resolve() }, addEventListener() {}, removeEventListener() {} },
    localStorage: { getItem: () => null }, AbortController, performance: { now: () => now },
    setTimeout(fn) { timers.set(++nextTimer, fn); return nextTimer; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener() {}, removeEventListener() {},
  });
  const observable = () => {
    const watchers = new Set();
    return { watch(fn) { watchers.add(fn); }, unwatch(fn) { watchers.delete(fn); },
      update() { for (const fn of watchers) fn(); } };
  };
  sequence.length = 110;
  sequence.videoSchedules = [];
  sequence.properties.resolution.onChanged = observable();
  viewport.editor.project = { sequence, assets: { list: {} }, ui: { onChanged: observable() },
    toJSON() { return { sequence: this.sequence }; } };
  viewport.editor.onProjectChanged = observable();
  viewport.options = { widget2dObjects: [] };
  viewport.renderer = root.renderer;
  viewport.renderer.shadowMap = {};
  viewport.renderer.setRenderTarget = () => {};
  viewport.renderer.setTexture2D = texture => { viewport.renderer.boundTexture = texture; };
  const gl = viewport.renderer.context = { drawingBufferWidth: 80, drawingBufferHeight: 40,
    canvas: { addEventListener() {}, removeEventListener() {} }, isContextLost: () => false,
    getContextAttributes: () => ({ alpha: false }), NO_ERROR: 0,
    getError() { const error = this.error || 0; this.error = 0; return error; },
    copyTexSubImage2D() {
      const renderer = viewport.renderer;
      renderer.boundTexture.pixel = renderer.pixel;
      copied.push([viewport.lastFrame, renderer.boundTexture.pixel]);
      this.error = this.copyError;
      this.copyError = 0;
    } };
  const { playback } = viewport.editor;
  Object.assign(playback, { speed: 0, onSpeedChanged: observable() });
  PZ.zoidium.getDebugPlugins = () => [];
  for (const name of ["output-frame-store", "edit-signals", "output-frame-capture", "output-frame-validation",
    "output-frame-preparation", "output-frame-cache"]) {
    const file = path.join(__dirname, "../plugins/core", name + ".js");
    vm.runInContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  }
  const api = sandbox.ZoidiumFrameCache;
  api.debug.prefetchDisabled = true;
  async function idle() {
    for (let i = 0; i < 8; i++) {
      for (const [id, fn] of timers) {
        timers.delete(id);
        now += 1600;
        fn();
        break;
      }
      await flush();
    }
  }
  h.effect._zoidiumFrameSampler.getRequest = (_effect, local) => local > 20 ? { count: 1, offsetFrames: -1 } : null;
  return { ...h, api, idle, timers, presented, copied, playback, gl };
}

for (const staysPending of [false, true]) {
  test("the temporal viewport draws each playback tick when paused cache preparation " +
    (staysPending ? "never settles" : "settles"), async t => {
    const h = temporalHost();
    t.after(() => h.api.dispose());
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const starts = [];
    h.owner.objects = [{ async prepare(local, context) {
      starts.push([local, context.signal ? "cache" : "live"]);
      if (local === 20) await gate;
      this.frame = local;
    } }];
    h.viewport._render(); await flush(); await h.idle();
    assert.deepEqual(starts, [[20, "cache"]]);

    const beforePlayback = h.presented.length;
    h.playback.speed = 1;
    h.playback.onSpeedChanged.update();
    if (!staysPending) { release(); await flush(); }
    const expected = [[31, 21], [32, 22], [33, 23], [34, 24]];
    for (const [frame, pixel] of expected) {
      h.playback.currentFrame = frame;
      h.viewport._render(); await flush();
      assert.deepEqual(h.presented.at(-1), [frame, pixel]);
    }
    await h.idle();
    assert.deepEqual(h.presented.slice(beforePlayback), expected);
    assert.deepEqual(starts.slice(1), expected.map(([, pixel]) => [pixel, "live"]));
    assert.deepEqual(h.copied, staysPending ? [] : expected);
    assert.deepEqual(Array.from(h.api.ranges(h.viewport), range => Array.from(range)), staysPending ? [] : [[31, 35]]);
  });
}

test("a temporal completion that overlapped a paused writer skips capture", async t => {
  const h = temporalHost();
  t.after(() => h.api.dispose());
  let releaseWriter, releaseLive;
  const writer = new Promise(resolve => { releaseWriter = resolve; });
  const live = new Promise(resolve => { releaseLive = resolve; });
  h.owner.objects = [{ async prepare(local) {
    if (local === 20) await writer;
    if (local === 21) await live;
    this.frame = local;
  } }];
  h.viewport._render(); await flush(); await h.idle();
  h.playback.currentFrame = 31;
  h.playback.speed = 1;
  h.playback.onSpeedChanged.update();
  h.viewport._render(); await flush();
  releaseWriter(); await flush();
  releaseLive(); await flush();
  assert.deepEqual(h.presented.at(-1), [31, 21]);
  assert.deepEqual(h.copied, []);

  h.playback.currentFrame = 32;
  h.viewport._render(); await flush(); await h.idle();
  assert.deepEqual(h.presented.at(-1), [32, 22]);
  assert.deepEqual(h.copied, [[32, 22]]);
  assert.equal(h.api.debug.stores, 1);
});

test("a temporal live draw stays uncached when its worker did not prepare every visible object", async t => {
  const h = temporalHost();
  t.after(() => h.api.dispose());
  h.owner.objects = [{ prepare(local) { this.frame = local; } }];
  let otherPreparations = 0;
  const layer = new h.PZ.layer();
  layer.objects = [{ prepare() { otherPreparations++; } }];
  h.sequence.videoTracks.unshift({ enabled: true, getCurrentClip: () => ({ start: 10, length: 100, object: layer }) });
  h.viewport._render(); await flush();
  h.playback.speed = 1;
  h.playback.currentFrame = 31;
  h.viewport._render(); await flush(); await h.idle();
  assert.deepEqual(h.presented.at(-1), [31, 21]);
  assert.equal(otherPreparations, 0);
  assert.equal(h.api.debug.rejects.ready, 1);
  assert.deepEqual(h.copied, []);
  assert.equal(h.api.debug.stores, 0);
});

test("a paused temporal draw retries a failed copy using the worker's completed preparation", async t => {
  const h = temporalHost();
  t.after(() => h.api.dispose());
  const starts = [];
  h.owner.objects = [{ prepare(local, context) {
    starts.push([local, context.signal ? "cache" : "live"]);
    this.frame = local;
  } }];
  h.playback.currentFrame = 31;
  h.gl.copyError = 1282;
  h.viewport._render(); await flush(); await h.idle();
  assert.deepEqual(starts, [[21, "live"]]);
  assert.deepEqual(h.copied, [[31, 21], [31, 21]]);
  assert.equal(h.api.debug.stores, 1);
  assert.equal(h.timers.size, 0);
});

test("a pending paused writer cannot stop native playback or store its pixels", async t => {
  const h = harness();
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  const starts = [];
  h.project.sequence.object.objects.push({ prepare(frame) {
    starts.push(frame);
    return new Promise(() => {});
  } });
  h.viewport.renderPixel = frame => frame * 17;
  h.viewport._render(); await flush(); await h.idle();
  assert.deepEqual(starts, [0]);
  h.api.clear();

  const playback = h.viewport.editor.playback;
  playback.speed = 1;
  playback.onSpeedChanged.update();
  for (const frame of [1, 2, 3]) {
    playback.currentFrame = frame;
    h.viewport._render(); await flush();
    assert.equal(h.viewport.lastFrame, frame);
    assert.equal(h.viewport.renderer.pixel, frame * 17);
  }
  playback.speed = 0;
  playback.onSpeedChanged.update();
  await h.idle();
  assert.deepEqual(starts, [0]);
  assert.equal(h.api.debug.stores, 0);
  assert.equal(h.timers.size + h.checks.size, 0);
});
