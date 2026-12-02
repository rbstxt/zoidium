"use strict";
// Preview cache boundaries: a sequence that shrinks while an asynchronous
// prefetch job prepares its frame, and the deferred-validation status.
const test = require("node:test");
const assert = require("node:assert/strict");

const { harness, flush } = require("./helpers/output-frame-harness.js");

// A prefetch harness whose video preparation can be held open, so a test can
// shrink the sequence while a private video frame is still preparing.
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

test("a shortened sequence drops a pending idle-prefetch frame", async () => {
  const h = harness({ prefetch: true, manualChecks: true });
  await h.warm();
  h.check(); await flush();
  assert.equal(h.api.debug.entries, 1, "the on-screen frame is warm");
  h.cool();
  h.viewport._render();
  const [id, timer] = h.timers.entries().next().value;
  h.timers.delete(id);
  assert.equal(typeof timer, "function", "idle prefetch is scheduled");
  timer();
  for (let i = 0; i < 10; i++) await flush();
  // The private copy of frame 1 now waits for its GPU verification.
  assert.equal(h.api.debug.pendingFrames, 1);
  const disposals = h.counts.disposed;
  h.project.sequence.length = 1;
  h.clock.now += 101;
  h.check(); await flush();
  assert.equal(h.api.debug.entries, 1, "the prefetched frame fell past the new end");
  assert.deepEqual(h.api.ranges(h.viewport), [[0, 1]], "no stored range reaches past the new end");
  assert.equal(h.counts.disposed, disposals + 1, "the dropped frame releases its texture");
  h.api.dispose();
});

test("an in-range idle-prefetch frame is still published after its GPU check", async () => {
  const h = harness({ prefetch: true, manualChecks: true });
  await h.warm();
  h.check(); await flush();
  h.cool();
  h.viewport._render();
  const [id, timer] = h.timers.entries().next().value;
  h.timers.delete(id);
  timer();
  for (let i = 0; i < 10; i++) await flush();
  assert.equal(h.api.debug.pendingFrames, 1);
  h.clock.now += 101;
  h.check(); await flush();
  assert.equal(h.api.debug.entries, 2, "an in-range prefetch frame is still stored");
  h.api.dispose();
});

test("a shortened sequence drops the pending idle-prefetch video frame", async () => {
  const h = await videoHarness();
  await h.start(); h.finish();
  for (let i = 0; i < 10; i++) await flush();
  assert.equal(h.api.debug.videoFilled, 1);
  assert.equal(h.api.debug.entries, 1);
  // Shrink after the preparation checks and before the GPU check resolves,
  // which is the window the publish guard closes.
  h.sampler.bindSampleTextures = () => () => { h.project.sequence.length = 1; };
  const disposals = h.counts.disposed;
  const running = Array.from(h.timers.values()).at(-1)();
  for (let i = 0; i < 20; i++) await flush();
  await running;
  assert.equal(h.api.debug.videoFilled, 1, "the prepared frame fell past the new end");
  assert.equal(h.api.debug.entries, 1, "only the on-screen frame remains");
  assert.equal(h.counts.disposed > disposals, true, "the dropped frame releases its texture");
  assert.deepEqual(h.api.ranges(h.viewport), [[0, 1]], "no stored range reaches past the new end");
  h.api.dispose();
});

test("video fill does not start for a playhead outside the sequence", async () => {
  const h = await videoHarness();
  await h.start(); h.finish();
  for (let i = 0; i < 10; i++) await flush();
  assert.equal(h.api.debug.videoFilled, 1);
  const decodes = h.counts.decoding;
  h.project.sequence.length = 1;
  h.viewport.editor.playback.currentFrame = 1;
  const running = Array.from(h.timers.values()).at(-1)();
  for (let i = 0; i < 10; i++) await flush();
  await running;
  assert.equal(h.counts.decoding, decodes, "no private decoder starts for an uncacheable playhead");
  assert.equal(h.api.debug.entries, 1);
  h.api.dispose();
});

test("an idle validation clears the deferred notice and resume keeps it cleared", async () => {
  const h = harness({ prefetch: true });
  const toJSON = h.project.sequence.toJSON;
  h.project.sequence.toJSON = function () { h.clock.now += 20; return toJSON.call(this); };
  await h.warm(); h.cool(); h.viewport._render();
  h.history.startOperation(); h.history.finishOperation();
  h.viewport.editor.playback.speed = 1;
  h.viewport._render();
  assert.match(h.api.usage().reason, /validation is deferred/);
  h.viewport.editor.playback.speed = 0;
  h.cool();
  const validations = h.api.debug.validations;
  // The idle prefetch validates the unchanged key instead of a live draw.
  for (let guard = 0; guard < 10 && h.api.debug.validations === validations; guard++) {
    if (!h.timers.size) break;
    const [id, timer] = h.timers.entries().next().value;
    h.timers.delete(id);
    await timer();
    for (let i = 0; i < 10; i++) await flush();
  }
  assert.equal(h.api.debug.validations, validations + 1, "the idle prefetch validated the same key");
  assert.doesNotMatch(String(h.api.usage().reason ?? ""), /validation is deferred/,
    "the completed validation clears the notice");
  h.viewport.editor.playback.speed = 1;
  assert.doesNotMatch(String(h.api.usage().reason ?? ""), /validation is deferred/,
    "resuming playback does not revive the stale notice");
  h.api.dispose();
});
