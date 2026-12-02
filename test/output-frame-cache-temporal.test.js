"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { harness, flush } = require("./helpers/output-frame-harness.js");
const { host } = require("./helpers/temporal-sampler-host.cjs");
const { deferred, host: nativeHost } = require("./helpers/editor-identity-host.cjs");
const nativeCache = process.env.ZOIDIUM_RESOURCE_DIR || path.join(__dirname, "../.zoidium-resources");
const hasNative = ["three.r91.min.js", "core-1.0.102.js", "ui-1.0.72.js"]
  .every(file => fs.existsSync(path.join(nativeCache, file)));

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

for (const [playing, video] of [[false, false], [true, false], [true, true]]) {
  test("a late paused writer cannot change the temporal draw during " +
    (video ? "playback with video" : playing ? "playback" : "a paused seek"), async t => {
    const h = temporalHost();
    t.after(() => h.api.dispose());
    const writer = deferred(), effect = deferred();
    h.owner.objects = [{ frame: 20, async prepare(local) {
      if (local === 20) await writer.promise;
      this.frame = local;
    } }];
    h.effect.prepare = async local => { if (local === 21) await effect.promise; };
    if (video) {
      const schedule = new h.PZ.schedule(0);
      schedule.items = [{ start: 10, length: 100, clip: h.ownerClip, media: { url: "video" } }];
      schedule.update(30);
      h.sequence.videoSchedules.push(schedule);
    }

    h.viewport._render(); await flush(); await h.idle();
    const before = h.presented.length;
    if (playing) {
      h.playback.speed = 1;
      h.playback.onSpeedChanged.update();
    }
    h.playback.currentFrame = 31;
    h.viewport._render(); await flush();
    assert.equal(h.owner.objects[0].frame, 21);
    writer.resolve(); await flush();
    effect.resolve(); await flush();

    assert.deepEqual(h.presented.slice(before), [[31, 21]]);
    assert.deepEqual(h.copied, playing ? [[31, 21]] : []);
  });
}

test("rewinding after a failed temporal worker does not store the stale draw", async t => {
  const h = temporalHost();
  t.after(() => h.api.dispose());
  t.mock.method(console, "error", () => {});
  const calls = [];
  h.owner.objects = [{ frame: 20, prepare(local) { calls.push(local); this.frame = local; } }];
  h.effect._zoidiumFrameSampler.getRequest = () => ({ count: 1, offsetFrames: -1 });
  h.effect.prepare = async local => { if (local === 22) throw new Error("simulated preparation failure"); };
  h.playback.currentFrame = 31;
  h.gl.copyError = 1282;
  h.viewport._render(); await flush();
  h.playback.currentFrame = 32;
  h.viewport._render(); await flush();
  assert.equal(h.owner.objects[0].frame, 22);
  h.playback.currentFrame = 31;
  h.viewport._render(); await flush(); await h.idle();

  assert.deepEqual(calls, [21, 22, 21]);
  assert.deepEqual(h.presented, [[31, 21], [31, 22]], "match the live draws on dev");
  assert.deepEqual(h.copied, []);
  assert.equal(h.api.debug.stores, 0);
});

test("native CM3 cameras retain playback frames on live misses", {
  skip: !hasNative && "the CM3 resource cache is not staged",
}, async t => {
  const h = harness();
  t.after(() => h.api.dispose());
  const { PZ } = nativeHost();
  const camera = new PZ.object3d.camera();
  assert.equal(camera.prepare, PZ.object3d.prototype.prepare);
  assert.equal(camera.prepare(), undefined);
  h.project.sequence.object.objects.push(camera);
  h.viewport.renderPixel = frame => frame * 17;
  h.api.debug.prefetchDisabled = true;

  h.viewport._render(); await flush();
  const { playback } = h.viewport.editor;
  playback.speed = 1;
  playback.onSpeedChanged.update();
  for (const frame of [1, 2, 3]) {
    playback.currentFrame = frame;
    h.viewport._render(); await flush();
    assert.equal(h.viewport.renderer.pixel, frame * 17);
  }
  assert.deepEqual(Array.from(h.api.ranges(h.viewport), range => Array.from(range)), [[1, 4]]);
  playback.currentFrame = 2;
  h.viewport._render();
  assert.equal(h.viewport.__zoidiumCachedFrame, true);
  assert.equal(h.viewport.renderer.pixel, 34);
  assert.equal(h.counts.copies, 3);
});
