"use strict";
// A Video material with a Start offset must show the same media time at the
// same timeline frame after a cut, a start trim, undo, redo and a reopen.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { host, editorFor } = require("./helpers/editor-identity-host.cjs");
const { getItemClip, getItemMediaTime } = require("../plugins/core/temporal-layers.js");
const root = path.resolve(__dirname, "..");
const cache = process.env.ZOIDIUM_RESOURCE_DIR || path.join(root, ".zoidium-resources");
const START = 10, LENGTH = 60, KEY = "a".repeat(32);

async function setup(startOffset, time) {
  const c = host(), { PZ } = c;
  c.DOMAIN = "";
  c.fetch = async () => ({ text: async () => "" });
  for (const file of ["clip-keyframe-shift", "composite-video-materials"]) {
    vm.runInContext(fs.readFileSync(path.join(root, "plugins/core", file + ".js"), "utf8"), c);
  }
  const script = fs.readFileSync(path.join(cache, "material/video.js"), "utf8");
  PZ.material.fnList.video = Promise.resolve(vm.runInContext(`(function () { ${script}\n})`, c));
  const open = async data => {
    const project = new PZ.project();
    project.load(JSON.parse(JSON.stringify(data)));
    for (const clip of project.sequence.videoTracks[0].clips) await clip.object.objects[0].material.loading;
    PZ.schedule.analyzeSequence(project.sequence);
    return project;
  };
  const project = await open({ assets: { [KEY]: { sha256: KEY, source: 0, external: false, size: 1, filename: "a.webm" } }, media: [], sequence: { length: 80, properties: { resolution: [320, 180], rate: 30 },
    videoTracks: [{ type: 0, clips: [{ start: START, length: LENGTH, properties: time ? { time } : {}, object: { type: 4, properties: {}, effects: [],
      objects: [{ type: 0, objectType: 1, properties: {}, material: { type: "video", properties: { video: KEY, startOffset } } }] } }] }],
    audioTracks: [], clipLinks: { links: {}, seed: 0 } } });
  const editor = editorFor(PZ, project), track = project.sequence.videoTracks[0];
  const tracks = Object.create(PZ.ui.timeline.tracks.prototype);
  tracks.timeline = { sequence: project.sequence, editor };
  Object.defineProperty(tracks, "sequence", { value: project.sequence });
  tracks.linkAfterCreation = () => {};
  const operation = run => { editor.history.startOperation(); run(); editor.history.finishOperation(); };
  const splitAt = frame => operation(() => {
    const list = { children: [{}], parentElement: null }, row = list.children[0];
    tracks.videoContainer = row.parentElement = list;
    row.children = Array.from(track.clips, clip => ({ pz_object: clip, parentElement: row }));
    editor.playback.currentFrame = frame;
    tracks.splitClips(row.children.filter(e => frame > e.pz_object.start && frame < e.pz_object.start + e.pz_object.length));
  });
  const settle = () => new Promise(setImmediate);
  const move = data => operation(() => tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 0, ...data }));
  return { PZ, project, track, editor, open, splitAt, move, settle };
}

// The media time that the schedules decode for each frame, or null while the
// material waits. Every consumer reads it in this way.
function mediaTimes(project) {
  const items = project.sequence.videoSchedules.flatMap(schedule => schedule.items).filter(item => item.obj);
  return Array.from({ length: 80 }, (_, frame) => {
    const found = items.filter(item => frame >= item.start && frame < item.start + item.length);
    assert.ok(found.length < 2, "one item at frame " + frame);
    return found.length ? Math.round(found[0].clip.properties.time.get(frame - found[0].start) * 1e6) / 1e6 : null;
  });
}

const ramp = { animated: true, keyframes: [{ frame: 0, value: 0, tween: 1 }, { frame: LENGTH, value: 1, tween: 1 }] };
for (const [startOffset, time] of [[0], [12], [12, ramp], [45]]) {
  test(`a Video material with start offset ${startOffset}${time ? " and an animated time" : ""} continues after a cut`, async () => {
    const { project, track, editor, open, splitAt, move, settle } = await setup(startOffset, time);
    const expected = mediaTimes(project), before = JSON.stringify(track);
    assert.equal(expected.indexOf(0), START + startOffset);
    for (const cut of [[15], [40], [40, 60], [40, 18]]) {
      for (const frame of cut) { splitAt(frame); await settle(); }
      assert.deepEqual(mediaTimes(project), expected, "split at " + cut);
      assert.deepEqual(mediaTimes(await open(project)), expected, "reopen after " + cut);
      const after = JSON.stringify(track);
      for (const _ of cut) editor.history.undo();
      await settle();
      assert.equal(JSON.stringify(track), before, "undo");
      assert.deepEqual(mediaTimes(project), expected);
      for (const _ of cut) { editor.history.redo(); await settle(); }
      assert.equal(JSON.stringify(track), after, "redo");
      assert.deepEqual(mediaTimes(project), expected);
      for (const _ of cut) editor.history.undo();
      await settle();
    }
    move({ start: 34, length: 36, offset: -24 });
    assert.deepEqual(mediaTimes(project), expected.map((value, frame) => (frame < 34 ? null : value)), "start trim");
    move({ start: START, length: LENGTH, offset: 24 });
    assert.equal(JSON.stringify(track), before, "trim back");
    assert.deepEqual(mediaTimes(project), expected);
  });
}

test("a Video material without a start offset saves no clock and keeps its clip", async () => {
  const { project, track, open, splitAt, settle } = await setup(0);
  splitAt(40);
  await settle();
  assert.equal(JSON.stringify(track.clips[1].object.objects[0]).includes("zoidium"), false);
  const items = project.sequence.videoSchedules.flatMap(schedule => schedule.items).filter(item => item.obj);
  assert.deepEqual(Array.from(items, item => track.clips.includes(item.clip)), [true, true]);
  assert.equal((await open(project)).sequence.videoTracks[0].clips.length, 2);
});

test("a cut Video material can clock the playback like the whole clip", async () => {
  const { PZ, project, splitAt, settle } = await setup(12);
  splitAt(40);
  await settle();
  const find = () => project.sequence.videoSchedules.flatMap(schedule => schedule.items).find(item => item.start === 40 && item.obj);
  const item = find(), [first, last] = item.clip.properties.time.keyframes;
  // CM3 converts the media time back to a frame with the two end keys.
  assert.deepEqual([first.frame, last.frame], [0, 30]);
  assert.ok(Math.abs(first.value - 18 / 30) < 1e-9 && Math.abs(last.value - 48 / 30) < 1e-9);
  PZ.schedule.analyzeSequence(project.sequence);
  assert.equal(find().clip, item.clip, "a new analysis keeps the clip object, so the video element stays");
});

test("each part of a cut Video material reads the media on both sides of the cut", async () => {
  for (const time of [undefined, ramp, { animated: false, keyframes: [{ frame: 0, value: 1, tween: 1 }, { frame: LENGTH, value: 3, tween: 1 }] }]) {
    const { project, splitAt, settle } = await setup(12, time);
    const items = () => project.sequence.videoSchedules.flatMap(schedule => schedule.items).filter(item => item.obj);
    const read = item => Array.from({ length: LENGTH }, (_, i) => Math.round(getItemMediaTime(item, START + i) * 1e6) / 1e6 || 0);
    const [whole] = items(), expected = read(whole);
    for (const frame of [40, 60]) { splitAt(frame); await settle(); }
    const parts = items();
    assert.equal(parts.length, 3);
    assert.deepEqual(Array.from(parts, item => project.sequence.videoTracks[0].clips.indexOf(getItemClip(item))).sort(), [0, 1, 2]);
    // The frames before the Start offset show the first frame of the media.
    for (const item of parts) assert.deepEqual(read(item), expected, "part at " + item.start);
  }
});
