"use strict";

// The host timeline drop, exercised with the real CM3 timeline code. These
// checks need the staged CM3 cache, so they skip in a checkout without it.
//
// The failing gesture: two linked clips are dropped together. A Scene and a
// Camera+ clip can share a track, and linked clips keep their relative time,
// so the two dropped clips overlap each other. The host drop moved the clips
// with indices it read once, then trimmed everything the drop covered,
// including the other dropped clip. One clip was removed and the link was
// dissolved. With a third dropped clip on another track the stale index also
// asked createClip for a split remainder past the end of the clip list, which
// threw while the clip element was created.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { host } = require("./helpers/editor-identity-host.cjs");
const { installTimelineClipMove, insertionIndex } =
  require("../plugins/core/timeline-clip-move");

const root = path.resolve(__dirname, "..");
const cache = process.env.ZOIDIUM_RESOURCE_DIR || path.join(root, ".zoidium-resources");
const hasCache = ["three.r91.min.js", "core-1.0.102.js", "ui-1.0.72.js"]
  .every(file => fs.existsSync(path.join(cache, file)));
const skip = !hasCache && "the CM3 resource cache is not staged";

function element(label) {
  const node = {
    label, style: {}, children: [], pz_object: null, top: 0, height: 40, classes: new Set(),
    appendChild(child) {
      if (child.parentElement) child.parentElement.removeChild(child);
      child.parentElement = node;
      node.children.push(child);
      return child;
    },
    insertBefore(child, before) {
      if (child.parentElement) child.parentElement.removeChild(child);
      const index = before ? node.children.indexOf(before) : -1;
      node.children.splice(index < 0 ? node.children.length : index, 0, child);
      child.parentElement = node;
      return child;
    },
    removeChild(child) {
      const index = node.children.indexOf(child);
      if (index >= 0) node.children.splice(index, 1);
      child.parentElement = null;
    },
    remove() {
      if (node.parentElement) node.parentElement.removeChild(node);
      node.removed = true;
    },
    getBoundingClientRect() {
      return { top: node.top, height: node.height, left: 0, width: 800 };
    },
    getElementsByClassName(name) {
      const parts = String(name).split(/\s+/).filter(Boolean);
      const found = [];
      const walk = parent => {
        for (const child of parent.children) {
          if (child.classList && parts.every(part => child.classList.contains(part))) found.push(child);
          walk(child);
        }
      };
      walk(node);
      return found;
    },
    querySelectorAll(selector) { return node.getElementsByClassName(selector.replace(/^\./, "")); },
  };
  // Class membership is tracked for real, so a drag can select one clip and the
  // native drag's "clip selected" queries see it. The clip/proxy split keeps
  // the older fixtures working: a proxy is never a plain clip element.
  node.classList = {
    add(name) { node.classes.add(name); },
    remove(name) { node.classes.delete(name); },
    contains(name) {
      if (node.classes.has(name)) return true;
      if (name === "proxy") return node.proxy === true;
      if (name === "clip") return node.proxy !== true;
      return false;
    },
  };
  return node;
}

function createHistory() {
  const undoStack = [], redoStack = [];
  let operation = null;
  const replay = commands => {
    operation = [];
    for (let index = commands.length - 1; index >= 0; index -= 1) commands[index].fn(commands[index].arg);
  };
  return {
    undoStack, redoStack,
    get operation() { return operation; },
    startOperation() { operation = []; },
    pushCommand(fn, arg) { operation.push({ fn, arg }); },
    finishOperation(redo) {
      if (operation.length) {
        if (redo === true) redoStack.push(operation);
        else undoStack.push(operation);
      }
      operation = null;
    },
    undo() { const commands = undoStack.pop(); if (!commands) return false; replay(commands); if (operation.length) redoStack.push(operation); operation = null; return true; },
    redo() { const commands = redoStack.pop(); if (!commands) return false; replay(commands); if (operation.length) undoStack.push(operation); operation = null; return true; },
  };
}

function setup({ video = 4 } = {}) {
  const context = host();
  const PZ = context.PZ;
  PZ.schedule.analyzeSequence = () => {};
  // The timeline paths only need the clip timing, the link and the property
  // list. Skip media decoding so the test needs no decoder or WebGL.
  PZ.clip.video.prototype.load = function load(data) {
    this.start = data.start;
    this.length = data.length;
    this.properties.load();
    // A clip payload is either a live clip or the plain object the history
    // inverse stores.
    const name = data.properties && data.properties.name;
    if (name && typeof name.get === "function") this.properties.name.set(name.get());
    else if (name && Array.isArray(name.keyframes) && name.keyframes.length) {
      this.properties.name.set(name.keyframes[0].value);
    }
    return Promise.resolve();
  };
  PZ.clip.video.prototype.unload = function unload() {};
  PZ.clip.video.prototype.toJSON = function toJSON() {
    return {
      start: this.start, length: this.length, object: { type: 0 }, link: this.link,
      properties: { name: { animated: false, keyframes: [{ value: this.properties.name.get(), frame: 0, tween: 1 }] } },
    };
  };

  const project = new PZ.project();
  project.sequence.properties.load();
  const sequence = project.sequence;
  sequence.clipLinks = new PZ.clipLinks(sequence);
  const history = createHistory();
  const tracks = Object.create(PZ.ui.timeline.tracks.prototype);
  const videoContainer = element("video");
  const audioContainer = element("audio");
  const rootElement = element("root");
  const document = {
    createElement: tag => element(tag),
    addEventListener() {}, removeEventListener() {},
  };
  context.document = document;
  tracks.timeline = {
    sequence, editor: { history }, updateZoom() {},
    pxToFrame: px => Math.round(px), frameToPx: frames => frames,
    zoom: 1,
    scrollBar: { scrollLeft: 0 },
    keepInView() {},
  };
  tracks.sequence = sequence;
  tracks.el = rootElement;
  tracks.el.focus = () => {};
  tracks.container = rootElement;
  tracks.videoContainer = videoContainer;
  tracks.audioContainer = audioContainer;
  tracks.verticalZoom = () => {};
  tracks.zoom = () => {};
  tracks.snap = frame => Math.round(frame);
  tracks.selection = [];
  tracks.clip_drag = { addElts() {} };
  tracks.handle_drag = { addElts() {} };
  tracks.updateSequenceLength = () => {};

  const videoRows = [];
  for (let index = 0; index < video; index += 1) {
    const track = new PZ.track.video();
    sequence.videoTracks.push(track);
    const node = element("V" + (index + 1));
    node.pz_object = track;
    node.top = (video - 1 - index) * 40;
    node.style.top = String(node.top);
    node.style.height = "40px";
    videoContainer.appendChild(node);
    videoRows.push(node);
  }
  audioContainer.style.top = "200px";
  audioContainer.scrollTop = 0;
  videoContainer.scrollTop = 0;
  // The real tracks instance registers these watchers when the sequence loads.
  sequence.ui.onClipCreated.watch(tracks.clipCreated.bind(tracks));
  sequence.ui.onClipDeleted.watch(tracks.clipDeleted.bind(tracks));
  sequence.ui.onClipMoved.watch(tracks.clipMoved.bind(tracks));
  // A new row gets a row element, as the native trackCreated handler builds.
  // The label column is not part of the drop, so it is left out.
  sequence.ui.onTrackCreated.watch(event => {
    const list = event.type === 0 ? sequence.videoTracks : sequence.audioTracks;
    const container = event.type === 0 ? videoContainer : audioContainer;
    const rows = event.type === 0 ? videoRows : [];
    const node = element("row");
    node.pz_object = list[event.newTrackIdx];
    node.top = 0;
    node.style.top = "0px";
    node.style.height = "40px";
    container.insertBefore(node, container.children[event.newTrackIdx] || null);
    rows.splice(event.newTrackIdx, 0, node);
  });
  sequence.ui.onTrackDeleted.watch(event => {
    const container = event.type === 0 ? videoContainer : audioContainer;
    const node = container.children[event.oldTrackIdx];
    if (node) node.remove();
  });

  function videoClip(trackIndex, start, length, name) {
    const clip = new PZ.clip.video(0);
    clip.start = start;
    clip.length = length;
    sequence.videoTracks[trackIndex].clips.push(clip);
    clip.properties.load();
    clip.properties.name.set(name);
    const node = element(name);
    node.pz_object = clip;
    node.style.left = String(start);
    node.style.width = String(length);
    videoRows[trackIndex].appendChild(node);
    return { clip, node, trackIndex };
  }
  // Mirrors the native link action: one link that holds both clips.
  function link(targets) {
    const key = sequence.clipLinks.generateKey();
    history.startOperation();
    for (const target of targets) tracks.linkClip({ clip: target.clip.getAddress(), link: key });
    history.finishOperation();
  }
  // Mirrors the native drag: one proxy per selected clip, appended to its
  // source row, then moved to the destination row and shifted by the drag.
  function proxyFor(target) {
    const proxy = element("proxy");
    proxy.proxy = true;
    proxy.pz_clip = target.node;
    proxy.pz_object = target.clip;
    proxy.pz_type = 0;
    proxy.pz_start = target.clip.start;
    proxy.pz_length = target.clip.length;
    proxy.pz_offset = target.clip.offset;
    proxy.style.left = String(target.clip.start);
    proxy.style.width = String(target.clip.length);
    target.node.parentElement.appendChild(proxy);
    return proxy;
  }
  function place(proxy, row, deltaFrames) {
    proxy.remove();
    row.appendChild(proxy);
    proxy.style.left = String(proxy.pz_start + deltaFrames);
    proxy.style.width = String(proxy.pz_length);
  }
  function drop(proxies, movedRight) {
    history.startOperation();
    tracks.moveClipProxies(proxies, false, movedRight);
    history.finishOperation();
  }
  // The real gesture: the pointer goes down on one clip element, the native
  // clipDragStart selects it and expands the link into one proxy per member,
  // clipDragUpdate moves the proxies, and clipDragEnd publishes the drop.
  function drag(target, { row, delta, shiftKey = false } = {}) {
    const dragContext = Object.create(PZ.ui.timeline.tracks.prototype);
    Object.assign(dragContext, {
      ctx: tracks,
      origin: { x: 0, y: 0 },
      currentPt: { x: 0, y: 0 },
    });
    const startEvent = {
      type: "mousedown", currentTarget: target.node, pageX: target.clip.start,
      pageY: videoRows[target.trackIndex].top + 20, shiftKey, altKey: false,
      stopPropagation() {}, preventDefault() {},
    };
    assert.notEqual(dragContext.clipDragStart(startEvent), false, "the native drag starts on the clip");
    const rowNode = row === undefined ? videoRows[target.trackIndex] : videoRows[row];
    const pageY = rowNode.top + 20;
    const pageX = target.clip.start + delta;
    dragContext.clipDrag({ pageX, pageY, shiftKey, altKey: false });
    dragContext.currentPt = { x: pageX, y: pageY };
    dragContext.clipDragUpdate();
    dragContext.clipDragEnd({ type: "mouseup", shiftKey, altKey: false, ctrlKey: false });
    return dragContext;
  }
  function names(trackIndex) {
    const result = [];
    for (const clip of sequence.videoTracks[trackIndex].clips) {
      result.push(`${clip.properties.name.get()}@${clip.start}+${clip.length}`);
    }
    return result;
  }
  return { PZ, sequence, tracks, history, videoRows, videoClip, link, proxyFor, place, drop, drag, names };
}

// The reported pair: a Scene clip and a Camera+ clip at the same time on one
// track. The layer type plays no part in the timeline move, so the test uses
// the native video clip for both and names them by role.
function linkedPairOnOneTrack(context) {
  const scene = context.videoClip(1, 100, 100, "SCENE");
  const camera = context.videoClip(1, 100, 100, "CAMERA");
  context.videoClip(2, 0, 60, "OTHER");
  context.link([scene, camera]);
  const sceneProxy = context.proxyFor(scene);
  const cameraProxy = context.proxyFor(camera);
  context.place(sceneProxy, context.videoRows[1], 20);
  context.place(cameraProxy, context.videoRows[1], 20);
  return [sceneProxy, cameraProxy];
}

test("the host drop removes one of two linked clips on one track", { skip }, () => {
  const context = setup();
  const proxies = linkedPairOnOneTrack(context);
  context.drop(proxies, true);
  assert.deepEqual(context.names(1), ["SCENE@120+100"],
    "the host drop treats the linked partner as an obstacle");
  assert.equal(Object.keys(context.sequence.clipLinks.links).length, 0,
    "the surviving clip is left without its link");
});

test("a linked pair on one track keeps both clips at the new time", { skip }, () => {
  const context = setup();
  installTimelineClipMove(context.PZ);
  const proxies = linkedPairOnOneTrack(context);
  const scene = proxies[0].pz_object;
  const camera = proxies[1].pz_object;
  const undoBefore = context.history.undoStack.length;
  context.drop(proxies, true);

  assert.deepEqual(context.names(1).sort(), ["CAMERA@120+100", "SCENE@120+100"]);
  assert.equal(scene.start, 120);
  assert.equal(camera.start, 120);
  assert.equal(scene.link, camera.link, "the link survives");
  assert.equal(scene.link.clips.length, 2);
  assert.equal(context.history.undoStack.length, undoBefore + 1, "the drop is one undo step");
});

test("a linked pair dropped over a long clip keeps both clips and trims the neighbour", { skip }, () => {
  const context = setup();
  installTimelineClipMove(context.PZ);
  const scene = context.videoClip(1, 100, 100, "SCENE");
  const camera = context.videoClip(1, 100, 100, "CAMERA");
  const neighbour = context.videoClip(2, 50, 300, "NEIGHBOUR");
  context.link([scene, camera]);
  const proxies = [context.proxyFor(scene), context.proxyFor(camera)];
  context.place(proxies[0], context.videoRows[2], 0);
  context.place(proxies[1], context.videoRows[2], 0);
  const undoBefore = context.history.undoStack.length;
  context.drop(proxies, false);

  assert.deepEqual(context.names(2),
    ["NEIGHBOUR@50+50", "CAMERA@100+100", "SCENE@100+100", "NEIGHBOUR@200+150"],
    "both dropped clips stay and the neighbour is split around them");
  assert.equal(neighbour.clip.length, 50);
  assert.equal(scene.link, camera.link);
  assert.equal(context.history.undoStack.length, undoBefore + 1);
});

test("undo and redo restore the linked pair and its track", { skip }, () => {
  const context = setup();
  installTimelineClipMove(context.PZ);
  const scene = context.videoClip(0, 10, 40, "SCENE");
  const camera = context.videoClip(1, 10, 40, "CAMERA");
  context.videoClip(2, 0, 200, "NEIGHBOUR");
  context.link([scene, camera]);
  const before = JSON.stringify(context.names(0)) + JSON.stringify(context.names(1)) +
    JSON.stringify(context.names(2));
  const proxies = [context.proxyFor(scene), context.proxyFor(camera)];
  context.place(proxies[0], context.videoRows[1], 60);
  context.place(proxies[1], context.videoRows[2], 60);
  context.drop(proxies, true);
  const after = JSON.stringify(context.names(0)) + JSON.stringify(context.names(1)) +
    JSON.stringify(context.names(2));
  assert.notEqual(after, before);

  assert.equal(context.history.undo(), true);
  assert.equal(JSON.stringify(context.names(0)) + JSON.stringify(context.names(1)) +
    JSON.stringify(context.names(2)), before, "undo restores both clips");
  assert.equal(scene.link, camera.link, "undo keeps the link");

  assert.equal(context.history.redo(), true);
  assert.equal(JSON.stringify(context.names(0)) + JSON.stringify(context.names(1)) +
    JSON.stringify(context.names(2)), after, "redo repeats the drop");
  assert.equal(scene.link, camera.link);
});

test("a third dropped clip no longer throws while the split remainder is created", { skip }, () => {
  // Three linked clips: two on V2 and one on V3, dropped right by 70 frames and
  // down one track. V1 holds a long clip the pair covers, so its pass asks for
  // a split remainder, and the clip that entered V2 asks for one past the end
  // of V2's clip list. The host reads both indices before either track changed.
  const build = () => {
    const context = setup({ video: 4 });
    context.videoClip(0, 20, 53, "A");
    const long = context.videoClip(0, 104, 130, "LONG");
    const scene = context.videoClip(1, 35, 121, "SCENE");
    const camera = context.videoClip(1, 172, 83, "CAMERA");
    const neighbour = context.videoClip(1, 276, 84, "V2TAIL");
    const upper = context.videoClip(2, 170, 107, "UPPER");
    context.videoClip(2, 298, 137, "UPPER2");
    context.link([scene, camera, upper]);
    const proxies = [scene, camera, upper].map(target => context.proxyFor(target));
    context.place(proxies[0], context.videoRows[0], 70);
    context.place(proxies[1], context.videoRows[0], 70);
    context.place(proxies[2], context.videoRows[1], 70);
    return { context, proxies, long, scene, camera, neighbour, upper };
  };

  const hostDrop = build();
  assert.throws(() => hostDrop.context.drop(hostDrop.proxies, true),
    /Cannot read properties of undefined \(reading 'properties'\)/,
    "the host drop throws while the split remainder's clip element is created");

  const fixed = build();
  installTimelineClipMove(fixed.context.PZ);
  fixed.context.drop(fixed.proxies, true);

  assert.deepEqual(fixed.context.names(0),
    ["A@20+53", "LONG@104+1", "SCENE@105+121", "LONG@226+8", "CAMERA@242+83"],
    "the linked pair stays at its new time and the long clip is split around it");
  assert.deepEqual(fixed.context.names(1), ["UPPER@240+107", "V2TAIL@347+13"],
    "the third linked clip lands on the track the pair left");
  assert.equal(fixed.scene.clip.link, fixed.camera.clip.link);
  assert.equal(fixed.scene.clip.link, fixed.upper.clip.link, "all three clips keep one link");
  assert.equal(fixed.scene.clip.link.clips.length, 3);
  assert.equal(fixed.long.clip.length, 1);
  assert.equal(fixed.neighbour.clip.start, 347);
});

test("a real drag that starts on one linked clip keeps both clips", { skip }, () => {
  // The reported gesture in the editor: exactly one clip of the link is under
  // the pointer when the drag starts, so the native clipDragStart selects it
  // and expands the link into one proxy per member. Both directions are
  // checked in place, because the linked partner makes the drop carry two
  // clips that overlap each other.
  for (const delta of [20, -20]) {
    const context = setup();
    installTimelineClipMove(context.PZ);
    const scene = context.videoClip(1, 100, 100, "SCENE");
    const camera = context.videoClip(1, 100, 100, "CAMERA");
    context.videoClip(2, 0, 60, "OTHER");
    context.link([scene, camera]);
    const undoBefore = context.history.undoStack.length;
    const dragContext = context.drag(scene, { delta });

    assert.equal(dragContext.clip_proxies.length, 2, "the link expands into two proxies");
    assert.equal(dragContext.clip_proxies.map(proxy => proxy.pz_object.properties.name.get()).join(),
      "SCENE,CAMERA", "one proxy per linked clip");
    assert.deepEqual(context.names(1).sort(),
      [`CAMERA@${100 + delta}+100`, `SCENE@${100 + delta}+100`],
      "both clips stay on the track at the new time");
    assert.equal(scene.clip.start, 100 + delta);
    assert.equal(camera.clip.start, 100 + delta);
    assert.equal(scene.clip.link, camera.clip.link, "the link survives");
    assert.equal(scene.clip.link.clips.length, 2);
    assert.equal(context.history.undoStack.length, undoBefore + 1, "the drop is one undo step");

    assert.equal(context.history.undo(), true);
    assert.deepEqual(context.names(1).sort(), ["CAMERA@100+100", "SCENE@100+100"],
      "undo puts both clips back at the original time");
    assert.equal(scene.clip.link, camera.clip.link, "undo keeps the link");
    context.history.redo();
  }
});

test("a real drag of a linked pair over a neighbour stays on the row and trims it", { skip }, () => {
  // Moving right over a clip that is not part of the drop keeps the linked
  // pair on its row and trims the covered neighbour, as a single clip drop
  // does. The real drag path supplies the proxies, so the drop carries exactly
  // the clips the editor would move.
  const context = setup();
  installTimelineClipMove(context.PZ);
  const scene = context.videoClip(1, 100, 100, "SCENE");
  const camera = context.videoClip(1, 100, 100, "CAMERA");
  const tail = context.videoClip(1, 260, 120, "TAIL");
  context.link([scene, camera]);
  const undoBefore = context.history.undoStack.length;
  context.drag(camera, { row: 1, delta: 120 });

  assert.deepEqual(context.names(1),
    ["SCENE@220+100", "CAMERA@220+100", "TAIL@320+60"],
    "the pair moved and the neighbouring clip kept its tail");
  assert.equal(tail.clip.start, 320);
  assert.equal(tail.clip.length, 60);
  assert.equal(scene.clip.link, camera.clip.link);
  assert.equal(context.history.undoStack.length, undoBefore + 1);

  assert.equal(context.history.undo(), true);
  assert.deepEqual(context.names(1), ["SCENE@100+100", "CAMERA@100+100", "TAIL@260+120"],
    "one undo restores the pair and the trimmed neighbour");
});

test("a real linked drag that lands on a new row keeps both clips and the neighbour", { skip }, () => {
  // The no-overwrite path: the drop covers a clip on another row, so the
  // track-insert wrapper creates a row and re-enters the drop with the
  // proxies on it. This module must still move both linked clips one at a
  // time there.
  const context = setup();
  const insert = require("../plugins/core/timeline-track-insert");
  installTimelineClipMove(context.PZ);
  insert.installTimelineTrackInsert(context.PZ, { document: context.tracks.document });
  const scene = context.videoClip(1, 100, 100, "SCENE");
  const camera = context.videoClip(1, 100, 100, "CAMERA");
  const neighbour = context.videoClip(2, 150, 250, "NEIGHBOUR");
  context.link([scene, camera]);
  const undoBefore = context.history.undoStack.length;
  context.drag(scene, { row: 2, delta: 20 });

  assert.equal(context.sequence.videoTracks.length, 5, "one row was inserted");
  assert.deepEqual(context.names(3).sort(), ["CAMERA@120+100", "SCENE@120+100"],
    "both linked clips land on the new row at the new time");
  assert.deepEqual(context.names(2), ["NEIGHBOUR@150+250"], "the neighbour is untouched");
  assert.equal(neighbour.clip.start, 150);
  assert.equal(scene.clip.link, camera.clip.link, "the link survives");
  assert.equal(context.history.undoStack.length, undoBefore + 1, "the row and the drop are one step");

  assert.equal(context.history.undo(), true);
  assert.deepEqual(context.names(1), ["SCENE@100+100", "CAMERA@100+100"],
    "undo returns both clips to their row");
  assert.equal(context.sequence.videoTracks.length, 4, "undo removes the inserted row");
});

test("insertionIndex skips the dropped clip and stops at the drop", () => {
  const clips = [{ start: 0 }, { start: 50 }, { start: 100 }, { start: 150 }];
  assert.equal(insertionIndex(clips, null, 100), 2);
  assert.equal(insertionIndex(clips, clips[2], 100), 2, "the dropped clip is not counted twice");
  assert.equal(insertionIndex(clips, clips[0], 0), 0);
  assert.equal(insertionIndex(clips, null, 500), 4);
});
