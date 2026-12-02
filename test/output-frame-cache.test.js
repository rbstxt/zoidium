"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

const { harness, flush } = require("./helpers/output-frame-harness.js");

test("stale approvals keep every preview live and explain why", async () => {
  const h = harness({ stale: true });
  await h.warm();
  h.viewport._render();
  assert.equal(h.counts.live, 7);
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.counts.allocated, 0);
  assert.equal(h.api.usage().reason, "Preview cache approvals are stale for this build");
  h.api.dispose();
});

test("a miss draws live exactly once; a complete draw is stored and then replayed", async () => {
  const h = harness();
  h.viewport._render();
  assert.equal(h.counts.live, 1);
  assert.equal(h.api.debug.entries, 0, "readiness has not settled yet");
  assert.match(h.api.usage().reason, /scene resources/);
  await h.warm();
  assert.equal(h.api.debug.entries, 1);
  const live = h.counts.live;
  h.viewport._render();
  assert.equal(h.counts.live, live, "a hit skips the live draw");
  assert.equal(h.counts.display, 1);
  assert.equal(h.viewport.lastFrame, 0);
  assert.equal(h.api.usage().reason, null);
  h.api.dispose();
});

test("a transparency grid draw bypasses cache hits and both capture paths", async () => {
  const h = harness();
  await h.warm();
  h.viewport.__zoidiumLivePreviewGrid = () => {};
  const live = h.counts.live;
  const entries = h.api.debug.entries;
  const stores = h.api.debug.stores;
  const hits = h.api.debug.hits;
  h.viewport._render();
  assert.equal(h.counts.live, live + 1);
  assert.equal(h.api.debug.hits, hits);
  h.api.capturePreview(h.viewport, 1);
  await flush();
  assert.equal(h.api.debug.entries, entries);
  assert.equal(h.api.debug.stores, stores);
  delete h.viewport.__zoidiumLivePreviewGrid;
  h.viewport._render();
  assert.equal(h.api.debug.hits, hits + 1);
  h.api.dispose();
});

test("hits outside the post-signal window never serialize the project", async () => {
  const h = harness();
  await h.warm(); h.cool(); h.viewport._render();
  const serialized = h.counts.serialized;
  for (let i = 0; i < 20; i++) h.viewport._render();
  assert.equal(h.counts.serialized, serialized);
  assert.equal(h.api.debug.hits >= 20, true);
  h.api.dispose();
});

test("an open composition cannot reuse a memoized Main cache key", async t => {
  const h = harness({ prefetch: true });
  const original = global.PZ;
  t.after(() => { h.api.dispose(); global.PZ = original; });
  global.PZ = h.PZ;
  let editing = false;
  h.PZ.precomp = { isEditing: project => project === h.project && editing };
  await h.warm();
  h.cool();
  h.viewport._render();
  const hits = h.api.debug.hits, live = h.counts.live, stores = h.api.debug.stores;
  assert.ok(hits);

  editing = true;
  h.viewport._render();
  assert.equal(h.counts.live, live + 1);
  assert.equal(h.api.debug.hits, hits);
  assert.equal(h.api.debug.entries, 0);
  assert.match(h.api.usage().reason, /Precomp\+ composition is open/);
  for (const [id, tick] of h.timers) {
    h.timers.delete(id);
    tick();
  }
  await flush();
  assert.equal(h.api.debug.stores, stores);
  assert.equal(h.api.debug.prefetched, 0);
  assert.equal(h.counts.privateFrames, undefined);

  editing = false;
  await h.warm();
  h.viewport._render();
  assert.ok(h.api.debug.hits > hits);
});

for (const [name, signal] of [
  ["an input event", h => h.events.get("pointerdown")({ type: "pointerdown" })],
  ["a history operation", h => { h.history.startOperation(); h.history.finishOperation(); }],
  ["undo", h => h.history.undo()],
  ["project change notifications", h => h.project.ui.onChanged.update()],
]) {
  test(name + " revalidates the full key, and a changed project drops its frames", async () => {
    const h = harness();
    await h.warm(); h.cool(); h.viewport._render();
    h.project.sequence.value = 1; // An edit that only the serialization sees.
    signal(h);
    const live = h.counts.live;
    h.viewport._render();
    assert.equal(h.counts.live, live + 1, "the changed project renders live");
    assert.equal(h.api.debug.entries, 0);
    h.api.dispose();
  });
}

test("pointer movement without a pressed button is not an edit signal", async () => {
  const h = harness();
  await h.warm(); h.cool(); h.viewport._render();
  const serialized = h.counts.serialized;
  h.events.get("pointermove")({ type: "pointermove", buttons: 0 });
  h.viewport._render();
  assert.equal(h.counts.serialized, serialized);
  h.events.get("pointermove")({ type: "pointermove", buttons: 1 });
  h.viewport._render();
  assert.equal(h.counts.serialized > serialized, true);
  h.api.dispose();
});

test("touch() forwards a programmatic write to the shared edit epoch", async () => {
  const h = harness();
  await h.warm(); h.cool(); h.viewport._render();
  const epoch = h.editSignals.epoch;
  h.project.sequence.value = 3; // A write with no input event or history entry.
  h.api.touch("layer-input-source");
  assert.equal(h.editSignals.epoch, epoch + 1);
  assert.equal(h.editSignals.lastSignalAt, h.clock.now);
  const live = h.counts.live;
  h.viewport._render();
  assert.equal(h.counts.live, live + 1, "the changed project renders live");
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.api.debug.signals["api.layer-input-source"], 1);
  h.api.dispose();
});

test("a compositor size change invalidates retained preview frames", async () => {
  const h = harness();
  await h.warm(); h.cool(); h.viewport._render();
  assert.equal(h.api.debug.hits >= 1, true);
  h.viewport.compositor.readBuffer = { width: 8, height: 4 };
  const live = h.counts.live;
  h.viewport._render();
  assert.equal(h.counts.live, live + 1, "a sequence-sized compositor cannot reuse reduced frames");
  assert.equal(h.api.debug.entries, 0);
  h.api.dispose();
});

test("Exact effects bypass retained frames and the prefetch paths", async () => {
  const h = harness();
  await h.warm(); h.cool(); h.viewport._render();
  const entries = h.api.debug.entries, live = h.counts.live, hits = h.api.debug.hits;
  assert.equal(entries, 1);
  h.viewport.__zoidiumPlayerPlusExactEffects = true;
  h.viewport._render();
  assert.equal(h.counts.live, live + 1, "Exact frames draw live");
  assert.equal(h.api.debug.hits, hits, "and never replay a retained frame");
  h.api.capturePreview(h.viewport, 0);
  await flush();
  assert.equal(h.api.debug.entries, entries, "an Exact frame is not stored");
  h.viewport.__zoidiumPlayerPlusExactEffects = false;
  h.viewport.compositor.readBuffer = { width: 8, height: 4 };
  h.viewport._render();
  assert.equal(h.counts.live, live + 2);
  assert.equal(h.api.debug.entries, 0, "turning Exact off drops the stale snapshot");
  h.api.dispose();
});

test("a touch() without a project change keeps retained frames", async () => {
  const h = harness();
  await h.warm(); h.cool(); h.viewport._render();
  const live = h.counts.live, serialized = h.counts.serialized;
  h.api.touch("layer-input-source");
  h.viewport._render();
  assert.equal(h.counts.serialized, serialized + 1, "the signal revalidates once");
  assert.equal(h.counts.live, live, "an unchanged project is a cache hit");
  assert.equal(h.api.debug.entries, 1);
  h.api.dispose();
});
test("a live property setter invalidates without an input event or history", async t => {
  const h = harness();
  t.after(() => h.api.dispose());
  await h.warm(); h.cool();
  const property = new h.PZ.property.static();
  property.parent = new h.PZ.project();
  const epoch = h.editSignals.mutationEpoch;
  property.set(4);
  assert.equal(h.editSignals.mutationEpoch, epoch, "private project writes do not invalidate the editor");
  property.parent = h.project;
  property.set(4);
  const hits = h.api.debug.hits;
  h.viewport._render();
  assert.equal(h.api.debug.hits, hits);
  assert.equal(h.api.debug.entries, 0);
});

test("an open native operation keeps revalidating on every draw", async () => {
  const h = harness();
  await h.warm(); h.cool(); h.viewport._render();
  h.history.operation = [];
  const serialized = h.counts.serialized;
  h.viewport._render(); h.viewport._render();
  assert.equal(h.counts.serialized, serialized + 2);
  h.api.dispose();
});

for (const [name, change] of [
  ["asset replacement", h => { h.project.assets.list.a = { url: "blob:new" }; }],
  ["track toggle", h => { h.project.sequence.videoTracks[0].enabled = false; }],
  ["drawing-buffer resize", h => { h.viewport.renderer.context.drawingBufferWidth = 8; }],
  ["render settings", h => { h.viewport.compositor.__zoidiumRenderSettings = { mode: "contain" }; }],
]) {
  test(name + " invalidates without any edit signal", async () => {
    const h = harness();
    await h.warm(); h.cool(); h.viewport._render();
    change(h);
    const live = h.counts.live;
    h.viewport._render();
    assert.equal(h.counts.live, live + 1);
    h.api.dispose();
  });
}

for (const [name, setup] of [
  ["a pending time-effect preview", h => h.temporalRuntimes.set(h.viewport.compositor, { previewPending: true })],
  ["an object still loading frame data", h => { h.project.sequence.object.objects.push({ zoidiumFrameReady: () => false }); }],
  ["a visible video the preview did not decode", h => {
    h.project.sequence.videoSchedules.push({ currentItem: { start: 0, length: 10, media: {} } });
  }],
  ["a draw that showed nothing new", h => { h.viewport.draws = false; }],
]) {
  test(name + " is never stored", async () => {
    const h = harness();
    setup(h);
    for (let i = 0; i < 6; i++) { h.viewport._render(); await flush(); }
    assert.equal(h.api.debug.entries, 0);
    h.api.dispose();
  });
}

test("a video drawn from the preview's exact decoders can be stored", async () => {
  const h = harness();
  const item = { start: 0, length: 10, media: {} };
  h.project.sequence.videoSchedules.push({ currentItem: item });
  h.temporalRuntimes.set(h.viewport.compositor, { previewPending: false, previewKey: "[0,\"key\"]",
    previewMedia: [{ item }] });
  await h.warm();
  assert.equal(h.api.debug.entries, 1);
  h.api.dispose();
});

test("a paused frame waits for its objects' own prepare() before it is stored", async () => {
  const h = harness();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  h.project.sequence.object.objects.push({ async prepare(frame) { h.counts.prepared += 1; await gate; } });
  for (let i = 0; i < 6; i++) { h.viewport._render(); await flush(); }
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.counts.prepared, 1);
  release(); await flush(); await h.idle();
  assert.equal(h.api.debug.entries, 1);
  h.api.dispose();
});

test("a seek during readiness never stores the old frame's state as the new frame", async () => {
  const h = harness();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  h.project.sequence.object.objects.push({ prepare: () => gate });
  h.viewport._render(); await flush(); await flush();
  h.viewport.editor.playback.currentFrame = 7;
  release(); await flush(); await flush();
  h.viewport.editor.playback.currentFrame = 0;
  h.viewport._render();
  assert.equal(h.api.debug.entries, 0);
  h.api.dispose();
});

test("an asynchronous preview draw during playback is stored for its own frame", async () => {
  const h = harness();
  await h.warm();
  h.viewport.editor.playback.speed = 1;
  h.api.capturePreview(h.viewport, 5); await flush();
  assert.equal(h.api.debug.entries, 2);
  h.viewport.editor.playback.currentFrame = 5;
  const live = h.counts.live;
  h.viewport._render();
  assert.equal(h.counts.live, live);
  h.api.dispose();
});

test("unapproved plugins keep the live preview", async () => {
  const h = harness();
  h.project.plugins = [{ id: "unverified" }];
  for (let i = 0; i < 6; i++) { h.viewport._render(); await flush(); }
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.counts.live, 6);
  assert.match(h.api.usage().reason, /unverified.*not verified/);
  h.api.dispose();
});

test("an older Native FX version cannot use the current approval", async () => {
  const h = harness();
  h.project.plugins = [{ id: "native-fx" }];
  h.PZ.zoidium.getDebugPlugins = () => [{ id: "native-fx", version: "34", enabled: true, phase: "enabled" }];
  h.PZ.zoidium.temporal.usesSingleEvaluation = (_sequence, excludeSamplers) => !excludeSamplers;
  await h.warm();
  assert.equal(h.api.debug.entries, 0);
  assert.match(h.api.usage().reason, /native-fx.*34.*not verified/);
  assert.equal(h.counts.allocated, 0);
  h.api.dispose();
});

for (const [id, record] of Object.entries(require("../plugins/core/output-frame-approvals.js").plugins)) {
  test("oracle-approved " + id + " retains completed sampler output", async () => {
    const h = harness();
    h.project.plugins = [{ id }];
    h.PZ.zoidium.getDebugPlugins = () => [{ id, version: record.version, enabled: true, phase: "enabled" }];
    h.PZ.zoidium.temporal.usesSingleEvaluation = (_sequence, excludeSamplers) => !excludeSamplers;
    await h.warm();
    assert.equal(h.api.debug.entries, 1);
    const live = h.counts.live;
    h.viewport._render();
    assert.equal(h.counts.live, live);
    assert.equal(h.api.debug.hits, 1);
    h.api.dispose();
  });
}

test("an unrelated bundle failure before activation permits cache hits", async () => {
  const h = harness();
  h.PZ.zoidium.getDebugPlugins = () => [{ id: "unused", enabled: false, phase: "error",
    activationStarted: false, lastError: { operation: "enable", message: "bundle unavailable" } }];
  await h.warm();
  assert.equal(h.api.debug.entries, 1);
  const live = h.counts.live;
  h.viewport._render();
  assert.equal(h.counts.live, live);
  assert.equal(h.api.debug.hits, 1);
  h.api.dispose();
});

test("a retry that starts loading without an event drops retained frames", async () => {
  const h = harness();
  const plugin = { id: "unused", enabled: false, phase: "error", activationStarted: false,
    lastError: { message: "bundle unavailable" } };
  h.PZ.zoidium.getDebugPlugins = () => [plugin];
  await h.warm(); h.cool(); h.viewport._render();
  assert.equal(h.api.debug.entries, 1);
  plugin.phase = "loading";
  h.viewport._render();
  assert.equal(h.api.debug.entries, 0);
  assert.match(h.api.usage().reason, /Plugins are loading/);
  plugin.phase = "error"; plugin.activationStarted = true;
  await h.warm();
  assert.equal(h.api.debug.entries, 0);
  h.api.dispose();
});

for (const [name, plugin, required] of [
  ["required bundle failure", { activationStarted: false }, true],
  ["failed activation", { activationStarted: true }, false],
  ["unknown activation history", {}, false],
  ["core failure", { activationStarted: false, kind: "core" }, false],
  ["core bundle failure", { id: "core", activationStarted: false }, false],
  ["enabled plugin error", { activationStarted: false, enabled: true }, false],
]) test(name + " still blocks finished frames", async () => {
  const h = harness();
  h.PZ.zoidium.getDebugPlugins = () => [{ id: "unused", enabled: false, phase: "error",
    lastError: { message: "failed" }, ...plugin }];
  if (required) h.project.plugins = [{ id: "unused" }];
  await h.warm();
  assert.equal(h.api.debug.entries, 0);
  assert.match(h.api.usage().reason, /Plugins are loading or have errors/);
  h.api.dispose();
});

for (const [name, setup, expected] of [
  ["unrelated plugin error", h => { h.PZ.zoidium.getDebugPlugins = () => [{ id: "unused", enabled: false, phase: "disabled", lastError: { message: "failed" } }]; }, /Plugins are loading or have errors/],
  ["loading plugins", h => { h.PZ.zoidium.getDebugPlugins = () => [{ phase: "loading" }]; }, /Plugins are loading/],
  ["loading fonts", h => { h.document.fonts.status = "loading"; }, /Fonts are loading/],
  ["invalid serialization", h => { h.project.toJSON = () => { throw new Error("invalid"); }; }, /could not be validated/],
]) {
  test("usage explains " + name + " while preserving live draws", async () => {
    const h = harness(); setup(h);
    await h.warm();
    assert.equal(h.api.debug.entries, 0);
    assert.equal(h.counts.live, 6);
    assert.match(h.api.usage().reason, expected);
    h.api.dispose();
  });
}

test("usage explains community rejection and clears the reason after an eligible draw", async () => {
  const h = harness();
  h.project.sequence.value = { type: "community-example-fx" };
  await h.warm();
  assert.match(h.api.usage().reason, /Community/);
  h.project.sequence.value = null;
  h.project.ui.onChanged.update();
  await h.warm();
  assert.equal(h.api.debug.entries, 1);
  assert.equal(h.api.usage().reason, null);
  h.api.dispose();
});

test("usage explains disabled, undersized and paused caches without serializing", async () => {
  const h = harness();
  h.api.setSizeMiB(0);
  assert.match(h.api.usage().reason, /disabled/);
  h.api.setSizeMiB(1);
  h.viewport.renderer.context.drawingBufferWidth = 1024;
  h.viewport.renderer.context.drawingBufferHeight = 1024;
  await h.warm();
  assert.match(h.api.usage().reason, /frame exceeds/);
  h.viewport.__zoidiumPlayerPlusPaused = true;
  assert.match(h.api.usage().reason, /drawing is paused/);
  assert.match(h.api.usage().reason, /frame exceeds/, "paused drawing does not hide the capture rejection");
  const before = h.counts.serialized;
  for (let i = 0; i < 10; i++) h.api.usage();
  assert.equal(h.counts.serialized, before);
  h.api.dispose();
});

test("the eyedropper and the 3D editing camera keep the native draw", async () => {
  const h = harness();
  await h.warm();
  const live = h.counts.live;
  h.viewport.pickColor();
  assert.equal(h.counts.pick, 1);
  assert.equal(h.counts.live, live + 1);
  h.viewport.renderMode = true;
  h.viewport._render();
  assert.equal(h.counts.live, live + 2);
  h.api.dispose();
});

for (const reason of ["project", "resolution", "plugin", "size", "compositor", "dispose"]) {
  test("frames are released on " + reason, async () => {
    const h = harness();
    await h.warm();
    assert.equal(h.api.debug.entries, 1);
    if (reason === "project") h.viewport.editor.onProjectChanged.update();
    if (reason === "resolution") h.project.sequence.properties.resolution.onChanged.update();
    if (reason === "plugin") h.docEvents.get("zoidium:plugin-state-change")();
    if (reason === "size") h.api.setSizeMiB(0);
    if (reason === "compositor") h.viewport.compositor.unload();
    if (reason === "dispose") h.api.dispose();
    assert.equal(h.api.debug.entries, 0);
    assert.equal(h.counts.disposed, 1);
    h.api.dispose();
  });
}

test("disposal restores every hook it installed", () => {
  const h = harness();
  const hooked = [h.Viewport.prototype._render, h.Viewport.prototype.pickColor,
    h.Compositor.prototype.unload, h.History.prototype.undo];
  h.api.dispose();
  const restored = [h.Viewport.prototype._render, h.Viewport.prototype.pickColor,
    h.Compositor.prototype.unload, h.History.prototype.undo];
  for (let i = 0; i < 3; i++) assert.notEqual(hooked[i], restored[i]);
  assert.equal(hooked[3], restored[3], "the shared edit-signal history hook stays installed");
  assert.equal(h.events.size > 0, true, "the shared input listeners stay installed");
  assert.equal(h.docEvents.size, 3, "the shared edit-signal sources stay installed");
  h.editSignals.dispose();
  assert.equal(h.events.size, 0);
  assert.equal(h.docEvents.size, 0);
  assert.notEqual(h.History.prototype.undo, hooked[3], "history hooks are restored with the sources");
});

test("the core module registers disposal with the plugin lifecycle", () => {
  const extension = require("../plugins/core/output-frame-cache.js");
  let cleanup, disposed = 0;
  extension.activate({ lifecycle: { onDispose(fn) { cleanup = fn; } },
    window: { ZoidiumFrameCache: { dispose() { disposed += 1; } } } });
  cleanup(); assert.equal(disposed, 1);
});

test("a slow-to-serialize project draws live after input and during playback", async () => {
  const h = harness();
  const toJSON = h.project.sequence.toJSON;
  h.project.sequence.toJSON = function () { h.clock.now += 20; return toJSON.call(this); };
  await h.warm(); h.cool(); h.viewport._render();
  h.events.get("pointerdown")({ type: "pointerdown" });
  h.events.get("pointerup")({ type: "pointerup" });
  h.cool(); h.viewport._render(); // Quiet and paused: validates once and measures the cost.
  assert.equal(h.api.debug.entries, 1);
  const serialized = h.counts.serialized;

  h.events.get("pointerdown")({ type: "pointerdown" });
  h.viewport.editor.playback.speed = 1;
  const live = h.counts.live, hits = h.api.debug.hits;
  for (let i = 0; i < 10; i++) h.viewport._render();
  assert.equal(h.counts.serialized, serialized, "no serialization per draw");
  assert.equal(h.counts.live, live + 10, "every draw is the native live draw");
  assert.equal(h.api.debug.hits, hits, "unvalidated frames are never replayed");
  assert.match(h.api.usage().reason, /validation is deferred/);

  h.project.sequence.value = 2; // An edit only the serialization sees.
  h.events.get("pointerup")({ type: "pointerup" });
  h.viewport.editor.playback.speed = 0;
  h.cool(); h.viewport._render();
  assert.equal(h.counts.serialized, serialized + 1, "validated once when paused and quiet");
  assert.equal(h.counts.live, live + 11, "the changed project renders live");
  h.api.dispose();
});

for (const cost of [0, 170]) {
  test("playback controls reuse an unchanged key at a validation cost of " + cost + " ms", async t => {
    const h = harness();
    t.after(() => h.api.dispose());
    const playback = h.viewport.editor.playback;
    const toJSON = h.project.sequence.toJSON;
    h.project.sequence.toJSON = function () { h.clock.now += cost; return toJSON.call(this); };
    await h.warm(); h.cool();
    const button = { cmd: { observable: playback.onSpeedChanged, key: " " } };
    const validations = h.api.debug.validations, hits = h.api.debug.hits, live = h.counts.live;
    h.events.get("keydown")({ type: "keydown", key: " ", target: h.document.body });
    h.events.get("keyup")({ type: "keyup", key: " ", target: h.document.body });
    playback.speed = 1;
    for (let i = 0; i < 4; i++) h.viewport._render();
    h.events.get("pointerdown")({ type: "pointerdown", target: button });
    h.events.get("pointermove")({ type: "pointermove", target: button, buttons: 1 });
    h.events.get("pointerup")({ type: "pointerup", target: button });
    h.events.get("click")({ type: "click", target: button });
    playback.speed = 0;
    h.viewport._render();
    assert.deepEqual({ validations: h.api.debug.validations - validations,
      hits: h.api.debug.hits - hits, live: h.counts.live - live }, { validations: 0, hits: 5, live: 0 });
  });
}

test("initial capture requests one draw after native preparation completes", async t => {
  const h = harness();
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  h.project.sequence.object.objects.push({ async prepare() { h.counts.prepared += 1; } });
  h.viewport._render(); await flush(); await h.idle();
  assert.equal(h.counts.prepared, 0, "resource settlement alone does not start preparation");
  assert.equal(h.counts.live, 1);
  h.viewport._render(); await flush(); await h.idle();
  assert.equal(h.counts.prepared, 1);
  assert.equal(h.api.debug.stores, 1);
  assert.equal(h.counts.live, 3);
});

test("Undo and Redo capture after the editor starts preparation", async t => {
  const h = harness();
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  const toJSON = h.project.sequence.toJSON;
  h.project.sequence.toJSON = function () { h.clock.now += 170; return toJSON.call(this); };
  h.project.sequence.value = "edited";
  await h.warm(); h.cool();
  h.history.applyUndo = () => { h.project.sequence.value = "original"; };
  h.history.applyRedo = () => { h.project.sequence.value = "edited"; };
  for (const operation of ["undo", "redo"]) {
    const stores = h.api.debug.stores, validations = h.api.debug.validations;
    h.history[operation]();
    h.cool(); h.viewport._render(); await flush();
    h.viewport._render(); await flush();
    assert.equal(h.api.debug.stores, stores);
    const live = h.counts.live;
    await h.idle();
    assert.equal(h.counts.live, live + 1, operation);
    assert.equal(h.api.debug.stores - stores, 1, operation);
    assert.equal(h.api.debug.validations - validations, 1, operation);
  }
});

test("Pause drawing prevents an automatic capture draw after resources settle", async t => {
  const h = harness();
  t.after(() => h.api.dispose());
  let finish;
  h.project.sequence.loading = new Promise(resolve => { finish = resolve; });
  h.viewport._render();
  h.viewport.__zoidiumPlayerPlusPaused = true;
  finish();
  await flush(); await h.idle();
  assert.equal(h.counts.live, 1);
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.timers.size, 0);
});

test("idle capture gets one retry after a pending live copy fails", async t => {
  const h = harness({ manualChecks: true });
  t.after(() => h.api.dispose());
  h.api.debug.prefetchDisabled = true;
  h.viewport._render(); await flush();
  h.viewport._render(); await flush();
  h.viewport.renderer.context.copyError = 1282;
  h.viewport._render();
  assert.equal(h.api.debug.pendingFrames, 1);
  await h.idle();
  h.check(); await flush();
  assert.equal(h.api.debug.entries, 0);
  await h.idle();
  assert.equal(h.api.debug.pendingFrames, 1);
  h.check(); await flush();
  assert.equal(h.api.debug.entries, 1);
});

test("a slow first private render yields and prefetches the next frame", async t => {
  const h = harness({ prefetch: true });
  t.after(() => h.api.dispose());
  const render = h.Compositor.prototype.renderSequence;
  h.Compositor.prototype.renderSequence = function (frame) {
    render.call(this, frame);
    if (frame === 1) h.clock.now += 284;
  };
  await h.warm(); h.cool();
  await h.idle();
  assert.deepEqual(h.counts.privateFrames.slice(0, 2), [1, 2]);
});

test("plain time operators draw once without serializing or scheduling prefetch", () => {
  const h = harness();
  h.PZ.zoidium.temporal.usesSingleEvaluation = () => true;
  for (let frame = 0; frame < 4; frame++) {
    h.viewport.editor.playback.currentFrame = frame;
    h.viewport._render();
  }
  assert.equal(h.counts.live, 4);
  assert.equal(h.counts.serialized, 0);
  assert.equal(h.api.debug.validations, 0);
  assert.equal(h.api.debug.prefetched, 0);
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.timers.size, 0);
  assert.match(h.api.usage().reason, /Time operators/);
});

// The reported boundary: the harness sequence holds frames 0..99, and the
// host rounds a playhead near the ring up to the length.
test("a stale deferred-validation reason clears once playback stops and the editor is idle", async () => {
  const h = harness();
  const toJSON = h.project.sequence.toJSON;
  h.project.sequence.toJSON = function () { h.clock.now += 20; return toJSON.call(this); };
  await h.warm(); h.cool(); h.viewport._render();
  h.history.startOperation(); h.history.finishOperation();
  h.viewport.editor.playback.speed = 1;
  h.viewport._render();
  assert.match(h.api.usage().reason, /validation is deferred/, "deferral is real while playback runs");

  // Playback stops while the edit is still recent. The deferral still holds,
  // because validation waits for the idle draw. Once time passes, a full
  // validation is due, so the status must stop claiming it is deferred.
  h.viewport.editor.playback.speed = 0;
  assert.match(h.api.usage().reason, /validation is deferred/, "a paused but still-hot editor keeps the notice");
  h.cool();
  assert.doesNotMatch(String(h.api.usage().reason ?? ""), /validation is deferred/);
  h.api.dispose();
});

test("a real plugin rejection outranks the deferred-validation notice", async () => {
  const h = harness();
  const toJSON = h.project.sequence.toJSON;
  h.project.sequence.toJSON = function () { h.clock.now += 20; return toJSON.call(this); };
  await h.warm(); h.cool(); h.viewport._render();
  h.history.startOperation(); h.history.finishOperation();
  h.viewport.editor.playback.speed = 1;
  h.viewport._render();
  const controller = h.viewport.__zoidiumOutputFrames;
  assert.match(h.api.usage().reason, /validation is deferred/);
  controller.keyReason = "Plugin unverified version 3 is not verified for preview caching";
  assert.match(h.api.usage().reason, /is not verified for preview caching/,
    "the held rejection is reported instead of the deferral");
  h.api.dispose();
});

test("a playhead past the last frame is never stored or replayed", async () => {
  const h = harness();
  await h.warm();
  assert.equal(h.api.debug.entries, 1);
  const entries = h.api.debug.entries, stores = h.api.debug.stores, live = h.counts.live;
  h.viewport.editor.playback.currentFrame = h.project.sequence.length;
  h.viewport._render();
  assert.equal(h.counts.live, live + 1, "the out-of-range frame still draws live");
  assert.equal(h.api.debug.entries, entries, "and is not stored");
  h.api.capturePreview(h.viewport, h.project.sequence.length);
  await flush();
  assert.equal(h.api.debug.entries, entries, "the preview capture is rejected too");
  assert.equal(h.api.debug.stores, stores);
  assert.match(h.api.usage().reason, /past the last frame/);
  h.api.dispose();
});

test("usage names a playhead past the last frame and a negative one", async () => {
  const h = harness();
  await h.warm();
  h.viewport.editor.playback.currentFrame = h.project.sequence.length + 1;
  assert.match(h.api.usage().reason, /past the last frame/);
  h.viewport.editor.playback.currentFrame = -1;
  assert.match(h.api.usage().reason, /not on a cacheable frame/);
  h.api.dispose();
});

test("a shortened sequence drops the frame that fell past its new end", async () => {
  const h = harness({ manualChecks: true });
  await h.warm();
  h.check(); await flush();
  h.viewport.editor.playback.speed = 1;
  // A capture for frame 60 is pending when the sequence shrinks below it.
  h.api.capturePreview(h.viewport, 60);
  assert.equal(h.api.debug.pendingFrames, 1);
  h.project.sequence.length = 40;
  h.clock.now += 101;
  h.check(); await flush();
  assert.equal(h.api.debug.entries, 1, "only the original frame remains");
  const ranged = h.api.ranges(h.viewport).flat();
  assert.equal(Math.max(...ranged) <= 40, true, "no stored range reaches past the new end");
  h.api.dispose();
});


test("GPU memory failures lower the ceiling, evict frames and notify only once", async () => {
  const h = harness(), gl = h.viewport.renderer.context;
  await h.warm();
  h.viewport.editor.playback.speed = 1;
  h.api.capturePreview(h.viewport, 1); h.api.capturePreview(h.viewport, 2); await flush();
  assert.equal(h.api.debug.bytes, 192);
  gl.copyError = gl.OUT_OF_MEMORY;
  h.api.capturePreview(h.viewport, 3); await flush();
  assert.equal(h.api.debug.entries, 2);
  assert.equal(h.api.debug.effectiveLimit, 172);
  assert.match(h.notices[0].message, /The GPU ran out of memory at 0 MiB/);
  assert.match(h.notices[0].message, /for this session/);
  for (let frame = 4; frame < 7; frame++) {
    gl.copyError = gl.OUT_OF_MEMORY;
    h.api.capturePreview(h.viewport, frame); await flush();
  }
  assert.equal(h.notices.length, 1);
  assert.equal(h.api.debug.entries, 0);
  h.api.clear(); h.api.setSizeMiB(16384);
  const allocations = h.counts.allocated;
  h.api.capturePreview(h.viewport, 10);
  assert.equal(h.counts.allocated, allocations, "the preference cannot bypass the session ceiling");
  h.api.dispose();
});

test("unrelated GL errors drop a capture without claiming memory exhaustion", async () => {
  const h = harness(); await h.warm();
  h.viewport.editor.playback.speed = 1;
  h.viewport.renderer.context.copyError = 1282;
  h.api.capturePreview(h.viewport, 1); await flush();
  assert.equal(h.api.debug.entries, 1);
  assert.equal(h.api.debug.effectiveLimit, 512 * 1048576);
  assert.equal(h.notices.length, 0);
  h.api.dispose();
});

test("context loss forgets dead textures and a second loss disables captures", async () => {
  const h = harness(), gl = h.viewport.renderer.context;
  await h.warm();
  h.viewport.editor.playback.speed = 1;
  h.api.capturePreview(h.viewport, 1); h.api.capturePreview(h.viewport, 2); await flush();
  const disposals = h.counts.disposed;
  gl.lost = true; h.canvasEvents.get("webglcontextlost")();
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.counts.disposed, disposals);
  assert.equal(h.api.debug.contextLosses, 1);
  h.viewport._render();
  gl.lost = false; h.canvasEvents.get("webglcontextrestored")();
  assert.equal(h.api.debug.effectiveLimit, 96);
  await h.warm();
  assert.equal(h.api.debug.entries, 1);
  gl.lost = true; h.canvasEvents.get("webglcontextlost")();
  gl.lost = false; h.canvasEvents.get("webglcontextrestored")();
  assert.equal(h.api.debug.effectiveLimit, 0);
  assert.equal(h.notices.length, 1);
  h.api.dispose();
  assert.equal(h.canvasEvents.size, 0);
});

test("synchronous context loss during capture is handled before the event arrives", async () => {
  const h = harness(), gl = h.viewport.renderer.context;
  await h.warm(); h.viewport.editor.playback.speed = 1;
  const disposals = h.counts.disposed;
  gl.copyTexSubImage2D = () => { gl.lost = true; };
  h.api.capturePreview(h.viewport, 1);
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.counts.disposed, disposals);
  h.canvasEvents.get("webglcontextlost")();
  assert.equal(h.api.debug.contextLosses, 1);
  h.api.dispose();
});

test("live usage reports the drawing buffer, retained bytes and effective limit", async () => {
  const h = harness(); await h.warm();
  const usage = h.api.usage();
  assert.equal(usage.width, 4); assert.equal(usage.height, 4);
  assert.equal(usage.bytes, 64); assert.equal(usage.entries, 1);
  h.api.dispose();
});

test("five new frames with a two-target budget recycle fully overwritten targets", async () => {
  const h = harness();
  // Each test frame is 512 KiB. A 1 MiB budget holds two targets.
  h.viewport.renderer.context.drawingBufferWidth = 512;
  h.viewport.renderer.context.drawingBufferHeight = 256;
  h.api.setSizeMiB(1);
  await h.warm(); h.cool();
  for (let frame = 1; frame < 5; frame++) {
    h.viewport.editor.playback.currentFrame = frame;
    for (let attempt = 0; attempt < 6 && h.viewport.lastFrame !== frame; attempt++) {
      h.viewport._render(); await flush();
    }
    // The frame readiness promise needs one subsequent complete live draw.
    h.viewport._render(); await flush(); h.viewport._render();
  }
  assert.equal(h.api.debug.entries, 2);
  assert.equal(h.counts.allocated, 2);
  assert.equal(h.counts.disposed, 0);
  assert.equal(h.counts.copies, 5);
  assert.deepEqual(h.counts.copySize, [512, 256]);
  h.api.dispose();
  assert.equal(h.counts.disposed, 2);
});

test("a failed copy into a recycled target never publishes its old pixels", async () => {
  const h = harness();
  h.viewport.renderer.context.drawingBufferWidth = 512;
  h.viewport.renderer.context.drawingBufferHeight = 512;
  h.api.setSizeMiB(1);
  await h.warm(); h.cool();
  const allocated = h.counts.allocated;
  h.viewport.editor.playback.currentFrame = 1;
  h.viewport._render(); await flush();
  h.viewport.renderer.context.copyError = 1280;
  h.viewport._render(); await flush();
  assert.equal(h.counts.allocated, allocated);
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.counts.disposed, 1);
  h.api.dispose();
});


for (const [name, start, padding, expected] of [
  ["distant video", 300, 60, 1],
  ["video preload and active frames", 2, 1, 4],
]) test("idle prefetch skips " + name + " without starting a private decoder", async () => {
  const h = harness({ prefetch: true });
  h.project.sequence.length = 360;
  h.project.sequence.videoSchedules.push({ padding, items: [{ start, length: 2, media: {} }] });
  await h.warm(); h.cool(); h.viewport._render();
  const timer = h.timers.values().next().value;
  assert.equal(typeof timer, "function");
  timer();
  for (let i = 0; i < 10; i++) await flush();
  assert.equal(h.api.debug.prefetched, 1);
  assert.deepEqual(h.counts.privateFrames, [expected]);
  assert.equal(h.counts.privateDecodes || 0, 0);
  assert.equal(h.api.debug.entries, 2);
  h.viewport.editor.playback.currentFrame = expected;
  const live = h.counts.live;
  h.viewport._render();
  assert.equal(h.counts.live, live, "the privately rendered candidate is a cache hit");
  h.api.dispose();
});


async function videoHarness() {
  const h = harness({ prefetch: true });
  const schedule = { padding: 0, items: [{ start: 0, length: 20, media: { url: "blob:video" } }] };
  schedule.currentItem = schedule.items[0];
  h.project.sequence.videoSchedules.push(schedule);
  h.sampler.frameSamplerMediaInputs = (sequence, _stage, frame) => sequence.videoSchedules.flatMap(s =>
    s.items.filter(item => frame >= item.start && frame < item.start + item.length).map(item => ({ schedule: s, item })));
  let finish;
  h.preparation = new Promise(resolve => { finish = resolve; });
  h.finish = finish;
  h.sampler.prepareLowerSchedules = async sequence => {
    h.counts.decoding = (h.counts.decoding || 0) + 1;
    await h.preparation;
    return sequence.videoSchedules.flatMap(s => s.items.map(item => ({ item, texture: {} })));
  };
  h.sampler.bindSampleTextures = () => () => {};
  await h.warm(); h.cool(); h.viewport._render();
  h.start = async () => {
    const timer = h.timers.values().next().value;
    assert.equal(typeof timer, "function");
    const pending = timer();
    for (let i = 0; i < 10 && !h.counts.decoding; i++) await flush();
    assert.equal(h.counts.decoding, 1);
    return pending;
  };
  return h;
}

test("idle video fill restores the retained live image and reuses its snapshot", async () => {
  const h = await videoHarness();
  let retired = 0;
  h.viewport.__zoidiumReleaseRenderState = () => retired++;
  await h.start();
  assert.match(h.api.usage().reason, /Preparing video frames/);
  h.finish();
  for (let i = 0; i < 10; i++) await flush();
  assert.equal(h.api.debug.videoFilled, 1);
  assert.deepEqual(h.counts.privateFrames, [0]);
  assert.equal(h.counts.display, 1, "restores the pre-idle live pixels");
  assert.equal(h.api.debug.entries, 1);
  const snapshot = h.viewport.__zoidiumOutputFrames.snapshot;
  assert.ok(snapshot);
  const timer = Array.from(h.timers.values()).at(-1);
  await timer();
  for (let i = 0; i < 10; i++) await flush();
  assert.equal(h.viewport.__zoidiumOutputFrames.snapshot, snapshot);
  assert.deepEqual(h.counts.privateFrames, [0, 1]);
  assert.notEqual(h.counts.displayTextures[0], h.counts.displayTextures[1], "each fill backs up the current framebuffer");
  h.events.get("keydown")({ type: "keydown" });
  assert.equal(h.viewport.__zoidiumOutputFrames.snapshot, null);
  assert.equal(h.counts.unloadedCompositors, 1);
  assert.equal(h.counts.unloadedSchedules, 1);
  assert.equal(retired, 1, "private scenes release the renderer's light state after unload");
  const live = h.counts.live;
  h.viewport._render();
  assert.equal(h.counts.live, live, "the next draw replays the retained exact frame");
  h.api.dispose();
});

test("video queue bounds respect the cache budget", () => {
  const { windowBounds } = require("../plugins/core/output-frame-video.js");
  assert.deepEqual(windowBounds(100), { ahead: 30, behind: 4 });
  assert.deepEqual(windowBounds(6), { ahead: 2, behind: 4 });
  assert.deepEqual(windowBounds(0), { ahead: 0, behind: 0 });
});

test("two slow video preparations stop the queue", async () => {
  const h = await videoHarness();
  const prepare = h.sampler.prepareLowerSchedules;
  h.sampler.prepareLowerSchedules = async (...args) => {
    const result = await prepare(...args);
    h.clock.now += 1001;
    return result;
  };
  await h.start(); h.finish();
  for (let i = 0; i < 10; i++) await flush();
  await Array.from(h.timers.values()).at(-1)();
  for (let i = 0; i < 10; i++) await flush();
  assert.deepEqual(h.counts.privateFrames, [0, 1]);
  assert.equal(h.viewport.__zoidiumOutputFrames.snapshot, null);
  assert.equal(h.viewport.__zoidiumOutputFrames.videoSlow, 2);
  h.api.dispose();
});

test("input cancels a later video frame and releases the reused snapshot", async () => {
  const h = await videoHarness();
  await h.start(); h.finish();
  for (let i = 0; i < 10; i++) await flush();
  let finish;
  h.sampler.prepareLowerSchedules = async sequence => {
    await new Promise(resolve => { finish = resolve; });
    return sequence.videoSchedules.flatMap(s => s.items.map(item => ({ item, texture: {} })));
  };
  const timer = Array.from(h.timers.values()).at(-1);
  timer();
  for (let i = 0; i < 10 && !finish; i++) await flush();
  assert.equal(typeof finish, "function");
  h.events.get("keydown")({ type: "keydown" });
  finish();
  for (let i = 0; i < 10; i++) await flush();
  assert.deepEqual(h.counts.privateFrames, [0]);
  assert.equal(h.viewport.__zoidiumOutputFrames.snapshot, null);
  assert.equal(h.counts.unloadedCompositors, 1);
  h.api.dispose();
});

test("temporal sampling and motion blur prevent private video prefetch", () => {
  const { eligible } = require("../plugins/core/output-frame-video.js");
  const sequence = { properties: { motionBlur: { get: () => false } } };
  assert.equal(eligible(sequence, { usesSingleEvaluation: () => true }), false);
  sequence.properties.motionBlur.get = () => true;
  assert.equal(eligible(sequence, { usesSingleEvaluation: () => false }), false);
});

for (const [name, change] of [
  ["edit", h => h.events.get("input")({ type: "input" })],
  ["revision change without a signal", h => { h.project.sequence.value = 2; }],
  ["seek", h => { h.viewport.editor.playback.currentFrame = 1; }],
  ["playback start", h => { h.viewport.editor.playback.speed = 1; }],
  ["the transparency grid turns on", h => { h.viewport.__zoidiumLivePreviewGrid = () => {}; }],
  ["context loss", h => h.canvasEvents.get("webglcontextlost")()],
  ["source change", h => { h.project.assets.list.a = { url: "blob:changed" }; }],
  ["cache clear", h => h.api.clear()],
]) test("idle video fill rejects completion after " + name, async () => {
  const h = await videoHarness();
  await h.start();
  change(h); h.finish();
  for (let i = 0; i < 10; i++) await flush();
  assert.equal(h.api.debug.videoFilled || 0, 0);
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.counts.privateFrames, undefined, "stale work never draws on the shared canvas");
  assert.equal(h.viewport.__zoidiumOutputFrames.snapshot, null);
  h.api.dispose();
});


test("cancelled video work leaves a newer live backup owned by the next request", async () => {
  const h = await videoHarness();
  await h.start();
  h.viewport.editor.playback.currentFrame = 1;
  h.viewport._render(); await flush();
  const newer = h.viewport.__zoidiumOutputFrames.videoLive;
  assert.equal(newer.frame, 1);
  h.finish();
  for (let i = 0; i < 10; i++) await flush();
  assert.equal(h.viewport.__zoidiumOutputFrames.videoLive, newer);
  assert.equal(h.api.debug.entries, 0);
  h.api.dispose();
});


test("unresolved video timing prevents both frame storage and native video backups", async () => {
  const h = harness();
  let resolved = false;
  h.window.ZoidiumVideoSeekPolicy = { canCapture: () => resolved };
  const sequence = h.project.sequence;
  const item = { start: 0, length: 100, media: {}, clip: sequence.clip };
  sequence.videoSchedules.push({ currentItem: item, items: [item] });
  h.temporalRuntimes.set(h.viewport.compositor, { previewPending: false, previewKey: "[0,\"key\"]",
    previewMedia: [{ item }] });
  for (let i = 0; i < 6; i++) { h.viewport._render(); await flush(); }
  assert.equal(h.api.debug.entries, 0);
  assert.equal(h.counts.allocated, 0, "unbiased pixels must not enter a videoLive backup");
  assert.equal(h.viewport.__zoidiumOutputFrames.videoLive, null);
  resolved = true;
  await h.warm();
  assert.equal(h.api.debug.entries, 1, "only a subsequent corrected draw can be stored");
  h.api.dispose();
});

test("project replacement moves resolution and edit watchers to the current graph", async () => {
  const h = harness();
  await h.warm();
  const oldResolution = h.project.sequence.properties.resolution.onChanged;
  assert.equal(oldResolution.watchers.size, 1);
  const next = new h.PZ.project();
  h.viewport.editor.project = next;
  h.viewport.editor.onProjectChanged.update();
  assert.equal(oldResolution.watchers.size, 0);
  assert.equal(h.project.ui.onChanged.watchers.size, 0);
  assert.equal(next.ui.onChanged.watchers.size, 1);
  assert.equal(next.sequence.properties.resolution.onChanged.watchers.size, 1);
  h.api.dispose();
  assert.equal(next.sequence.properties.resolution.onChanged.watchers.size, 0);
});

test("frame cache disposal releases its controller after the project becomes null", async () => {
  const h = harness();
  await h.warm();
  const resolution = h.project.sequence.properties.resolution.onChanged;
  h.viewport.editor.project = null;
  h.viewport.editor.onProjectChanged.update(); await h.idle();
  assert.equal(resolution.watchers.size, 0);
  assert.equal(h.project.ui.onChanged.watchers.size, 0);
  assert.doesNotThrow(() => h.api.dispose());
  assert.equal(h.viewport.editor.onProjectChanged.watchers.size, 0);
  assert.equal(h.canvasEvents.size, 0);
  assert.equal(h.viewport.__zoidiumOutputFrames, undefined);
});

test("hidden tabs do not schedule idle prefetch and resume when visible", async () => {
  const h = harness({ prefetch: true });
  h.document.hidden = true;
  await h.warm(); h.cool(); h.viewport._render();
  assert.equal(h.timers.size, 0, "hidden draws must not schedule private renders");
  h.document.hidden = false;
  h.docEvents.get("visibilitychange")();
  assert.equal(h.timers.size, 1, "becoming visible schedules prefetch");
  const [id, timer] = h.timers.entries().next().value;
  h.timers.delete(id);
  await timer();
  for (let i = 0; i < 10; i++) await flush();
  assert.equal(h.api.debug.prefetched, 1);
  h.api.dispose();
  assert.equal(h.docEvents.has("visibilitychange"), false);
});

test("hiding a tab cancels a scheduled idle prefetch", async () => {
  const h = harness({ prefetch: true });
  await h.warm(); h.cool(); h.viewport._render();
  assert.equal(h.timers.size, 1);
  h.document.hidden = true;
  h.docEvents.get("visibilitychange")();
  assert.equal(h.timers.size, 0);
  assert.equal(h.counts.privateFrames, undefined);
  h.api.dispose();
});

test("hiding during video preparation prevents the private render", async () => {
  const h = await videoHarness();
  await h.start();
  h.document.visibilityState = "hidden";
  h.docEvents.get("visibilitychange")();
  h.finish();
  for (let i = 0; i < 10; i++) await flush();
  assert.equal(h.counts.privateFrames, undefined);
  assert.equal(h.api.debug.videoFilled || 0, 0);
  h.document.visibilityState = "visible";
  h.docEvents.get("visibilitychange")();
  assert.ok(h.timers.size > 0, "prefetch resumes on visibility change");
  h.api.dispose();
});
