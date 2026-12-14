"use strict";

// Precomp+ engine: pre-compose, undo, serialization round trips, nested time
// mapping, nested video scheduling, cycle rejection and deletion rules. Runs
// against the fake CM3 model in precomp-fixtures.js.

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEnvironment, addClip, addAudioClip, addCompMedia, reloadProject,
} = require("./precomp-fixtures.js");

function clipJSON(start, length, name, options) {
  const opts = options || {};
  const object = opts.compId
    ? { type: 2, compId: opts.compId, offset: opts.offset || 0, properties: {}, effects: [], objects: [] }
    : { type: 0, properties: {}, effects: [] };
  return { start, length, properties: { name: name }, link: null, hasMedia: !!opts.hasMedia, object };
}

function trackNames(track) {
  return track.clips.map((clip) => clip.properties.name.v);
}

function audioClipJSON(start, length, name) {
  return { start, length, properties: { name: name }, link: null, hasMedia: true, object: { properties: {} } };
}

// CM3 runs every timeline delete inside a history operation.
function deleteClips(env, clips) {
  env.editor.history.startOperation();
  env.tracks.deleteClips(clips.map((clip) => ({ pz_object: clip })));
  env.editor.history.finishOperation();
}

function makeABSelection(env) {
  const A = addClip(env, 0, { start: 0, length: 30, name: "A" });
  const B = addClip(env, 0, { start: 30, length: 30, name: "B" });
  return { A, B };
}

// Renders Main at frame t the way the compositor does: track.update, then the
// active layer updates with clip-local time.
function renderAt(env, t) {
  const track = env.project.sequence.videoTracks[0];
  track.update(t);
  const layer = track.layer;
  if (layer) layer.update(t - layer.parent.start);
  return layer;
}

test("a pending composition prepare leaves another composition its full draw depth", async () => {
  const env = createEnvironment();
  addCompMedia(env, "pending", "Pending", [{ type: 0, clips: [clipJSON(0, 30, "Delayed")] }]);
  const preparing = addClip(env, 0, { start: 0, length: 30, compId: "pending" }).object;
  let release, entered;
  const pending = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  preparing.nestedTracks()[0].clips[0].object.prepare = () => { entered(); return pending; };

  let compId;
  for (let depth = 0; depth < 16; depth++) {
    const id = "chain-" + depth;
    addCompMedia(env, id, id, [{ type: 0, clips: [clipJSON(0, 30, "Child", { compId })] }]);
    compId = id;
  }
  const drawing = addClip(env, 0, { start: 30, length: 30, compId }).object;
  let leaf = drawing;
  while (leaf.compId) leaf = leaf.nestedTracks()[0].clips[0].object;

  const prepare = preparing.prepare(0, {});
  await started;
  try {
    drawing.update(11);
    assert.deepEqual(leaf.updates, [11]);
  } finally {
    release();
    await prepare;
  }
});

for (const mode of ["direct", "with a native Composite"]) {
  test(`the composition depth limit applies ${mode}`, async () => {
    const env = createEnvironment();
    try {
      let compId;
      for (let depth = 0; depth < 17; depth++) {
        const id = "deep-" + depth;
        const clip = clipJSON(0, 30, "Child", { compId });
        if (mode !== "direct" && depth === 8) {
          clip.object = { type: 2, properties: {}, effects: [], objects: [clip.object] };
        }
        addCompMedia(env, id, id, [{ type: 0, clips: [clip] }]);
        compId = id;
      }
      const root = addClip(env, 0, { start: 0, length: 30, compId }).object;
      let leaf = root;
      while (leaf.compId || leaf.objects?.length) {
        leaf = leaf.compId ? leaf.nestedTracks()[0].clips[0].object : leaf.objects[0];
      }
      root.update(11);
      await root.prepare(11, {});
      assert.deepEqual({ draws: leaf.updates, prepares: leaf.prepares }, { draws: [], prepares: [] });
    } finally {
      env.uninstall();
    }
  });
}

test("pre-compose moves selected video and audio clips into one composition clip", () => {
  const env = createEnvironment();
  const { A, B } = makeABSelection(env);
  const C = addClip(env, 1, { start: 10, length: 20, name: "C" });
  const audioTrack = new env.PZ.track.audio();
  env.project.sequence.audioTracks.push(audioTrack);
  const audio = addAudioClip(env, 0, { start: 0, length: 60, name: "Song", hasMedia: true });
  env.tracks.selectedClips = [A, B, audio];

  const result = env.engine.precompose(env.editor, "Intro");
  assert.equal(result.ok, true, result.message);
  assert.equal(result.moved, 2);
  assert.equal(result.movedAudio, 1);

  const seq = env.project.sequence;
  assert.equal(seq.videoTracks[0].clips.length, 1, "selection replaced by one clip");
  const composite = seq.videoTracks[0].clips[0];
  assert.equal(composite.start, 0);
  assert.equal(composite.length, 60);
  assert.equal(composite.object.compId, result.id);
  assert.equal(seq.videoTracks[1].clips[0], C, "unselected clips stay");
  assert.equal(seq.audioTracks[0].clips.length, 0, "audio moves into the composition");

  const media = env.project.media.find((m) => m.comp && m.comp.id === result.id);
  assert.equal(media.properties.name.v, "Intro");
  const videoData = media.data.find((track) => track.type === 0);
  const audioData = media.data.find((track) => track.type === 1);
  assert.deepEqual(videoData.clips.map((c) => c.start), [0, 30], "clip starts rebased to comp time 0");
  assert.equal(videoData.clips[0].link, null);
  assert.equal(audioData.clips.length, 1, "audio travels with the composition");
  assert.equal(audioData.clips[0].start, 0, "audio start rebased to comp time 0");
});

test("audio-only pre-compose moves the clips without leaving a Main clip", () => {
  const env = createEnvironment();
  const song = addAudioClip(env, 0, { start: 10, length: 40, name: "Song", hasMedia: true });
  env.tracks.selectedClips = [song];

  const result = env.engine.precompose(env.editor, "Music");
  assert.equal(result.ok, true, result.message);
  assert.equal(result.moved, 0);
  assert.equal(result.movedAudio, 1);
  assert.equal(env.project.sequence.videoTracks[0].clips.length, 0, "no composition clip without video");
  assert.equal(env.project.sequence.audioTracks[0].clips.length, 0, "audio left Main");

  const media = env.project.media.find((m) => m.comp && m.comp.id === result.id);
  const audioData = media.data.find((track) => track.type === 1);
  assert.equal(audioData.clips.length, 1);
  assert.equal(audioData.clips[0].start, 0, "audio start rebased to comp time 0");

  env.editor.history.undo();
  assert.deepEqual(env.project.sequence.audioTracks[0].clips.map((clip) => clip.properties.name.v), ["Song"], "undo restores the audio clip");
  assert.equal(env.project.media.length, 0);
});

test("pre-compose preserves the eye and 3D switches of moved tracks", () => {
  const env = createEnvironment();
  const { A } = makeABSelection(env);
  env.project.sequence.videoTracks[0].enabled = false;
  env.project.sequence.videoTracks[0].track3d = true;
  addAudioClip(env, 0, { start: 0, length: 30, name: "Song" });
  const song = env.project.sequence.audioTracks[0].clips[0];
  env.project.sequence.audioTracks[0].enabled = false;
  env.tracks.selectedClips = [A, song];

  const { id } = env.engine.precompose(env.editor, "Intro");
  const media = env.project.media.find((m) => m.comp && m.comp.id === id);
  const videoData = media.data.find((track) => track.type === 0);
  const audioData = media.data.find((track) => track.type === 1);
  assert.equal(videoData.enabled, false, "muted video track stays muted");
  assert.equal(videoData.track3d, true, "3D switch travels with the track");
  assert.equal(audioData.enabled, false, "muted audio track stays muted");

  assert.equal(env.engine.openComp(env.editor, id).ok, true);
  assert.equal(env.project.sequence.videoTracks[0].enabled, false, "opening restores the mute live");
  assert.equal(env.project.sequence.videoTracks[0].track3d, true, "opening restores the 3D switch live");
});

test("nested Solo stays local and the track switches round trip through the open composition", async () => {
  const env = createEnvironment();
  const vm = require("node:vm");
  const source = require("node:fs").readFileSync(require.resolve("../plugins/core/timeline-track-state.js"), "utf8");
  const context = { PZ: env.PZ };
  context.window = context;
  vm.runInNewContext(source, context);
  const previous = globalThis.ZoidiumTrackSwitches;
  globalThis.ZoidiumTrackSwitches = context.ZoidiumTrackSwitches;
  try {
    addCompMedia(env, "X", "X", [
      { type: 0, zoidiumSolo: true, clips: [clipJSON(0, 30, "P")] },
      { type: 0, zoidiumLocked: true, clips: [clipJSON(0, 30, "Q")] },
    ]);
    addClip(env, 0, { start: 0, length: 30, compId: "X" });
    const layer = renderAt(env, 10);
    assert.deepEqual(layer.activeClips.map(clip => clip.properties.name.v), ["P"]);
    assert.equal(env.project.sequence.videoTracks[0].zoidiumSolo, undefined);
    assert.equal(env.engine.openComp(env.editor, "X").ok, true);
    const [first, second] = env.project.sequence.videoTracks;
    assert.equal(first.zoidiumSolo, true);
    assert.equal(second.zoidiumLocked, true);
    assert.equal(context.ZoidiumTrackSwitches.isLocked(second.clips[0].object), true);
    env.tracks.selectedClips = [second.clips[0]];
    assert.equal(env.engine.precompose(env.editor, "Blocked").ok, false);
    first.zoidiumSolo = false;
    second.zoidiumSolo = true;
    assert.equal(env.engine.openComp(env.editor, null).ok, true);
    assert.deepEqual(renderAt(env, 10).activeClips.map(clip => clip.properties.name.v), ["Q"]);
    const reloaded = await reloadProject(env, JSON.parse(JSON.stringify(env.project)));
    const tracks = reloaded.media[0].data;
    assert.equal(tracks[1].zoidiumLocked, true);
    assert.equal(tracks[1].zoidiumSolo, true);
    assert.equal(tracks[0].zoidiumSolo, undefined);
  } finally {
    if (previous === undefined) delete globalThis.ZoidiumTrackSwitches;
    else globalThis.ZoidiumTrackSwitches = previous;
  }
});

test("muted nested video tracks render nothing", () => {
  const env = createEnvironment();
  addCompMedia(env, "X", "X", [
    { type: 0, enabled: false, clips: [clipJSON(0, 30, "P")] },
    { type: 0, clips: [clipJSON(0, 30, "Q")] },
  ]);
  addClip(env, 0, { start: 0, length: 30, compId: "X", offset: 0 });

  const layer = renderAt(env, 10);
  assert.deepEqual(
    layer.objects.map((o) => (o.updates.includes(10) ? "drawn" : "idle")),
    ["drawn"],
    "only the enabled track draws"
  );
});

test("openSourceOfClip opens the composition directly, by name, or by source list", () => {
  const env = createEnvironment();
  addCompMedia(env, "X", "Intro", [{ type: 0, clips: [clipJSON(0, 30, "a")] }]);
  const direct = addClip(env, 0, { start: 0, length: 30, compId: "X" });
  assert.equal(env.engine.openSourceOfClip(env.editor, direct).ok, true);
  assert.equal(env.engine.activeName(env.editor), "Intro");
  env.engine.openComp(env.editor, null);

  addCompMedia(env, "Y", "Solo", [{ type: 0, clips: [] }]);
  const named = addClip(env, 0, { start: 40, length: 10, name: "Solo" });
  assert.equal(env.engine.openSourceOfClip(env.editor, named).ok, true);
  assert.equal(env.engine.activeName(env.editor), "Solo");
  env.engine.openComp(env.editor, null);

  addCompMedia(env, "Z", "Music", [{ type: 0, clips: [] }]);
  env.project.media.find((m) => m.comp.id === "Z").comp.compSource = ["Drums"];
  const sourced = addClip(env, 0, { start: 60, length: 10, name: "Drums" });
  assert.equal(env.engine.openSourceOfClip(env.editor, sourced).ok, true);
  assert.equal(env.engine.activeName(env.editor), "Music");
  env.engine.openComp(env.editor, null);

  const stranger = addClip(env, 0, { start: 80, length: 10, name: "Stranger" });
  const miss = env.engine.openSourceOfClip(env.editor, stranger);
  assert.equal(miss.ok, false);
  assert.match(miss.message, /did not come from a composition/);
});

test("newEmptyComp creates one named composition in one undo step", () => {
  const env = createEnvironment();
  const created = env.engine.newEmptyComp(env.editor);
  assert.equal(created.ok, true);
  assert.equal(created.name, "Comp 1");
  assert.equal(env.project.media.length, 1);
  assert.equal(env.project.media[0].properties.name.v, "Comp 1");
  assert.deepEqual(env.project.media[0].data, [{ type: 0, clips: [] }]);

  const second = env.engine.newEmptyComp(env.editor);
  assert.equal(second.name, "Comp 2");
  env.editor.history.undo();
  assert.equal(env.project.media.length, 1, "undo removes only the second composition");
});

test("OpenZoid composition media migrates into the Zoidium model and saves back compatibly", async () => {
  const env = createEnvironment();
  const legacy = {
    properties: { name: "Old", icon: "layers" },
    icon: "layers",
    creationId: null,
    data: [
      { type: 0, clips: [clipJSON(0, 30, "V", { hasMedia: true })] },
      { type: 1, clips: [audioClipJSON(0, 30, "S")] },
    ],
    baseType: "track",
    assets: [],
    isComp: true,
    compLength: 60,
    compSource: ["V"],
  };
  const loaded = await reloadProject(env, { assets: {}, media: [legacy], sequence: { length: 30, videoTracks: [], audioTracks: [] } });
  const editor = new env.PZ.Editor(loaded);
  const migrated = loaded.media[0];
  assert.ok(migrated.comp && typeof migrated.comp.id === "string", "migration assigns a stable id");
  assert.deepEqual(migrated.comp.compSource, ["V"], "source names survive migration");
  assert.equal(env.engine.entries(editor).length, 2);
  assert.equal(env.engine.entries(editor)[1].name, "Old");

  const first = JSON.parse(JSON.stringify(loaded));
  assert.equal(first.media[0].isComp, true, "saves stay readable by OpenZoid/Davidium");
  assert.equal(first.media[0].compLength, 30);
  assert.deepEqual(first.media[0].compSource, ["V"]);
  const second = JSON.parse(JSON.stringify(loaded));
  assert.equal(second.media[0].comp.id, first.media[0].comp.id, "the migrated id is stable across saves");
});

test("nested audio is scheduled at its mapped Main-time window with remapped envelopes", () => {
  const env = createEnvironment();
  addCompMedia(env, "X", "X", [{ type: 1, clips: [audioClipJSON(0, 30, "S")] }]);
  addClip(env, 0, { start: 100, length: 30, compId: "X", offset: 15 });
  const nested = env.project.sequence.videoTracks[0].clips[0].object.nestedAudioTracks()[0].clips[0];
  nested.object.properties.volume.get = (frame) => frame + 1000;
  nested.properties.time.get = (frame) => frame * 2;
  env.PZ.schedule.analyzeSequence(env.project.sequence);

  const proxy = env.project.sequence.lastAudioItems.find((item) => item.origin !== undefined);
  assert.ok(proxy, "a proxy item exists for the nested audio clip");
  assert.equal(proxy.start, 100, "window starts with the composition clip");
  assert.equal(proxy.length, 15, "window is clipped to the audible span");
  // Comp time at Main frame 100 is 15; the nested clip starts at comp time 0.
  assert.equal(proxy.properties.time.get(0), 30, "media time remaps through the offset");
  assert.equal(proxy.object.properties.volume.get(0), 1015, "volume envelopes remap through the offset");
  assert.equal(proxy.media.asset.key, "footage");

  // Re-analysis is deterministic: the same frames map the same way.
  env.PZ.schedule.analyzeSequence(env.project.sequence);
  const again = env.project.sequence.lastAudioItems.find((item) => item.origin !== undefined);
  assert.equal(again.start, proxy.start);
  assert.equal(again.properties.time.get(5), proxy.properties.time.get(5));
});

test("audio nested two levels deep is scheduled", () => {
  const env = createEnvironment();
  addCompMedia(env, "X", "X", [{ type: 1, clips: [audioClipJSON(0, 30, "Deep")] }]);
  addCompMedia(env, "Y", "Y", [
    { type: 0, clips: [clipJSON(0, 30, "ref", { compId: "X" })] },
    { type: 1, clips: [audioClipJSON(0, 30, "Shallow")] },
  ]);
  addClip(env, 0, { start: 50, length: 30, compId: "Y", offset: 0 });
  env.PZ.schedule.analyzeSequence(env.project.sequence);

  const proxies = env.project.sequence.lastAudioItems.filter((item) => item.origin !== undefined);
  assert.equal(proxies.length, 2, "both nesting levels schedule audio");
  assert.deepEqual(proxies.map((item) => item.start), [50, 50]);
});

test("pre-compose is one undo step that restores Main", () => {
  const env = createEnvironment();
  const { A, B } = makeABSelection(env);
  env.tracks.selectedClips = [A, B];
  assert.equal(env.engine.precompose(env.editor, "Intro").ok, true);
  assert.equal(env.project.media.length, 1);

  env.editor.history.undo();
  assert.deepEqual(trackNames(env.project.sequence.videoTracks[0]), ["A", "B"]);
  assert.equal(env.project.media.length, 0, "composition removed by undo");
});

test("pre-compose clears selected clip references before the editor can reuse detached layers", () => {
  const env = createEnvironment(), { A, B } = makeABSelection(env);
  env.tracks.selectedClips = [A, B];
  const project = env.editor.project, sequence = project.sequence, history = env.editor.history;
  assert.equal(env.engine.precompose(env.editor, "Intro").ok, true);
  assert.equal(env.tracks.selection.length, 0);
  assert.equal(env.editor.project, project); assert.equal(project.sequence, sequence); assert.equal(env.editor.history, history);
  history.undo();
  assert.deepEqual(trackNames(sequence.videoTracks[0]), ["A", "B"]);
  assert.equal(project.media.length, 0);
});

test("opening and leaving a composition clears the observable selection instead of retaining unloaded clips", () => {
  const env = createEnvironment(), { A, B } = makeABSelection(env);
  env.tracks.selectedClips = [A, B];
  const { id } = env.engine.precompose(env.editor, "Intro");
  const selection = env.tracks.selection, mainClip = env.project.sequence.videoTracks[0].clips[0];
  selection.push(mainClip);
  assert.equal(env.engine.openComp(env.editor, id).ok, true);
  assert.equal(env.tracks.selection, selection); assert.equal(selection.length, 0);
  selection.push(env.project.sequence.videoTracks[0].clips[0]);
  assert.equal(env.engine.openComp(env.editor, null).ok, true);
  assert.equal(selection.length, 0);
});

test("pre-compose refuses when unselected clips overlap the selection on a track", () => {
  const env = createEnvironment();
  const { A, B } = makeABSelection(env);
  addClip(env, 0, { start: 40, length: 10, name: "X" });
  env.tracks.selectedClips = [A, B];

  const result = env.engine.precompose(env.editor, "Intro");
  assert.equal(result.ok, false);
  assert.match(result.message, /overlap/);
  assert.equal(env.project.media.length, 0);
  assert.equal(env.project.sequence.videoTracks[0].clips.length, 3);
});

test("names are validated and defaults count up", () => {
  const env = createEnvironment();
  assert.equal(env.engine.nextCompName(env.project), "Comp 1");
  const { A } = makeABSelection(env);
  env.tracks.selectedClips = [A];
  assert.equal(env.engine.precompose(env.editor, "").ok, false);
  assert.equal(env.engine.precompose(env.editor, "main").ok, false);
  addCompMedia(env, "c-intro", "Intro", [{ type: 0, clips: [] }]);
  const duplicate = env.engine.precompose(env.editor, "intro");
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.message, /already exists/);
  assert.equal(env.engine.nextCompName(env.project), "Comp 1");
});

test("save and reload keep Main and every composition", async () => {
  const env = createEnvironment();
  const { A, B } = makeABSelection(env);
  env.tracks.selectedClips = [A, B];
  const { id } = env.engine.precompose(env.editor, "Intro");

  const json = JSON.parse(JSON.stringify(env.project));
  const loaded = await reloadProject(env, json);
  const editor = new env.PZ.Editor(loaded);

  const rows = env.engine.entries(editor);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].isMain, true);
  assert.equal(rows[1].id, id);
  assert.equal(rows[1].name, "Intro");
  assert.equal(rows[1].uses, 1);
  assert.equal(rows[1].length, 60);
  assert.equal(loaded.sequence.videoTracks[0].clips[0].object.compId, id);
  assert.equal(env.engine.hasComps(loaded), true);
});

test("saving while a composition is open writes Main and the live composition", () => {
  const env = createEnvironment();
  const { A, B } = makeABSelection(env);
  env.tracks.selectedClips = [A, B];
  const { id } = env.engine.precompose(env.editor, "Intro");
  const mainBefore = JSON.parse(JSON.stringify(env.project.sequence));

  assert.equal(env.engine.openComp(env.editor, id).ok, true);
  assert.equal(env.engine.isEditing(env.project), true);
  addClip(env, 0, { start: 60, length: 10, name: "D" });

  const json = JSON.parse(JSON.stringify(env.project));
  assert.deepEqual(json.sequence.videoTracks, mainBefore.videoTracks, "Main is the snapshot, not the comp");
  const media = json.media.find((m) => m.comp.id === id);
  assert.deepEqual(media.data[0].clips.map((c) => c.properties.name), ["A", "B", "D"]);

  assert.equal(env.engine.openComp(env.editor, null).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(env.project.sequence)), mainBefore);
  const again = env.project.media.find((m) => m.comp.id === id);
  assert.equal(again.data[0].clips.length, 3, "edits made in the composition are kept");
});

test("switching compositions and back to Main records undo steps", () => {
  const env = createEnvironment();
  const { A, B } = makeABSelection(env);
  env.tracks.selectedClips = [A, B];
  const { id } = env.engine.precompose(env.editor, "Intro");
  assert.ok(env.editor.history.undoStack.length > 0);
  env.engine.openComp(env.editor, id);
  assert.equal(env.editor.history.undoStack.length, 2);
  assert.equal(env.engine.activeName(env.editor), "Intro");
  env.engine.openComp(env.editor, null);
  assert.equal(env.engine.activeName(env.editor), null);
});

test("a composition clip keeps its comp time when its start moves", () => {
  const env = createEnvironment();
  addCompMedia(env, "X", "X", [{ type: 0, clips: [clipJSON(0, 30, "P"), clipJSON(30, 30, "Q")] }]);
  const clip = addClip(env, 0, { start: 100, length: 60, compId: "X", offset: 5 }), layer = clip.object;
  const compTime = (frame) => { renderAt(env, frame); return layer.compTime; };
  assert.equal(compTime(130), 35);

  // A start trim of 20 frames moves clip-local data by -20.
  layer.zoidiumMoveFrames(-20, 1);
  assert.equal(layer.objects.length, 0, "render copies do not move with the clip");
  clip.start = 120; clip.length = 40;
  assert.equal(compTime(130), 35);
  assert.equal(layer.objects.length, 1);
  assert.equal(JSON.parse(JSON.stringify(layer)).offset, 25);

  layer.zoidiumMoveFrames(20, 1);
  clip.start = 100; clip.length = 60;
  assert.equal(compTime(130), 35);
  assert.equal(JSON.parse(JSON.stringify(layer)).offset, 5);
});

test("nested clips render at comp time = clip-local time + offset, in any order", () => {
  const env = createEnvironment();
  const data = [{ type: 0, clips: [clipJSON(0, 30, "P"), clipJSON(30, 30, "Q")] }];
  addCompMedia(env, "X", "X", data);
  addClip(env, 0, { start: 100, length: 60, compId: "X", offset: 0 });
  addClip(env, 0, { start: 200, length: 60, compId: "X", offset: 15 });

  // Each composition clip builds its own nested layers; label both instances.
  const track = env.project.sequence.videoTracks[0];
  const labels = new Map();
  track.clips.forEach((clip) => {
    clip.object.nestedTracks()[0].clips.forEach((child, i) => labels.set(child.object, i === 0 ? "P" : "Q"));
  });
  const names = (layer) => (layer ? layer.objects.map((o) => labels.get(o)) : null);
  const [first, second] = track.clips.map((clip) => clip.object);
  const P1 = first.nestedTracks()[0].clips[0].object;
  const P2 = second.nestedTracks()[0].clips[0].object;

  // [frame, expected active child, comp-time reasoning]
  const expected = [
    [215, "Q"], // offset 15 at start 200: comp time 30, so Q at local 0
    [110, "P"], // comp time 10 for the first clip: P at local 10
    [200, "P"], // offset 15: comp time 15, so P at local 15
    [130, "Q"], // comp time 30: Q at local 0
    [99, null], // before any composition clip
  ];
  // Read the active children at render time: the same layer objects are reused.
  const render = (order) => order.map(([t]) => {
    const layer = renderAt(env, t);
    return { t: t, names: names(layer) };
  });
  render(expected).forEach(({ t, names: got }, i) => {
    const want = expected[i][1];
    assert.deepEqual(got, want === null ? null : [want], "active child at " + t);
  });
  assert.equal(P1.updates.includes(10), true, "first P updated at local 10");
  assert.equal(P2.updates.at(-1), 15, "second P last updated at local 15");
  assert.equal(P2.updates.includes(15), true);

  // Reverse order yields identical active children.
  render(expected.slice().reverse()).reverse().forEach(({ t, names: got }, i) => {
    const want = expected[i][1];
    assert.deepEqual(got, want === null ? null : [want], "order-independent at " + t);
  });
});

test("nested video is scheduled at its mapped Main-time window", () => {
  const env = createEnvironment();
  addCompMedia(env, "X", "X", [{ type: 0, clips: [clipJSON(0, 30, "V", { hasMedia: true })] }]);
  addClip(env, 0, { start: 100, length: 20, compId: "X", offset: 10 });
  env.PZ.schedule.analyzeSequence(env.project.sequence);

  const proxy = env.project.sequence.lastVideoItems.find((item) => item.origin !== undefined);
  assert.ok(proxy, "a proxy item exists for the nested video clip");
  assert.equal(proxy.start, 100);
  assert.equal(proxy.length, 20, "window is clipped to the composition clip");
  const V = proxy.object;
  proxy.update(105);
  assert.equal(V.updates.at(-1), 15, "local time = frame - start + offset");
  assert.equal(proxy.properties.time.get(0), 10, "media time at window start");
});

test("a composition cannot contain itself, directly or through another composition", () => {
  const env = createEnvironment();
  addCompMedia(env, "X", "X", [{ type: 0, clips: [] }]);
  addCompMedia(env, "Y", "Y", [{ type: 0, clips: [clipJSON(0, 30, "ref", { compId: "X" })] }]);

  assert.equal(env.engine.openComp(env.editor, "X").ok, true);
  const direct = addClip(env, 0, { start: 0, length: 30, compId: "X" });
  env.tracks.selectedClips = [direct];
  let result = env.engine.precompose(env.editor, "Bad");
  assert.equal(result.ok, false);
  assert.match(result.message, /cannot contain itself/);

  deleteClips(env, [direct]);
  const indirect = addClip(env, 0, { start: 0, length: 30, compId: "Y" });
  env.tracks.selectedClips = [indirect];
  result = env.engine.precompose(env.editor, "Bad");
  assert.equal(result.ok, false, "Y contains X, so X would contain itself");
  assert.match(result.message, /cannot contain itself/);
  assert.equal(env.project.media.length, 2, "no composition was created");
});

test("a composition used by a clip cannot be deleted; unused ones can", () => {
  const env = createEnvironment();
  const { A, B } = makeABSelection(env);
  env.tracks.selectedClips = [A, B];
  const { id } = env.engine.precompose(env.editor, "Intro");

  const refused = env.engine.removeComp(env.editor, id);
  assert.equal(refused.ok, false);
  assert.match(refused.message, /used by 1 clip in Main/);

  const usedClip = env.project.sequence.videoTracks[0].clips[0];
  deleteClips(env, [usedClip]);
  assert.equal(env.engine.removeComp(env.editor, id).ok, true);
  assert.equal(env.engine.hasComps(env.project), false, "no compositions left to block disable");
});

test("deleting the open composition returns to Main first", () => {
  const env = createEnvironment();
  addCompMedia(env, "U", "Unused", [{ type: 0, clips: [clipJSON(0, 30, "u")] }]);
  assert.equal(env.engine.openComp(env.editor, "U").ok, true);
  assert.equal(env.engine.removeComp(env.editor, "U").ok, true);
  assert.equal(env.engine.isEditing(env.project), false);
  assert.equal(env.project.media.length, 0);
});

test("duplicate copies data under a new id; rename enforces unique names", () => {
  const env = createEnvironment();
  addCompMedia(env, "X", "Intro", [{ type: 0, clips: [clipJSON(0, 30, "a")] }]);
  addCompMedia(env, "Z", "Outro", [{ type: 0, clips: [] }]);

  const copy = env.engine.duplicateComp(env.editor, "X");
  assert.equal(copy.ok, true);
  assert.notEqual(copy.id, "X");
  const dup = env.project.media.find((m) => m.comp.id === copy.id);
  assert.equal(dup.properties.name.v, "Intro copy");
  assert.deepEqual(dup.data, env.project.media.find((m) => m.comp.id === "X").data);

  assert.equal(env.engine.renameComp(env.editor, copy.id, "Outro").ok, false);
  assert.equal(env.engine.renameComp(env.editor, copy.id, "Credits").ok, true);
  assert.equal(dup.properties.name.v, "Credits");
});

test("composition clips that carry footage keep the footage through a round trip", async () => {
  const env = createEnvironment();
  addCompMedia(env, "X", "X", [{ type: 0, clips: [clipJSON(0, 30, "V", { hasMedia: true })] }]);
  addClip(env, 0, { start: 0, length: 30, compId: "X" });
  const loaded = await reloadProject(env, JSON.parse(JSON.stringify(env.project)));
  const editor = new env.PZ.Editor(loaded);
  assert.equal(env.engine.entries(editor)[1].length, 30);
  const track = loaded.sequence.videoTracks[0];
  assert.equal(track.clips[0].object.compId, "X");
});

test("Media panel deletion guards references in Main and compositions and restores on uninstall", () => {
  const env = createEnvironment();
  env.uninstall();
  const calls = [];
  class MediaPanel {
    deleteMedia(params) {
      calls.push(params.address);
      assert.ok(this.editor.history.operation, "native deletion keeps its history operation");
      this.editor.history.pushCommand(() => {}, {});
      this.editor.project.media.splice(params.address[1], 1);
      return "deleted";
    }
  }
  env.PZ.ui.media = MediaPanel;
  const original = MediaPanel.prototype.deleteMedia;
  const uninstall = env.engine.install();
  const panel = new MediaPanel();
  panel.editor = env.editor;
  const messages = [];
  const previousDispatch = globalThis.dispatchEvent;
  globalThis.dispatchEvent = (event) => {
    messages.push(event && event.detail ? event.detail.message : event);
    return true;
  };
  try {
    addCompMedia(env, "X", "Intro", [{ type: 0, clips: [] }]);
    addCompMedia(env, "Y", "Outer", [{ type: 0, clips: [clipJSON(0, 30, "Nested", { compId: "X" })] }]);
    addClip(env, 0, { start: 0, length: 30, compId: "X" });
    panel.deleteMedia({ address: ["media", 0] });
    assert.equal(calls.length, 0);
    assert.match(messages[0], /Main.*Outer/);
    env.engine.openComp(env.editor, "Y");
    panel.deleteMedia({ address: ["media", 0] });
    assert.equal(calls.length, 0, "checks Main's saved tracks while a comp is open");
    env.engine.openComp(env.editor, null);
    const unused = addCompMedia(env, "Z", "Unused", [{ type: 0, clips: [] }]);
    env.engine.openComp(env.editor, "Z");
    env.editor.history.startOperation();
    assert.equal(panel.deleteMedia({ address: ["media", env.project.media.indexOf(unused)] }), "deleted");
    env.editor.history.finishOperation();
    assert.equal(env.engine.isEditing(env.project), false);
  } finally {
    globalThis.dispatchEvent = previousDispatch;
    uninstall();
  }
  assert.equal(MediaPanel.prototype.deleteMedia, original);
});

test("video and frame exports block an open comp at options and Start, leaving Main export intact", () => {
  const env = createEnvironment();
  env.uninstall();
  class ExportUI {
    createOptionsPage() { return "options"; }
    createProgressPage() { return "started"; }
  }
  const options = ExportUI.prototype.createOptionsPage;
  const progress = ExportUI.prototype.createProgressPage;
  env.PZ.ui.export = { device: ExportUI, frame: class extends ExportUI {} };
  env.PZ.ui.controls = { legacy: { generateDescription: ({ content }) => content } };
  const uninstall = env.engine.install();
  try {
    addCompMedia(env, "X", "Intro", [{ type: 0, clips: [] }]);
    for (const kind of ["device", "frame"]) {
      const exporter = new env.PZ.ui.export[kind]();
      exporter.editor = env.editor;
      exporter.export = { createPage: () => ({ appendChild(text) { this.message = text; } }) };
      assert.equal(exporter.createOptionsPage(), "options");
      env.engine.openComp(env.editor, "X");
      assert.match(exporter.createOptionsPage().message, /Return to Main/);
      assert.match(exporter.createProgressPage().message, /Return to Main/);
      assert.equal(env.engine.isEditing(env.project), true, "blocking does not change the live timeline");
      env.engine.openComp(env.editor, null);
      assert.equal(exporter.createProgressPage(), "started");
    }
  } finally { uninstall(); }
  assert.equal(ExportUI.prototype.createOptionsPage, options);
  assert.equal(ExportUI.prototype.createProgressPage, progress);
  assert.equal(Object.hasOwn(env.PZ.ui.export.frame.prototype, "createOptionsPage"), false);
  assert.equal(Object.hasOwn(env.PZ.ui.export.frame.prototype, "createProgressPage"), false);
});


test("finds the timeline through native window split panels before any timeline event", () => {
  const env = createEnvironment();
  env.uninstall();
  env.editor.windows = [{ panel: { panels: [{ panels: [env.editor.timeline] }] } }];
  delete env.editor.timeline;
  const uninstall = env.engine.install();
  try {
    assert.equal(env.engine.selectionSummary(env.editor).ready, true);
  } finally { uninstall(); }
});

test("composition saves declare the plugin requirement, including while editing a comp", () => {
  const env = createEnvironment();
  assert.equal(env.project.toJSON().plugins, undefined);
  addCompMedia(env, "X", "Intro", [{ type: 0, clips: [] }]);
  let json = env.project.toJSON();
  assert.equal(json.plugins.filter((plugin) => plugin.id === "precomp-plus").length, 1);
  assert.deepEqual(json.plugins[0].features, ["compositions"]);
  env.engine.openComp(env.editor, "X");
  json = env.project.toJSON();
  assert.equal(json.plugins.filter((plugin) => plugin.id === "precomp-plus").length, 1);
});

test("uninstall disables hooks even when another plugin wraps above them", () => {
  const env = createEnvironment();
  addCompMedia(env, "X", "Intro", [{ type: 0, clips: [] }]);
  const ours = env.PZ.media.prototype.toJSON;
  env.PZ.media.prototype.toJSON = function () { return ours.apply(this, arguments); };
  assert.equal(env.project.media[0].toJSON().comp.id, "X");
  env.uninstall();
  assert.equal(env.project.media[0].toJSON().comp, undefined);
});

// Characterization pins for the round-9 split (data model, engine, timeline
// integration): exact validation messages, name sequencing, entry rows and
// the engine version guard. The split must keep these identical.

test("name validation rejects empty, long, reserved and duplicate names", () => {
  const env = createEnvironment();
  const { A } = makeABSelection(env);
  env.tracks.selectedClips = [A];

  assert.equal(env.engine.precompose(env.editor, "   ").ok, false);
  assert.equal(env.engine.precompose(env.editor, "   ").message, "Enter a name for the composition.");
  assert.equal(env.engine.precompose(env.editor, "x".repeat(61)).message,
    "Names can be 60 characters or fewer.");
  assert.equal(env.engine.precompose(env.editor, "Main").message,
    "Main is reserved for the main timeline.");
  assert.equal(env.engine.precompose(env.editor, "Intro").ok, true);
  env.tracks.selectedClips = [A];
  assert.equal(env.engine.precompose(env.editor, "intro").message,
    'A composition named "intro" already exists.');
});

test("composition names count up and entries list Main first with uses", () => {
  const env = createEnvironment();
  assert.equal(env.engine.nextCompName(env.project), "Comp 1");
  const { A, B } = makeABSelection(env);
  env.tracks.selectedClips = [A, B];
  const created = env.engine.precompose(env.editor, env.engine.nextCompName(env.project));
  assert.equal(created.name, "Comp 1");
  assert.equal(env.engine.nextCompName(env.project), "Comp 2");

  const rows = env.engine.entries(env.editor);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { id: "main", name: "Main", isMain: true, editing: true, length: 0, uses: 0 });
  assert.equal(rows[1].id, created.id);
  assert.equal(rows[1].name, "Comp 1");
  assert.equal(rows[1].editing, false);
  assert.equal(rows[1].length, 60);
  assert.equal(rows[1].uses, 1);
});

test("empty compositions report length 1 and the engine reports version 3", () => {
  const env = createEnvironment();
  assert.equal(env.engine.version, 3);
  const created = env.engine.newEmptyComp(env.editor);
  assert.equal(created.ok, true);
  const rows = env.engine.entries(env.editor);
  assert.equal(rows[1].length, 1, "an empty composition still spans one frame");
  assert.equal(env.engine.openComp(env.editor, "missing-id").message,
    "That composition no longer exists.");
  assert.equal(env.engine.openComp(null, null).message, "Open a project first.");
});

test("muted composition audio tracks do not enter the audio schedule", () => {
  const env = createEnvironment();
  addCompMedia(env, "X", "X", [
    { type: 1, enabled: false, clips: [audioClipJSON(0, 30, "Muted")] },
    { type: 1, clips: [audioClipJSON(0, 30, "Audible")] },
  ]);
  addClip(env, 0, { start: 0, length: 30, compId: "X" });
  const nested = env.project.sequence.videoTracks[0].clips[0].object.nestedAudioTracks();
  env.PZ.schedule.analyzeSequence(env.project.sequence);
  const proxies = env.project.sequence.lastAudioItems.filter((item) => item.origin !== undefined);
  assert.equal(proxies.length, 1);
  assert.equal(proxies[0].media, nested[1].clips[0].media);
});

test("pre-compose keeps visible clips visible when the top selected track is muted", () => {
  const env = createEnvironment();
  const muted = addClip(env, 0, { start: 0, length: 30, name: "Muted" });
  const visible = addClip(env, 1, { start: 0, length: 30, name: "Visible" });
  env.project.sequence.videoTracks[0].enabled = false;
  env.tracks.selectedClips = [muted, visible];

  const result = env.engine.precompose(env.editor, "Together");
  assert.equal(result.ok, true, result.message);
  const track = env.project.sequence.videoTracks.find((item) => item.clips.some((clip) => clip.object.compId === result.id));
  assert.equal(track.enabled, true);
  track.update(10);
  track.layer.update(10);
  assert.equal(track.layer.activeClips.length, 1);
  assert.equal(track.layer.activeClips[0].properties.name.v, "Visible");
});

test("pre-compose refuses a muted destination when enabled selected tracks are blocked", () => {
  const env = createEnvironment();
  const muted = addClip(env, 0, { start: 0, length: 10, name: "Muted" });
  const visible = addClip(env, 1, { start: 20, length: 10, name: "Visible" });
  addClip(env, 1, { start: 0, length: 10, name: "Other" });
  env.project.sequence.videoTracks[0].enabled = false;
  env.tracks.selectedClips = [muted, visible];
  assert.equal(env.engine.precompose(env.editor, "Together").ok, false);
  assert.equal(env.project.media.length, 0);
  assert.equal(env.project.sequence.videoTracks[0].clips[0], muted);
});

test("composition media completion refreshes a paused preview once", async () => {
  const env = createEnvironment();
  let resolve;
  const media = addCompMedia(env, "X", "X", [{ type: 0, clips: [clipJSON(0, 30, "Video")] }]);
  media.loaded = false;
  media.loading = new Promise((done) => { resolve = done; });
  const clip = addClip(env, 0, { start: 0, length: 30, compId: "X" });
  let draws = 0, clears = 0, touches = 0, analyses = 0;
  env.editor.playback.speed = 0;
  env.editor.mainViewport = { enabled: true, lastFrame: 10, _render() { draws++; } };
  const oldCache = globalThis.ZoidiumFrameCache;
  globalThis.ZoidiumFrameCache = { clear() { clears++; }, touch() { touches++; } };
  const analyze = env.PZ.schedule.analyzeSequence;
  env.PZ.schedule.analyzeSequence = function (seq) { analyses++; return analyze(seq); };
  try {
    for (let i = 0; i < 5; i++) {
      clip.object.nestedTracks();
      clip.object.nestedAudioTracks();
    }
    media.loaded = true;
    resolve();
    await media.loading;
    await Promise.resolve();
    assert.equal(analyses, 1);
    assert.equal(clears, 1);
    assert.equal(touches, 1);
    assert.equal(draws, 1);
    assert.equal(env.editor.mainViewport.lastFrame, -1);
  } finally {
    globalThis.ZoidiumFrameCache = oldCache;
    env.uninstall();
  }
});

test("nested audio is scheduled when composition media loads before the editor swaps projects", async () => {
  const env = createEnvironment();
  const incoming = { ...env, project: new env.PZ.project() };
  const media = addCompMedia(incoming, "X", "X", [{ type: 1, clips: [audioClipJSON(0, 10, "Tone")] }]);
  let resolve;
  media.loaded = false;
  media.loading = new Promise(done => { resolve = done; });
  addClip(incoming, 0, { start: 5, length: 10, compId: "X" });

  try {
    env.PZ.schedule.analyzeSequence(incoming.project.sequence);
    assert.deepEqual(incoming.project.sequence.lastAudioItems, []);
    media.loaded = true;
    resolve();
    await media.loading;

    assert.equal(env.editor.project, env.project);
    const [nested] = incoming.project.sequence.lastAudioItems;
    assert.equal(nested.start, 5);
    assert.equal(nested.length, 10);
    assert.equal(nested.media.asset.key, "footage");
  } finally {
    env.uninstall();
  }
});

test("composition media completion avoids extra playback draws and stale project redraws", async () => {
  for (const scenario of ["playing", "drawing paused", "project replaced", "media removed"]) {
    const env = createEnvironment();
    let resolve, draws = 0, clears = 0, analyses = 0;
    const media = addCompMedia(env, "X", "X", []);
    media.loaded = false;
    media.loading = new Promise((done) => { resolve = done; });
    const clip = addClip(env, 0, { start: 0, length: 30, compId: "X" });
    env.editor.playback.speed = scenario === "playing" ? 1 : 0;
    env.editor.mainViewport = { enabled: true, __zoidiumPlayerPlusPaused: scenario === "drawing paused", _render() { draws++; } };
    const oldCache = globalThis.ZoidiumFrameCache;
    globalThis.ZoidiumFrameCache = { clear() { clears++; }, touch() {} };
    const analyze = env.PZ.schedule.analyzeSequence;
    env.PZ.schedule.analyzeSequence = function (seq) { analyses++; return analyze(seq); };
    try {
      clip.object.nestedTracks();
      if (scenario === "project replaced") env.editor.project = new env.PZ.project();
      if (scenario === "media removed") env.project.media.splice(0, 1);
      media.loaded = true;
      resolve();
      await media.loading;
      await Promise.resolve();
      assert.equal(draws, 0, scenario);
      const active = scenario === "playing" || scenario === "drawing paused";
      assert.equal(analyses, active ? 1 : 0, scenario);
      assert.equal(clears, active ? 1 : 0, scenario);
    } finally {
      globalThis.ZoidiumFrameCache = oldCache;
      env.uninstall();
    }
  }
});
