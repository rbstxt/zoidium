"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { eachKeyframe, install } = require("../plugins/core/clip-keyframe-shift.js");

const key = (frame, value = 0) => ({ frame, value });

// Models CM3: a layer reads its data at once, an effect after its file arrives.
function fixture() {
  class Clip {
    constructor(data) { Object.assign(this, { link: null }, data); }
    forEachItemOfType(type, visit) { for (const part of Object.values(this.object)) visit(part); }
    toJSON() { return { start: this.start, length: this.length, link: this.link?.key ?? null, object: this.object }; }
  }
  class Tracks {
    createClip(params) {
      this.received = params;
      const clip = new Clip({ start: params.start, length: params.length });
      const source = params.data.object;
      clip.object = { layer: { keyframes: source.layer.keyframes.map(k => ({ ...k })) } };
      clip.loading = Promise.resolve().then(() => {
        clip.object.effect = { keyframes: source.effect.keyframes.map(k => ({ ...k })) };
      });
      this.timeline.sequence.videoTracks[params.newTrackIdx].clips.splice(params.newIdx, 0, clip);
    }
    moveClip(params) {
      if (this.refuse) return;
      params.newTrackIdx ??= params.oldTrackIdx; params.newIdx ??= params.oldIdx;
      this.moves.push({ ...params });
      const clip = this.timeline.sequence.videoTracks[params.newTrackIdx].clips[params.newIdx];
      const each = change => clip.forEachItemOfType(Object, list => list.keyframes.forEach(change));
      if (params.offset) { each(k => { k.frame += params.offset; }); params.offset = -params.offset; }
      if (params.scale) { each(k => { k.frame *= params.scale; }); params.scale = 1 / params.scale; }
    }
    moveClipProxies(moves) { for (const move of moves) this.moveClip(move); }
  }
  const PZ = { clip: Clip, ui: { timeline: { tracks: Tracks } } };
  assert.equal(install(PZ), true);
  assert.equal(install(PZ), false, "installs once");
  const source = new Clip({ start: 0, length: 60, link: { key: 4 },
    object: { layer: { keyframes: [key(0), key(40)] }, effect: { keyframes: [key(0), key(40)] } } });
  const clips = [source], tracks = new Tracks();
  tracks.moves = []; tracks.timeline = { sequence: { videoTracks: [{ clips }], audioTracks: [] } };
  return { tracks, clips, source };
}
const frames = part => part.keyframes.map(k => k.frame);

test("a cut moves the keyframes of effects that load later", async () => {
  const { tracks, clips, source } = fixture();
  const params = { type: 0, newTrackIdx: 0, newIdx: 1, start: 20, length: 40, data: source };
  tracks.createClip(params);
  assert.equal(params.data, source, "the caller's parameters stay as they were");
  assert.equal(tracks.received.data.link, source.link);
  tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 1, start: 20, length: 40, offset: -20 });
  await clips[1].loading;
  assert.deepEqual(frames(clips[1].object.layer), [-20, 20]);
  assert.deepEqual(frames(clips[1].object.effect), [-20, 20]);
  assert.deepEqual([frames(source.object.layer), frames(source.object.effect)], [[0, 40], [0, 40]]);

  // Once loaded, a move must not touch the data again.
  tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 1, start: 20, length: 40, offset: 20 });
  assert.deepEqual(frames(clips[1].object.effect), [0, 40]);
});

test("undo data is shifted in the same way, also when the clip is stretched", async () => {
  const { tracks, clips, source } = fixture();
  const data = JSON.parse(JSON.stringify(source));
  tracks.createClip({ type: 0, newTrackIdx: 0, newIdx: 1, start: 20, length: 40, data });
  tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 1, offset: -10, scale: 2 });
  await clips[1].loading;
  assert.deepEqual(frames(clips[1].object.layer), [-20, 60]);
  assert.deepEqual(frames(clips[1].object.effect), [-20, 60]);
});

test("a clip trimmed by its neighbour moves its keyframes back, not forward", () => {
  const { tracks } = fixture();
  tracks.moveClipProxies([
    { type: 0, oldTrackIdx: 0, newTrackIdx: 0, oldIdx: 0, offset: 5 },
    { type: 0, oldTrackIdx: 0, oldIdx: 0, offset: 20 },
    { type: 0, oldTrackIdx: 0, oldIdx: 0, offset: -7 },
    { type: 0, oldTrackIdx: 0, oldIdx: 0, length: 30 },
  ]);
  assert.deepEqual(tracks.moves.map(move => move.offset), [5, -20, -7, undefined]);
  assert.equal(Object.hasOwn(tracks, "moveClip"), false);
  tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 0, offset: 20 });
  assert.equal(tracks.moves.at(-1).offset, 20, "other moves keep their offset");
});

test("keyframes listed under two objects move once, and other frame data moves with them", () => {
  const { tracks, clips, source } = fixture();
  const shared = { keyframes: [key(0), key(40)] }, calls = [];
  // A Text layer reaches the properties of its shape in two ways.
  Object.getPrototypeOf(source).forEachItemOfType = (type, visit) => { visit(shared); visit(shared); };
  source.object = { traverse(visit) { visit(this); }, zoidiumMoveFrames(...args) { calls.push([...args, frames(shared)]); } };

  tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 0, offset: -10 });
  assert.deepEqual(frames(shared), [-10, 30]);
  tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 0, offset: 10, scale: 2 });
  assert.deepEqual(frames(shared), [0, 80]);
  assert.deepEqual(calls, [[-10, 1, [0, 40]], [10, 2, [-10, 30]]], "once for each move, before the keyframes");
  assert.equal(Object.hasOwn(clips[0], "forEachItemOfType"), false);

  tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 0, start: 30 });
  tracks.refuse = true;
  tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 0, offset: -10 });
  assert.equal(calls.length, 2, "a plain move or a refused move leaves the data alone");
});
