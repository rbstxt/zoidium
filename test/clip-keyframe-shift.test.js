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

// A clip whose layer counts time from the clip start, with CM3's own split.
function clockFixture() {
  class PropertyList {
    constructor(parent) { this.parent = parent; }
    load(data) { if (data && "speed" in data) this.speed = data.speed; }
    toJSON() { return Object.fromEntries(Object.keys(this).filter(k => k !== "parent").map(k => [k, this[k]])); }
  }
  class Layer {
    constructor(clocked) { if (clocked) this.zoidiumClipClock = true; this.type = 1; this.properties = new PropertyList(this); }
    load(data) { this.properties.load(data?.properties); }
    toJSON() { return { type: this.type, properties: this.properties, effects: this.effects }; }
    traverse(visit) { visit(this); for (const effect of this.effects || []) visit(effect); }
  }
  class VideoClip {
    constructor() { this.properties = new PropertyList(this); }
    forEachItemOfType() {}
    getAddress() { return this; }
    toJSON() { return { start: this.start, length: this.length, properties: this.properties, object: this.object }; }
  }
  const history = [];
  let loading;
  class Tracks {
    createClip(params) {
      const { data } = params;
      const clip = new VideoClip();
      Object.assign(clip, { start: params.start, length: params.length });
      clip.properties.load(data.properties);
      clip.object = new Layer(clocked);
      clip.object.load(data.object);
      // An effect reads its data after its file arrives.
      loading = Promise.resolve().then(() => {
        clip.object.effects = (data.object.effects || []).map(saved => {
          const effect = new Layer(true);
          effect.load(saved);
          return effect;
        });
      });
      clips.splice(params.newIdx, 0, clip);
    }
    moveClip(params) {
      const clip = clips[params.oldIdx];
      for (const name of ["start", "length"]) if (params[name] !== undefined) [clip[name], params[name]] = [params[name], clip[name]];
      clip.forEachItemOfType(Object, () => {});
      if (params.offset) params.offset = -params.offset;
      history.push(() => this.moveClip({ ...params }));
    }
    splitClips([{ pz_object: clip, at }]) {
      const idx = clips.indexOf(clip);
      this.createClip({ type: 0, newTrackIdx: 0, newIdx: idx + 1, start: clip.start + at, length: clip.length, data: clip });
      this.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: idx + 1, newTrackIdx: 0, newIdx: idx + 1, length: clip.length - at, offset: -at });
      this.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: idx, length: at });
    }
  }
  let clocked = true;
  const clips = [];
  const PZ = { propertyList: PropertyList, clip: Object.assign(VideoClip, { video: VideoClip }), ui: { timeline: { tracks: Tracks } } };
  assert.equal(install(PZ), true);
  const tracks = new Tracks();
  tracks.timeline = {
    sequence: { videoTracks: [{ clips }], audioTracks: [], addressLookup: clip => clip },
    editor: { history: { pushCommand: (run, params) => history.push(() => run(params)) } },
  };
  const layer = { type: 1, properties: { speed: 2 }, effects: [{ type: 1, properties: { speed: 3 } }] };
  const add = async (data = {}, isClocked = true) => {
    clocked = isClocked;
    tracks.createClip({ type: 0, newTrackIdx: 0, newIdx: clips.length, start: 0, length: 100,
      data: { properties: {}, object: layer, ...data } });
    await loading;
    return clips.at(-1);
  };
  const undo = count => { for (const command of history.splice(-count).reverse()) command(); };
  return { clips, tracks, history, add, undo, settle: () => loading };
}
const text = value => JSON.stringify(value);
const offsetOf = object => object.properties.zoidiumClockOffset;

test("the second half of a split keeps the clock of the whole clip", async () => {
  const { clips, tracks, add, settle, history, undo } = clockFixture();
  const clip = await add(), before = text(clip);
  history.length = 0;
  tracks.splitClips([{ pz_object: clip, at: 30 }]);
  await settle();
  const [left, right] = clips;
  assert.equal(offsetOf(left.object), undefined);
  assert.equal(offsetOf(right.object), 30, "a layer that read its data at once");
  assert.equal(offsetOf(right.object.effects[0]), 30, "an effect that read its data later");
  assert.deepEqual([offsetOf(right), left.properties.zoidiumClockEnd], [30, 100], "time effects can read past the cut");
  assert.deepEqual(Object.keys(right.object.properties), ["parent", "speed"], "the offset is not a property");

  tracks.splitClips([{ pz_object: right, at: 20 }]);
  await settle();
  assert.deepEqual(clips.map(c => offsetOf(c.object)), [undefined, 30, 50], "a second split adds up");
  assert.equal(clips[1].properties.zoidiumClockEnd, 100);
  const [, , third] = JSON.parse(text(clips));
  assert.equal(third.object.properties.zoidiumClockOffset, 50, "saved");
  const reopened = await add(third);
  assert.equal(offsetOf(reopened.object), 50);
  assert.equal(text(reopened.object), text(clips[2].object));

  // Undo of the two commands of CM3 and of the source end.
  undo(history.length);
  clips.length = 1;
  assert.equal(text(clip), before, "undo gives the exact old data");
});

test("a start trim and its way back leave no trace; other moves leave the clock alone", async () => {
  const { tracks, add } = clockFixture();
  const clip = await add(), before = text(clip);
  const move = params => tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 0, ...params });
  move({ start: 12, length: 88, offset: -12 });
  assert.deepEqual([offsetOf(clip.object), offsetOf(clip)], [12, 12]);
  move({ start: 0, length: 100, offset: 12 });
  assert.equal(text(clip), before);
  move({ start: 0, length: 110, offset: 10 });
  assert.equal(offsetOf(clip.object), -10, "a start moved to the left adds frames before the old start");
  move({ length: 100, offset: -10 });
  move({ start: 40 });
  move({ start: 0, length: 60 });
  move({ length: 100, scale: 2 });
  assert.equal(text(clip), before);
});

test("an object without a clock gets no offset", async () => {
  const { clips, tracks, add, settle } = clockFixture();
  const clip = await add({}, false);
  tracks.splitClips([{ pz_object: clip, at: 30 }]);
  await settle();
  assert.equal(offsetOf(clips[1].object), undefined);
  assert.equal(JSON.parse(text(clips[1])).object.properties.zoidiumClockOffset, undefined);
});

test("splitClips skips clips at their start or end boundary individually", () => {
  const { tracks } = clockFixture();
  const received = [];
  const base = Object.getPrototypeOf(tracks);
  tracks.timeline.editor.playback = { currentFrame: 0 };
  const clipA = { start: 0, length: 60 };
  const clipB = { start: 30, length: 60 };
  const elA = { pz_object: clipA };
  const elB = { pz_object: clipB };
  // Wrap the inner native splitClips via a fresh prototype install.
  class SplitTracks {
    createClip() {}
    moveClip() {}
    splitClips(elements) { received.push(Array.from(elements, el => el.pz_object)); }
  }
  const PZ = { clip: Object, ui: { timeline: { tracks: SplitTracks } } };
  assert.equal(install(PZ), true);
  const instance = new SplitTracks();
  instance.timeline = { editor: { playback: { currentFrame: 0 } } };
  instance.splitClips([elA]);
  assert.deepEqual(received, [], "playhead at clip start skips split");
  instance.timeline.editor.playback.currentFrame = 60;
  instance.splitClips([elA, elB]);
  assert.deepEqual(received, [[clipB]], "only the interior clip splits");
  assert.ok(base);
});
