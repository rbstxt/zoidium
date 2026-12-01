"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { installTimelineClipMove, insertionIndex, proxyRange } =
  require("../plugins/core/timeline-clip-move");
const {
  setup, pointer, placeProxy, videoTrack, serialize,
} = require("./helpers/timeline-track-fixture.cjs");

// The module loads before the track-insert module in the runtime, so the
// insert wrapper stays outermost and plans the drop first.
function installBeforeDropWrapper() {
  return Tracks => installTimelineClipMove({ ui: { timeline: { tracks: Tracks } } });
}

function linkClips(sequence, clips) {
  const link = { key: String(sequence.clipLinks.seed), clips };
  sequence.clipLinks.links[link.key] = link;
  for (const clip of clips) clip.link = link;
  return link;
}

// The reported gesture: a Scene clip and a Camera+ clip at the same time on
// one track, linked, dragged together.
function linkedPairOnOneTrack(context, delta) {
  const scene = context.tracks.addClip(videoTrack(context.tracks, 1), "SCENE", 100, 100);
  const camera = context.tracks.addClip(videoTrack(context.tracks, 1), "CAMERA", 100, 100);
  context.tracks.addClip(videoTrack(context.tracks, 2), "OTHER", 0, 60);
  const link = linkClips(context.sequence, [scene, camera]);
  const sceneProxy = context.tracks.makeProxy(scene);
  const cameraProxy = context.tracks.makeProxy(camera);
  placeProxy(context.tracks, sceneProxy, 1, 100 + delta);
  placeProxy(context.tracks, cameraProxy, 1, 100 + delta);
  return { scene, camera, link, proxies: [sceneProxy, cameraProxy] };
}

function drag(context, proxies) {
  const dragContext = context.drag(proxies);
  dragContext.clipDragStart({ type: "mousedown" });
  pointer(dragContext, 60);
  return dragContext;
}

test("proxyRange reads the dropped frames from the proxy style", () => {
  const timeline = { pxToFrame: px => Math.round(px / 2) };
  const proxy = { style: { left: "40px", width: "20px" } };
  assert.deepEqual(proxyRange(proxy, timeline), { start: 20, length: 10 });
  const unstyled = { style: {}, pz_start: 30, pz_length: 12 };
  assert.deepEqual(proxyRange(unstyled, timeline), { start: 30, length: 12 });
});

test("insertionIndex stops at the drop and skips the dropped clip", () => {
  const clips = [{ start: 0 }, { start: 50 }, { start: 100 }, { start: 150 }];
  assert.equal(insertionIndex(clips, null, 100), 2);
  assert.equal(insertionIndex(clips, clips[1], 100), 1, "the dropped clip is not counted");
  assert.equal(insertionIndex(clips, clips[0], 0), 0);
  assert.equal(insertionIndex(clips, null, 500), 4);
});

test("one dropped clip keeps the host move path", () => {
  const context = setup({ preInstall: installBeforeDropWrapper() });
  const clip = context.tracks.addClip(videoTrack(context.tracks, 0), "SOLO", 10, 30);
  const proxy = context.tracks.makeProxy(clip);
  placeProxy(context.tracks, proxy, 1, 10);
  const dragContext = drag(context, [proxy]);

  dragContext.clipDragEnd({ type: "mouseup", altKey: false, shiftKey: false });

  assert.equal(context.tracks.moveCalls.length, 1, "the host sees the single clip drop");
  assert.equal(context.tracks.moveCalls[0].proxies.length, 1);
  assert.equal(videoTrack(context.tracks, 1).clips[0], clip);
  assert.equal(clip.start, 10);
});

test("a linked pair on one track keeps both clips at the new time", () => {
  const context = setup({ preInstall: installBeforeDropWrapper() });
  const { scene, camera, link, proxies } = linkedPairOnOneTrack(context, 20);
  const before = serialize(context.sequence);
  const dragContext = drag(context, proxies);

  dragContext.clipDragEnd({ type: "mouseup", altKey: false, shiftKey: false });

  assert.equal(context.tracks.moveCalls.length, 0, "the module moves the dropped clips itself");
  assert.equal(context.tracks.moveClipCalls.length, 2, "one host move per dropped clip");
  assert.deepEqual(videoTrack(context.tracks, 1).clips.map(clip => clip.name).sort(),
    ["CAMERA", "SCENE"]);
  assert.equal(scene.start, 120);
  assert.equal(camera.start, 120);
  assert.equal(scene.link, link, "the link survives");
  assert.equal(camera.link, link);
  assert.equal(link.clips.length, 2);
  assert.equal(context.history.undoStack.length, 1, "the drop is one undo step");

  assert.equal(context.history.undo(), true);
  assert.deepEqual(serialize(context.sequence), before, "undo restores both clips");
  assert.equal(context.history.redo(), true);
  assert.deepEqual(videoTrack(context.tracks, 1).clips.map(clip => clip.start), [120, 120]);
  assert.equal(scene.link, camera.link, "redo keeps the link");
});

test("a linked pair dropped on a new track keeps both clips and the neighbour", () => {
  const context = setup({ preInstall: installBeforeDropWrapper() });
  const scene = context.tracks.addClip(videoTrack(context.tracks, 1), "SCENE", 100, 100);
  const camera = context.tracks.addClip(videoTrack(context.tracks, 1), "CAMERA", 100, 100);
  const neighbour = context.tracks.addClip(videoTrack(context.tracks, 1), "NEIGHBOUR", 150, 250);
  const link = linkClips(context.sequence, [scene, camera]);
  const sceneProxy = context.tracks.makeProxy(scene);
  const cameraProxy = context.tracks.makeProxy(camera);
  placeProxy(context.tracks, sceneProxy, 1, 120);
  placeProxy(context.tracks, cameraProxy, 1, 120);
  const dragContext = drag(context, [sceneProxy, cameraProxy]);

  dragContext.clipDragEnd({ type: "mouseup", altKey: false, shiftKey: false });

  assert.equal(context.tracks.createdTracks.length, 1, "one new row for the overlapping drop");
  assert.equal(context.tracks.createdTracks[0].newTrackIdx, 2);
  assert.deepEqual(videoTrack(context.tracks, 2).clips.map(clip => clip.name).sort(),
    ["CAMERA", "SCENE"]);
  assert.equal(scene.start, 120);
  assert.equal(camera.start, 120);
  assert.deepEqual(videoTrack(context.tracks, 1).clips, [neighbour], "the neighbour keeps its row");
  assert.equal(neighbour.start, 150);
  assert.equal(neighbour.length, 250);
  assert.equal(scene.link, link);
  assert.equal(context.history.undoStack.length, 1, "the row and the moves are one undo step");

  assert.equal(context.history.undo(), true);
  assert.equal(context.sequence.videoTracks.length, 3, "undo removes the new row");
  assert.deepEqual(videoTrack(context.tracks, 1).clips, [scene, camera, neighbour]);
  assert.equal(scene.start, 100);
  assert.equal(context.history.redo(), true);
  assert.equal(context.sequence.videoTracks.length, 4, "redo recreates the row");
  assert.equal(scene.start, 120);
  assert.equal(scene.link, camera.link);
});

test("a copy drop keeps the host path so the copies share one link", () => {
  const context = setup({ preInstall: installBeforeDropWrapper() });
  const scene = context.tracks.addClip(videoTrack(context.tracks, 1), "SCENE", 100, 100);
  const camera = context.tracks.addClip(videoTrack(context.tracks, 1), "CAMERA", 100, 100);
  linkClips(context.sequence, [scene, camera]);
  const sceneProxy = context.tracks.makeProxy(scene);
  const cameraProxy = context.tracks.makeProxy(camera);
  placeProxy(context.tracks, sceneProxy, 1, 140);
  placeProxy(context.tracks, cameraProxy, 1, 140);
  const dragContext = drag(context, [sceneProxy, cameraProxy]);

  dragContext.clipDragEnd({ type: "mouseup", altKey: true, shiftKey: false });

  assert.equal(context.tracks.moveCalls.length, 1, "the host handles the copy drop");
  assert.equal(context.tracks.moveCalls[0].createOnly, true);
  assert.equal(context.tracks.moveCalls[0].proxies.length, 2);
});

// The reported clips carry the real layer payloads: a Scene layer clip and a
// Camera+ clip, which is a Scene layer that holds one Camera+ object. The
// timeline move only reads start, length, the property list and the link, so
// the test gives each clip those payloads and checks the drop through them.
test("the reported Scene and Camera+ clips keep both payloads and the link", () => {
  const harness = require("./camera-plus-harness.js");
  const cameraContext = harness.createContext();
  const runtime = harness.loadRuntime();
  runtime.activate(cameraContext.context);
  try {
    const cameraObject = cameraContext.registry.instantiate("zoidium:camera-plus/camera");
    const sceneLayer = new cameraContext.PZ.layer.scene();
    sceneLayer.push(cameraObject);

    const context = setup({ preInstall: installBeforeDropWrapper() });
    const scene = context.tracks.addClip(videoTrack(context.tracks, 1), "SCENE", 100, 100);
    const camera = context.tracks.addClip(videoTrack(context.tracks, 1), "CAMERA", 100, 100);
    scene.layer = sceneLayer;
    camera.layer = sceneLayer;
    scene.properties = sceneLayer.properties;
    camera.properties = cameraObject.properties;
    const link = linkClips(context.sequence, [scene, camera]);
    const before = serialize(context.sequence);
    const sceneProxy = context.tracks.makeProxy(scene);
    const cameraProxy = context.tracks.makeProxy(camera);
    placeProxy(context.tracks, sceneProxy, 1, 120);
    placeProxy(context.tracks, cameraProxy, 1, 120);
    const dragContext = drag(context, [sceneProxy, cameraProxy]);

    dragContext.clipDragEnd({ type: "mouseup", altKey: false, shiftKey: false });

    assert.equal(context.tracks.moveCalls.length, 0, "the module resolves the drop, not the host pass");
    assert.equal(context.tracks.moveClipCalls.length, 2, "one host move per dropped clip");
    assert.deepEqual(videoTrack(context.tracks, 1).clips.map(clip => clip.name).sort(),
      ["CAMERA", "SCENE"], "both clips stay on the row");
    assert.equal(scene.start, 120);
    assert.equal(camera.start, 120);
    assert.equal(scene.layer, sceneLayer, "the Scene payload stays on its clip");
    assert.equal(camera.layer, sceneLayer, "the Camera+ payload stays on its clip");
    assert.equal(camera.properties.name.get(), "Camera+", "the Camera+ name is unchanged");
    assert.equal(scene.link, link);
    assert.equal(camera.link, link);
    assert.equal(context.history.undoStack.length, 1, "the drop is one undo step");
    assert.equal(context.history.undo(), true);
    assert.deepEqual(serialize(context.sequence).videoTracks.map(track => track.clips),
      before.videoTracks.map(track => track.clips), "undo restores the original timeline");
  } finally {
    runtime.deactivate();
  }
});

