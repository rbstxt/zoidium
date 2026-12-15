"use strict";
// Follow must go on when the clip of its target is split. CM3's own timeline
// commands make the cut, undo and redo.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { createRequire } = require("node:module");
const { host, editorFor } = require("./helpers/editor-identity-host.cjs");
const constraints = require("../plugins/constraints/constraints.js");

const ramp = (from, to) => ({ animated: true, keyframes: [{ frame: 0, value: from, tween: 1 }, { frame: 60, value: to, tween: 1 }] });
const still = { animated: false, keyframes: [{ frame: 0, value: 0, tween: 1 }] };
const group = properties => ({ type: 5, properties, objects: [] });
const clipOf = (object, start, length) => ({ start, length, properties: {}, object: { type: 4, properties: {}, effects: [], objects: [object] } });

function fixture(t) {
  const c = host(), { PZ } = c;
  c.DOMAIN = "";
  c.fetch = async () => ({ text: async () => "" });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../plugins/core/clip-keyframe-shift.js"), "utf8"), c);
  const holder = {};
  constraints.activate({ PZ, window: { THREE: c.THREE, get CM() { return holder.editor; } },
    apis: { propertyControls: { register: () => () => {} }, modules: {
      createRequire: (_getAsset, options) => createRequire(path.resolve(__dirname, "..", options.root, "entry.js")),
    } } });
  t.after(() => constraints.deactivate());
  const open = data => { const project = new PZ.project(); project.ui = { onChanged: new PZ.observable() }; project.load(JSON.parse(JSON.stringify(data))); return project; };
  const project = open({ assets: {}, media: [], sequence: { length: 100, properties: { resolution: [128, 72] }, clipLinks: { links: {}, seed: 0 }, audioTracks: [], videoTracks: [
    { type: 0, clips: [clipOf(group({ zoidiumId: "driver", position: { objects: [ramp(0, 60), still, still] } }), 10, 60)] },
    { type: 0, clips: [clipOf(group({ zoidiumFollow: "driver" }), 0, 100)] }] } });
  const editor = holder.editor = editorFor(PZ, project), [target] = project.sequence.videoTracks;
  const tracks = Object.create(PZ.ui.timeline.tracks.prototype);
  tracks.timeline = { sequence: project.sequence, editor };
  Object.defineProperty(tracks, "sequence", { value: project.sequence });
  tracks.linkAfterCreation = tracks.unlinkBeforeDeletion = () => {};
  const operation = run => { editor.history.startOperation(); run(); editor.history.finishOperation(); };
  const splitAt = frame => operation(() => {
    const list = { children: [{}], parentElement: null }, row = list.children[0];
    tracks.videoContainer = row.parentElement = list;
    row.children = Array.from(target.clips, clip => ({ pz_object: clip, parentElement: row }));
    editor.playback.currentFrame = frame;
    tracks.splitClips(row.children.filter(e => frame > e.pz_object.start && frame < e.pz_object.start + e.pz_object.length));
  });
  const positions = (from = project, frames = [0, 10, 29, 39, 40, 41, 55, 69, 90]) => {
    const scene = from.sequence.videoTracks[1].clips[0].object;
    return frames.map(frame => { scene.update(frame); return Math.round(scene.objects[0].threeObj.position.x * 1e6) / 1e6; });
  };
  const driver = index => target.clips[index].object.objects[0].properties;
  return { PZ, project, editor, target, tracks, operation, splitAt, positions, open, driver };
}
const whole = [0, 0, 19, 29, 30, 31, 45, 59, 59];

test("Follow goes on in the second half after a split, undo, redo and reopen", t => {
  const { project, editor, target, splitAt, positions, open } = fixture(t);
  const before = JSON.stringify(target);
  assert.deepEqual(positions(), whole);
  splitAt(40);
  assert.deepEqual(positions(), whole, "split");
  splitAt(55); splitAt(29);
  assert.equal(target.clips.length, 4);
  assert.deepEqual(positions(), whole, "a half split again");
  const after = JSON.stringify(target);
  assert.deepEqual(positions(open(project)), whole, "reopen");
  for (let i = 0; i < 3; i += 1) editor.history.undo();
  assert.equal(JSON.stringify(target), before);
  assert.deepEqual(positions(), whole, "undo");
  for (let i = 0; i < 3; i += 1) editor.history.redo();
  assert.equal(JSON.stringify(target), after);
  assert.deepEqual(positions(), whole, "redo");
});

test("a gap holds the part before it, and the rest is used when the first part is deleted", t => {
  const { editor, tracks, operation, splitAt, positions } = fixture(t);
  splitAt(40);
  operation(() => tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 1, start: 60 }));
  assert.deepEqual(positions(undefined, [39, 40, 59, 60, 70, 95]), [29, 29, 29, 30, 40, 59]);
  operation(() => tracks.deleteClip({ type: 0, oldTrackIdx: 0, oldIdx: 0 }));
  assert.deepEqual(positions(undefined, [20, 60, 70]), [30, 30, 40]);
  editor.history.undo();
  assert.deepEqual(positions(undefined, [20, 59, 60]), [10, 29, 30]);
});

test("a copy of the target clip is not a part of it", t => {
  const { target, tracks, operation, splitAt, positions, driver } = fixture(t);
  splitAt(40);
  // A duplicate of the second half, as with an Alt drag, and a pasted one.
  operation(() => tracks.createClip({ type: 0, newTrackIdx: 0, newIdx: 2, start: 70, length: 10, data: target.clips[1] }));
  operation(() => tracks.createClip({ type: 0, newTrackIdx: 0, newIdx: 3, start: 80, length: 10, data: JSON.parse(JSON.stringify(target.clips[1])) }));
  const ids = [0, 1, 2, 3].map(index => driver(index).zoidiumId.get());
  assert.equal(new Set(ids).size, 4);
  assert.deepEqual([0, 1, 2, 3].map(index => driver(index).zoidiumSplitFrom.get()), ["", "driver", "", ""]);
  assert.deepEqual(positions(undefined, [69, 70, 85]), [59, 59, 59]);
});

test("a follower of the second half stays on it", t => {
  const { project, splitAt, positions, driver } = fixture(t);
  splitAt(40);
  project.sequence.videoTracks[1].clips[0].object.objects[0].properties.zoidiumFollow.set(driver(1).zoidiumId.get());
  assert.deepEqual(positions(undefined, [20, 40, 50]), [30, 30, 40]);
  splitAt(55);
  assert.deepEqual(positions(undefined, [20, 40, 55, 69]), [30, 30, 45, 59]);
});
