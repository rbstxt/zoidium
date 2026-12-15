"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { host, editorFor } = require("./helpers/editor-identity-host.cjs");
const { loadEngine } = require("./precomp-fixtures.js");
const plain = value => JSON.parse(JSON.stringify(value));
const root = path.resolve(__dirname, "..");
const cache = process.env.ZOIDIUM_RESOURCE_DIR || path.join(root, ".zoidium-resources");
const skip = !["three.r91.min.js", "core-1.0.102.js", "ui-1.0.72.js"].every(file => fs.existsSync(path.join(cache, file))) &&
  "the CM3 resource cache is not staged";

function addMarker(env, project, label, frame) {
  const markers = project.sequence.properties.markers;
  const marker = new env.PZ.keyframe(label, frame, 0);
  markers.addKeyframe(marker);
  return marker;
}

function markerData(project) {
  return Array.from(project.sequence.properties.markers.keyframes, marker => marker.toJSON());
}

function nativeEnvironment() {
  const context = host(), { PZ } = context;
  vm.runInContext(fs.readFileSync(path.join(root, "plugins/core/marker-groups.js"), "utf8"), context);
  PZ.schedule.analyzeSequence = () => {};
  PZ.layer.prototype.load = function (data) { this.properties.load(data && data.properties); };
  const engine = loadEngine(PZ);
  const project = new PZ.project();
  project.sequence.properties.load();
  project.sequence.properties.resolution.set([1280, 720]);
  project.sequence.length = 60;
  const editor = editorFor(PZ, project);
  editor.windows = [];
  const uninstall = engine.install(editor);
  return { context, PZ, engine, project, editor, api: PZ.zoidium.markerGroups, uninstall };
}

function editorForProject(PZ, project) {
  const editor = editorFor(PZ, project);
  editor.windows = [];
  return editor;
}

async function reloadProject(PZ, saved) {
  const project = new PZ.project();
  project.load(plain(saved));
  await Promise.all(Array.from(project.media, media => media.loading).filter(Boolean));
  return { project, editor: editorForProject(PZ, project) };
}

test("composition markers survive navigation, saving and reopening while Main keeps its own", { skip }, async () => {
  const env = nativeEnvironment();
  try {
    const { PZ, engine, project, editor, api } = env;
    addMarker(env, project, "Main cue", 24);
    const comp = engine.newEmptyComp(editor, "Nested");
    assert.equal(comp.ok, true, comp.message);
    assert.equal(engine.openComp(editor, comp.id).ok, true);
    assert.deepEqual(markerData(project), [], "a new composition starts without Main's markers");

    addMarker(env, project, "Comp cue", 12);
    const grouped = addMarker(env, project, "Beat", 36);
    const property = project.sequence.properties.markers;
    assert.equal(api.assign(editor, property, [grouped], "Beats", "#112233"), true);
    assert.equal(api.update(editor, property, "Beats", { hidden: true }), true);

    assert.equal(engine.openComp(editor, null).ok, true);
    assert.deepEqual(markerData(project).map(marker => marker.value), ["Main cue"]);
    assert.equal(engine.openComp(editor, comp.id).ok, true);
    assert.deepEqual(markerData(project).map(marker => marker.value), ["Comp cue", "Beat"]);
    assert.deepEqual(plain(markerData(project)[1].zoidiumMarkerGroup), { name: "Beats", color: "#112233", hidden: true });
    assert.equal("zoidiumMarkerGroup" in markerData(project)[0], false);

    const saved = plain(project);
    assert.equal(saved.sequence.properties.markers.keyframes.length, 1);
    assert.equal(saved.sequence.properties.markers.keyframes[0].value, "Main cue");
    const stored = saved.media.find(media => media.comp && media.comp.id === comp.id);
    assert.equal(stored.comp.markers.length, 2);
    assert.equal(stored.comp.markers[0].value, "Comp cue");
    assert.equal("zoidiumMarkerGroup" in stored.comp.markers[0], false);
    assert.deepEqual(stored.comp.markers[1].zoidiumMarkerGroup, { name: "Beats", color: "#112233", hidden: true });

    const reloaded = await reloadProject(PZ, saved);
    assert.deepEqual(markerData(reloaded.project).map(marker => marker.value), ["Main cue"]);
    assert.equal(engine.openComp(reloaded.editor, comp.id).ok, true);
    assert.deepEqual(markerData(reloaded.project).map(marker => marker.value), ["Comp cue", "Beat"]);
    assert.deepEqual(plain(markerData(reloaded.project)[1].zoidiumMarkerGroup), { name: "Beats", color: "#112233", hidden: true });
    assert.equal(engine.openComp(reloaded.editor, null).ok, true);
    assert.deepEqual(markerData(reloaded.project).map(marker => marker.value), ["Main cue"]);
  } finally { env.uninstall(); }
});

test("old projects without a composition markers field open empty and stay byte-identical", { skip }, async () => {
  const env = nativeEnvironment();
  try {
    const { PZ, engine, project, editor } = env;
    addMarker(env, project, "Main only", 20);
    const comp = engine.newEmptyComp(editor, "Legacy");
    const legacy = plain(project);
    assert.equal(legacy.media[0].comp.id, comp.id);
    assert.equal("markers" in legacy.media[0].comp, false);

    assert.equal(engine.openComp(editor, comp.id).ok, true);
    const activeSaved = plain(project);
    assert.equal(JSON.stringify(activeSaved.sequence), JSON.stringify(legacy.sequence));
    assert.equal(JSON.stringify(activeSaved.media[0]), JSON.stringify(legacy.media[0]));

    const reloaded = await reloadProject(PZ, legacy);
    assert.equal(engine.openComp(reloaded.editor, comp.id).ok, true);
    assert.deepEqual(markerData(reloaded.project), [], "Main markers do not leak into the composition");
    const resaved = plain(reloaded.project);
    assert.equal("markers" in resaved.media[0].comp, false);
    assert.equal(JSON.stringify(resaved.media[0].comp), JSON.stringify(legacy.media[0].comp));
    assert.deepEqual(resaved.sequence.properties.markers, legacy.sequence.properties.markers);
  } finally { env.uninstall(); }
});

test("undo and redo of a composition switch restore each timeline's markers, and clearing removes the field", { skip }, () => {
  const env = nativeEnvironment();
  try {
    const { engine, project, editor } = env;
    addMarker(env, project, "Main cue", 24);
    const comp = engine.newEmptyComp(editor, "Nested");
    assert.equal(engine.openComp(editor, comp.id).ok, true);
    addMarker(env, project, "Comp cue", 10);
    assert.equal(engine.openComp(editor, null).ok, true);
    assert.deepEqual(markerData(project).map(marker => marker.value), ["Main cue"]);

    editor.history.undo();
    assert.equal(engine.activeName(editor), comp.name);
    assert.deepEqual(markerData(project).map(marker => marker.value), ["Comp cue"]);
    editor.history.redo();
    assert.equal(engine.activeName(editor), null);
    assert.deepEqual(markerData(project).map(marker => marker.value), ["Main cue"]);

    assert.equal(engine.openComp(editor, comp.id).ok, true);
    const property = project.sequence.properties.markers;
    property.keyframes.splice(0, property.keyframes.length);
    assert.equal(engine.openComp(editor, null).ok, true);
    const saved = plain(project);
    assert.equal("markers" in saved.media[0].comp, false);
  } finally { env.uninstall(); }
});

test("duplicate copies composition markers independently and delete plus undo restores them", { skip }, async () => {
  const env = nativeEnvironment();
  try {
    const { PZ, engine, project, editor } = env;
    addMarker(env, project, "Main cue", 24);
    const comp = engine.newEmptyComp(editor, "Original");
    assert.equal(engine.openComp(editor, comp.id).ok, true);
    addMarker(env, project, "Original beat", 12);
    const copy = engine.duplicateComp(editor, comp.id);
    assert.equal(copy.ok, true, copy.message);
    const originalMedia = project.media.find(media => media.comp.id === comp.id);
    const copyMedia = project.media.find(media => media.comp.id === copy.id);
    const copyName = copyMedia.properties.name.get();
    assert.deepEqual(copyMedia.comp.markers.map(marker => marker.value), ["Original beat"]);
    copyMedia.comp.markers[0].value = "Mutated copy";
    assert.equal(originalMedia.comp.markers[0].value, "Original beat", "copied markers are independent");

    assert.equal(engine.openComp(editor, copy.id).ok, true);
    assert.deepEqual(markerData(project).map(marker => marker.value), ["Mutated copy"]);
    project.sequence.properties.markers.keyframes[0].value = "Duplicate edit";
    assert.equal(engine.removeComp(editor, copy.id).ok, true);
    assert.equal(engine.isEditing(project), false);
    editor.history.undo();
    assert.equal(engine.activeName(editor), copyName);
    assert.deepEqual(markerData(project).map(marker => marker.value), ["Duplicate edit"]);
    editor.history.redo();
    assert.equal(engine.isEditing(project), false);
    assert.equal(project.media.some(media => media.comp.id === copy.id), false);

    const saved = plain(project);
    const reloaded = await reloadProject(PZ, saved);
    assert.deepEqual(markerData(reloaded.project).map(marker => marker.value), ["Main cue"]);
    assert.equal(engine.openComp(reloaded.editor, comp.id).ok, true);
    assert.deepEqual(markerData(reloaded.project).map(marker => marker.value), ["Original beat"]);
    assert.equal(engine.openComp(reloaded.editor, copy.id).ok, false);
  } finally { env.uninstall(); }
});

test("nested compositions keep their own markers through switch, save and reopen", { skip }, async () => {
  const env = nativeEnvironment();
  try {
    const { PZ, engine, project, editor } = env;
    addMarker(env, project, "Main cue", 24);
    const inner = engine.newEmptyComp(editor, "Inner");
    const outer = engine.newEmptyComp(editor, "Outer");
    assert.equal(engine.openComp(editor, inner.id).ok, true);
    addMarker(env, project, "Inner cue", 8);
    assert.equal(engine.openComp(editor, outer.id).ok, true);
    addMarker(env, project, "Outer cue", 16);
    const track = new PZ.track.video();
    project.sequence.videoTracks.push(track);
    const clip = new PZ.clip.video(2);
    track.clips.push(clip);
    clip.start = 0; clip.length = 30; clip.properties.load();
    await clip.object.load({ type: 2, compId: inner.id, offset: 0, properties: {}, effects: [], objects: [] });
    const saved = plain(project);
    assert.deepEqual(saved.media.find(media => media.comp.id === inner.id).comp.markers.map(marker => marker.value), ["Inner cue"]);
    assert.deepEqual(saved.media.find(media => media.comp.id === outer.id).comp.markers.map(marker => marker.value), ["Outer cue"]);

    const reloaded = await reloadProject(PZ, saved);
    assert.equal(engine.openComp(reloaded.editor, outer.id).ok, true);
    assert.deepEqual(markerData(reloaded.project).map(marker => marker.value), ["Outer cue"]);
    assert.equal(engine.openComp(reloaded.editor, inner.id).ok, true);
    assert.deepEqual(markerData(reloaded.project).map(marker => marker.value), ["Inner cue"]);
    assert.equal(engine.openComp(reloaded.editor, null).ok, true);
    assert.deepEqual(markerData(reloaded.project).map(marker => marker.value), ["Main cue"]);
  } finally { env.uninstall(); }
});

test("rename, resolution, motion blur and length edits inside a composition round trip", { skip }, async () => {
  const env = nativeEnvironment();
  try {
    const { PZ, engine, project, editor } = env;
    addMarker(env, project, "Main cue", 24);
    const comp = engine.newEmptyComp(editor, "Nested");
    assert.equal(engine.openComp(editor, comp.id).ok, true);
    assert.equal(engine.renameComp(editor, comp.id, "Renamed").ok, true);
    project.sequence.properties.resolution.set([640, 360]);
    project.sequence.properties.motionBlur.set(1);
    project.sequence.properties.motionBlurSamples.set(7);
    const track = new PZ.track.video();
    project.sequence.videoTracks.push(track);
    const clip = new PZ.clip.video(5);
    track.clips.push(clip);
    clip.start = 0; clip.length = 120; clip.properties.load();
    clip.object.properties.load();
    project.sequence.length = 120;

    assert.equal(engine.openComp(editor, null).ok, true);
    assert.equal(project.media[0].properties.name.get(), "Renamed");
    assert.deepEqual(Array.from(project.sequence.properties.resolution.get()), [640, 360]);
    assert.equal(project.sequence.properties.motionBlur.get(0), 1);
    assert.equal(project.sequence.properties.motionBlurSamples.get(0), 7);
    assert.equal(project.sequence.length, 60);
    assert.deepEqual(markerData(project).map(marker => marker.value), ["Main cue"]);

    project.sequence.properties.resolution.set([800, 600]);
    assert.equal(engine.openComp(editor, comp.id).ok, true);
    assert.deepEqual(Array.from(project.sequence.properties.resolution.get()), [800, 600]);
    assert.equal(project.sequence.length, 120);
    assert.deepEqual(markerData(project), []);

    const saved = plain(project);
    assert.equal(saved.media[0].properties.name, "Renamed");
    assert.deepEqual(saved.sequence.properties.resolution, [800, 600]);
    assert.equal(saved.sequence.properties.motionBlurSamples.keyframes[0].value, 7);
    assert.equal(saved.media[0].data[1].clips[0].length, 120);

    const reloaded = await reloadProject(PZ, saved);
    assert.equal(reloaded.project.media[0].properties.name.get(), "Renamed");
    assert.deepEqual(Array.from(reloaded.project.sequence.properties.resolution.get()), [800, 600]);
    assert.equal(reloaded.project.sequence.properties.motionBlur.get(0), 1);
    assert.equal(reloaded.project.sequence.properties.motionBlurSamples.get(0), 7);
    const rows = engine.entries(reloaded.editor);
    assert.equal(rows[1].name, "Renamed");
    assert.equal(rows[1].length, 120);
    assert.equal(engine.openComp(reloaded.editor, comp.id).ok, true);
    assert.equal(reloaded.project.sequence.length, 120);
    assert.deepEqual(markerData(reloaded.project), []);
  } finally { env.uninstall(); }
});

test("frame-rate changes scale the stored markers of closed compositions through undo and redo", { skip }, () => {
  const env = nativeEnvironment();
  try {
    const { PZ, engine, project, editor } = env;
    const comp = engine.newEmptyComp(editor, "Nested");
    assert.equal(engine.openComp(editor, comp.id).ok, true);
    addMarker(env, project, "Beat", 30);
    assert.equal(engine.openComp(editor, null).ok, true);
    const before = plain(engine.timingState(project));
    const fast = plain(before);
    const media = project.media.find(item => item.comp.id === comp.id);
    assert.equal(media.comp.markers[0].frame, 30);
    project.sequence.properties.rate.set(60);
    engine.restoreTimingState(project, fast);
    assert.equal(project.media[0].comp.markers[0].frame, 60);
    assert.equal(engine.openComp(editor, comp.id).ok, true);
    assert.deepEqual(Array.from(project.sequence.properties.markers.keyframes, marker => marker.frame), [60]);
    assert.equal(engine.openComp(editor, null).ok, true);

    project.sequence.properties.rate.set(30);
    engine.restoreTimingState(project, before);
    assert.equal(project.media[0].comp.markers[0].frame, 30);
    assert.equal(engine.openComp(editor, comp.id).ok, true);
    assert.deepEqual(Array.from(project.sequence.properties.markers.keyframes, marker => marker.frame), [30]);
  } finally { env.uninstall(); }
});
