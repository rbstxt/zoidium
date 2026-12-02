"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { harness, flush } = require("./helpers/output-frame-harness.js");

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
