"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { changedRanges } = require("../plugins/core/output-frame-validation.js");
const { harness, flush } = require("./helpers/output-frame-harness.js");

function sequenceFor(object = { effects: [], objects: [] }) {
  return { properties: { motionBlur: { get: () => 0 } },
    videoTracks: [{ clips: [{ start: 0, length: 10, object }] }] };
}
function key(clips, extra = {}) {
  return JSON.stringify([{ sequence: { length: 30, videoTracks: [{ type: 0, clips }], ...extra } }, [], []]);
}
function clip(start, length, value = 1) {
  return { start, length, object: { value }, properties: {} };
}

test("a property edit inside one clip invalidates only that clip's time range", () => {
  const before = key([clip(10, 20, 1), clip(40, 10, 1)]);
  const after = key([clip(10, 20, 2), clip(40, 10, 1)]);
  assert.deepEqual(changedRanges(sequenceFor(), before, after), [[10, 30]]);
});

test("a moved clip invalidates the union of its old and new time ranges", () => {
  const before = key([clip(10, 20)]);
  const after = key([clip(15, 20)]);
  assert.deepEqual(changedRanges(sequenceFor(), before, after), [[10, 35]]);
});

for (const [name, before, after, object] of [
  ["a sequence edit", key([clip(0, 10)], { rate: 30 }), key([clip(0, 10)], { rate: 60 })],
  ["a clip insertion", key([clip(0, 10)]), key([clip(0, 10), clip(10, 10)])],
  ["an expression", key([clip(0, 10, 1)]), key([clip(0, 10, { expression: "time" })])],
  ["a temporal effect", key([clip(0, 10, 1)]), key([clip(0, 10, 2)]),
    { effects: [{ _zoidiumFrameSampler: {} }], objects: [] }],
]) {
  test(name + " invalidates every cached frame", () => {
    assert.equal(changedRanges(sequenceFor(object), before, after), null);
  });
}

test("a clip edit keeps cached frames outside the clip in the real cache", async () => {
  const h = harness();
  let color = 1;
  const clipObject = { effects: [], objects: [] };
  const nativeJSON = h.project.sequence.toJSON;
  h.project.sequence.toJSON = function () {
    return { ...nativeJSON.call(this), videoTracks: [{ type: 0, clips: [{ start: 0, length: 10,
      object: { color }, properties: {} }] }] };
  };
  h.project.sequence.videoTracks = [{ enabled: true, clips: [{ start: 0, length: 10, object: clipObject }],
    getCurrentClip: () => h.project.sequence.clip }];
  h.project.sequence.length = 30;
  async function draw(frame) {
    h.viewport.editor.playback.currentFrame = frame;
    const stores = h.api.debug.stores;
    for (let i = 0; i < 6 && h.api.debug.stores === stores; i++) { h.viewport._render(); await flush(); }
    assert.notEqual(h.api.debug.stores, stores, "frame " + frame + " is stored");
  }
  await draw(0); await draw(5); await draw(15);
  assert.deepEqual(h.api.ranges(h.viewport), [[0, 1], [5, 6], [15, 16]]);
  color = 2;
  h.api.touch("property");
  h.viewport._render(); await flush();
  assert.deepEqual(h.api.ranges(h.viewport), [[15, 16]]);
  assert.equal(h.api.debug.hits > 0, true, "the frame outside the edited clip replays");
  h.api.dispose();
});
