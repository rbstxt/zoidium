"use strict";

// Player+ preview helpers: timers that stall or run backwards, missing hosts,
// size limits, and repeated disposal.

const assert = require("node:assert/strict");
const test = require("node:test");

const meter = require("../plugins/player-plus/fps-meter.js");
const adaptive = require("../plugins/player-plus/adaptive-quality.js");
const preview = require("../plugins/player-plus/preview-quality.js");
const { createTransparencyGrid } = require("../plugins/player-plus/transparency-grid.js");
const { createToolbarLayout } = require("../plugins/player-plus/toolbar-layout.js");

const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };

test("the FPS tracker ignores unusable input and repeated frames", () => {
  const tracker = meter.createTracker();
  for (const args of [[NaN, 1, 30], [0, NaN, 30], [0, undefined, 30], [0, 1, 0], [0, 1, -30], [0, 1, NaN]]) {
    assert.equal(tracker.sample(...args), null);
  }
  for (let i = 0; i < 10; i++) assert.equal(tracker.sample(i * 33, 5, 30), null, "a still frame has no rate");
});

test("the FPS tracker never reports an infinite or negative rate", () => {
  const tracker = meter.createTracker();
  let frame = 0;
  for (const now of [100, 100, 100, 100, 50, 0, -10, 5000, 5000, 5001, 9e9, 9e9]) {
    const result = tracker.sample(now, frame++, 30);
    if (result) assert.ok(Number.isFinite(result.fps) && result.fps > 0, String(now));
  }
});

function meterHost() {
  const elements = [];
  let time = 0;
  const win = { localStorage: blocked, performance: { now: () => (time += 100) },
    document: { body: { appendChild: element => elements.push(element) },
      createElement: () => ({ style: {}, removed: 0, remove() { this.removed++; } }) } };
  const viewport = { canvas: { getBoundingClientRect: () => ({ left: 1, top: 2 }) }, lastFrame: 0,
    editor: { playback: { speed: 1, frameRate: 30 } } };
  viewport.editor.mainViewport = viewport;
  return { win, viewport, elements, play(instance, count = 8) {
    for (let i = 0; i < count; i++) { viewport.lastFrame++; instance.sample(viewport); }
  } };
}

test("the FPS meter works without storage, hides on pause and is removed once", () => {
  const { win, viewport, elements, play } = meterHost();
  const instance = meter.createMeter(win);
  assert.equal(instance.enabled, false);
  play(instance);
  assert.equal(elements.length, 0, "a disabled meter adds nothing to the page");
  instance.setEnabled(true);
  play(instance);
  assert.equal(elements.length, 1);
  assert.equal(elements[0].hidden, false);
  viewport.editor.playback.speed = 0;
  instance.sample(viewport);
  assert.equal(elements[0].hidden, true);
  instance.dispose();
  instance.dispose();
  assert.equal(elements[0].removed, 1);
});

test("the FPS meter ignores detached and secondary viewports", () => {
  const { win, viewport, elements } = meterHost(), instance = meter.createMeter(win);
  instance.setEnabled(true);
  for (const other of [{}, { editor: null }, { editor: {} }, { editor: { mainViewport: viewport } }]) {
    for (let i = 0; i < 8; i++) assert.doesNotThrow(() => instance.sample(Object.assign(other, { lastFrame: i })));
  }
  assert.equal(elements.length, 0);
});

test("adaptive quality stays between the chosen quality and the limit for any timing", () => {
  for (const chosen of adaptive.LEVELS) for (const limit of ["auto", "0.5", "0.25", "0.125", "bad", undefined]) {
    const controller = adaptive.createController(), floor = Math.min(chosen, Number(limit) || 0.125);
    let now = 0;
    for (let i = 0; i < 400; i++) {
      now += [400, 0, -50, 16, 1e6][i % 5];
      const value = controller.tick(now, { enabled: true, playing: true, chosen, limit, fps: [NaN, 0, 60][i % 3] });
      assert.ok(adaptive.LEVELS.includes(value) && value <= chosen && value >= floor, `${chosen} ${limit} ${value}`);
    }
    assert.equal(controller.tick(now, { enabled: true, playing: false, chosen, limit, fps: 30 }), chosen);
  }
});

test("changing the chosen quality or the limit takes effect on the next frame", () => {
  const controller = adaptive.createController();
  const tick = (now, chosen, limit) =>
    controller.tick(now, { enabled: true, playing: true, chosen, limit, fps: 30 });
  for (let i = 0; i < 200; i++) tick(i * 200, 1, "0.125");
  assert.equal(tick(40000, 1, "0.125"), 0.125);
  assert.equal(tick(40001, 1, "0.5"), 0.5);
  assert.equal(tick(40002, 0.25, "0.5"), 0.25, "the chosen quality wins over a higher limit");
});

const sized = (resolution, renderer) => ({ renderer,
  editor: { project: { sequence: { properties: { resolution: { get: () => resolution } } } } } });

test("Exact effects stop one pixel above each limit", () => {
  const limit = preview.EXACT_MAX_EDGE;
  assert.equal(preview.exactSupport(sized([limit, limit])).available, true);
  assert.equal(preview.exactSupport(sized([limit + 1, 1])).available, false);
  assert.equal(preview.exactSupport(sized([1, limit + 1])).available, false);
  const gpu = { context: { MAX_TEXTURE_SIZE: 1, getParameter: () => 2048 } };
  assert.equal(preview.exactSupport(sized([2048, 2048], gpu)).available, true);
  assert.equal(preview.exactSupport(sized([2049, 10], gpu)).available, false);
  assert.equal(preview.exactActive(sized([64, 64]), true, 1), false, "full quality is already exact");
  assert.equal(preview.exactActive({ ...sized([64, 64]), renderMode: 1 }, true, 0.5), false);
});

test("unusable resolutions and lost GPU contexts are handled", () => {
  for (const value of [null, [], [100], [0, 100], [NaN, 100], [-5, 100], ["x", 1], [0.4, 100]]) {
    assert.equal(preview.resolutionOf(sized(value)), null, JSON.stringify(value));
    assert.equal(preview.exactSupport(sized(value)).available, false);
  }
  assert.deepEqual(preview.resolutionOf(sized(["1280", "720"])), [1280, 720]);
  for (const viewport of [null, undefined, {}, { editor: { project: null } }]) {
    assert.equal(preview.resolutionOf(viewport), null);
    assert.equal(preview.previewSize(viewport, 1, 1), null);
  }
  let size = 0;
  const context = { MAX_TEXTURE_SIZE: 1, getParameter() { if (!size) throw new Error("lost"); return size; } };
  const viewport = sized([8, 8], { context });
  assert.equal(preview.maxTextureSize(viewport), 0);
  size = 4096;
  assert.equal(preview.maxTextureSize(viewport), 4096, "a failed read is not cached");
});

test("the preview buffer is at least one pixel and ignores a hidden canvas", () => {
  const canvas = { style: { width: "3px", height: "1px" }, clientWidth: 900, clientHeight: 900 };
  assert.deepEqual(preview.previewSize({ canvas }, 0.125, 0), { width: 1, height: 1 });
  assert.deepEqual(preview.previewSize({ canvas: { clientWidth: 10, clientHeight: 5 } }, 1, 2),
    { width: 20, height: 10 });
  assert.equal(preview.previewSize({ canvas: { style: {}, clientWidth: 0, clientHeight: 5 } }, 1, 1), null);
});

test("repeated upscale changes restore the first canvas style", () => {
  const viewport = { canvas: { style: { imageRendering: "crisp-edges" } } };
  for (const value of ["sharp", "sharp", "smooth", "smooth"]) preview.applyUpscale(viewport, value);
  assert.equal(viewport.canvas.style.imageRendering, "crisp-edges");
  preview.applyUpscale(viewport, "sharp");
  viewport.canvas = null;
  assert.doesNotThrow(() => preview.restoreUpscale(viewport));
  assert.deepEqual(Object.keys(viewport), ["canvas"]);
  for (const missing of [null, {}, { canvas: {} }]) assert.doesNotThrow(() => preview.applyUpscale(missing, "sharp"));
});

test("the transparency grid draws normally without a host and disposes repeatedly", () => {
  const grid = createTransparencyGrid({ localStorage: blocked });
  assert.equal(grid.enabled, false);
  grid.toggle();
  assert.equal(grid.enabled, true, "the choice holds for the session");
  assert.equal(grid.draw({}, () => "drawn"), "drawn");
  grid.dispose();
  grid.dispose();
});

test("toolbar observers are released once and centering needs a connected toolbar", () => {
  const live = new Set(), frames = [];
  class Observer { observe() { live.add(this); } disconnect() { live.delete(this); } }
  const state = { layoutObservers: [], layoutFrame: 0, toolbar: null, window: { Node: {}, MutationObserver: Observer,
    ResizeObserver: Observer, requestAnimationFrame: run => frames.push(run), cancelAnimationFrame() {} } };
  const layout = createToolbarLayout(state);
  layout.watchToolbarLayout({});
  layout.watchToolbarLayout({});
  assert.equal(live.size, 2, "a second watch replaces the first");
  for (const toolbar of [null, { isConnected: false }, { isConnected: true, children: [] }]) {
    state.toolbar = toolbar;
    assert.doesNotThrow(frames[0]);
  }
  layout.unwatchToolbarLayout();
  layout.unwatchToolbarLayout();
  assert.equal(live.size, 0);
  assert.equal(state.layoutFrame, 0);
});
