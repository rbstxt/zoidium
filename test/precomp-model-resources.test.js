"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const model = require("../plugins/precomp-plus/comps-model.js");
const { createEnvironment, addClip, addCompMedia } = require("./precomp-fixtures.js");
const plain = value => JSON.parse(JSON.stringify(value));

function clipRef(compId) {
  return { start: 0, length: 30, properties: { name: compId || "clip" }, link: null, hasMedia: false,
    object: { type: 2, compId, offset: 0, properties: {}, effects: [], objects: [] } };
}

function media(id, name, clips, extra = {}) {
  return { properties: { name: { get: () => name } }, comp: { id, clipLinks: null, ...(extra.comp || {}) },
    data: [{ type: 0, clips }], ...extra };
}

test("composition lengths keep one frame for empty or negative spans and preserve fractions", () => {
  assert.equal(model.lengthOf([]), 1);
  assert.equal(model.lengthOf([{ clips: [] }]), 1);
  assert.equal(model.lengthOf([{ clips: [{ start: 5, length: -10 }] }]), 1);
  assert.equal(model.lengthOf([{ clips: [{ start: 0, length: 0 }] }]), 1);
  assert.equal(model.lengthOf([{ clips: [{ start: 10.5, length: 1.25 }] }]), 11.75);
  assert.equal(model.lengthOf([{ clips: [{ start: -5, length: 8.5 }] }]), 3.5);

  const project = { sequence: { properties: { rate: { value: 30 }, resolution: { value: [1920, 1080] } } } };
  const empty = model.sequenceFor(project, { data: [], comp: { clipLinks: null } });
  assert.equal(empty.length, 1);
  assert.deepEqual(empty.videoTracks, []);
  assert.deepEqual(empty.audioTracks, []);
  assert.equal(empty.clipLinks, null);
  empty.properties.rate.value = 60;
  assert.equal(project.sequence.properties.rate.value, 30, "sequence properties are cloned");

  const links = { seed: 1, links: { 0: { clips: [] } } };
  const sequence = model.sequenceFor(project, {
    data: [
      { type: 0, clips: [{ start: 0, length: 0 }] },
      { type: 1, clips: [{ start: 0, length: 0 }] },
      { clips: [{ start: 0, length: 0 }] },
    ],
    comp: { clipLinks: links },
  });
  assert.equal(sequence.videoTracks.length, 2);
  assert.equal(sequence.audioTracks.length, 1);
  assert.equal(sequence.videoTracks[0].clips.length, 1);
  assert.equal(sequence.audioTracks[0].clips.length, 1);
  assert.equal(sequence.clipLinks, links);
  assert.equal(sequence.length, 1);
});

test("stored Main length keeps zero, fractional and negative values while editing a composition", () => {
  const project = { sequence: { length: 12.5, videoTracks: [], audioTracks: [] } };
  const session = { activeId: null, mainJSON: null };
  assert.equal(model.mainLength(project, session), 12.5);
  session.activeId = "comp";
  session.mainJSON = { length: 0, videoTracks: [], audioTracks: [] };
  assert.equal(model.mainLength(project, session), 0);
  session.mainJSON = { length: 7.25, videoTracks: [], audioTracks: [] };
  assert.equal(model.mainLength(project, session), 7.25);
  session.mainJSON = { length: -2, videoTracks: [], audioTracks: [] };
  assert.equal(model.mainLength(project, session), -2);
  session.mainJSON = {};
  assert.equal(model.mainLength(project, session), 1);
  session.mainJSON = null;
  assert.equal(model.mainLength(project, session), 1);
});

test("composition reachability and usage stop on mutual and self references", () => {
  const project = {
    sequence: { videoTracks: [{ clips: [{ object: { type: 2, compId: "A" } }] }], audioTracks: [] },
    media: [
      media("A", "A", [clipRef("B")]),
      media("B", "B", [clipRef("A")]),
      media("C", "C", [clipRef("C")]),
      media("D", "D", [clipRef("C")]),
      { properties: { name: { get: () => "Broken" } }, comp: { id: 5 }, data: [] },
      { properties: { name: { get: () => "Plain" } }, comp: null, data: [] },
    ],
  };
  const session = { activeId: null, mainJSON: null };
  assert.deepEqual(plain(model.compMedia(project).map(entry => entry.comp.id)), ["A", "B", "C", "D"]);
  assert.equal(model.findComp(project, "missing"), null);
  assert.equal(model.findComp(project, "5"), null);
  assert.equal(model.reaches(project, session, [{ object: { type: 2, compId: "A" } }], "C"), false);
  assert.equal(model.reaches(project, session, [{ object: { type: 2, compId: "D" } }], "C"), true);
  assert.equal(model.reaches(project, session, [{ object: { type: 2, compId: "D" } }], "A"), false);
  assert.equal(model.reaches(project, session, [], "C"), false);

  assert.deepEqual(plain(model.usageOf(project, session, "A")), [
    { name: "Main", count: 1 },
    { name: "B", count: 1 },
  ]);
  assert.deepEqual(plain(model.usageOf(project, session, "C")), [{ name: "C", count: 1 }, { name: "D", count: 1 }]);
  assert.equal(model.describeUsage([{ name: "Main", count: 2 }, { name: "Intro", count: 1 }]),
    "2 clips in Main and 1 clip in Intro");
  assert.equal(model.describeUsage([]), "");
});

test("composition names reject reserved, long and case-insensitive duplicates and stay unique", () => {
  const project = { media: [media("a", "Intro", []), media("b", "x".repeat(60), [])], sequence: { videoTracks: [], audioTracks: [] } };
  assert.equal(model.nameProblem(project, "", null), "Enter a name for the composition.");
  assert.equal(model.nameProblem(project, "x".repeat(61), null), "Names can be 60 characters or fewer.");
  assert.equal(model.nameProblem(project, "main", null), "Main is reserved for the main timeline.");
  assert.equal(model.nameProblem(project, "MAIN", null), "Main is reserved for the main timeline.");
  assert.equal(model.nameProblem(project, "intro", null), 'A composition named "intro" already exists.');
  assert.equal(model.nameProblem(project, "intro", "a"), null);
  assert.equal(model.nameProblem(project, "y".repeat(60), null), null);
  const base = "z".repeat(70);
  const unique = model.uniqueName(project, base);
  assert.equal(unique.length <= 60, true);
  assert.equal(model.nameProblem(project, unique, null), null);

  project.media.push(media("c", unique, []));
  const next = model.uniqueName(project, base);
  assert.notEqual(next, unique);
  assert.equal(next.length <= 60, true);
});

test("composition references, asset keys and clones keep their shapes and order", () => {
  const project = { assets: { list: { a: { key: "a" }, b: { key: "b" } } } };
  assert.deepEqual(model.collectCompRefs({
    type: 2, compId: "x",
    children: [
      { type: 2, compId: 5 },
      { type: "2", compId: "ignored" },
      { type: 2 },
      [{ type: 2, compId: "y" }],
    ],
  }), ["x", "y"]);
  assert.deepEqual(model.collectAssetKeys(project, {
    a: "a", nested: ["b", "other", { again: "a" }], object: { value: "c" },
  }), ["a", "b"]);

  assert.equal(model.clone(undefined), null);
  assert.equal(model.clone(0), 0);
  assert.deepEqual(model.clone({ a: [1, 2] }), { a: [1, 2] });

  const ordered = model.preserveOrder(
    { clips: [], type: 0, extra: 1, nested: { x: 1, y: 2 } },
    { type: 0, clips: [], extra: 2, nested: { y: 4, x: 3 }, added: true },
  );
  assert.deepEqual(Object.keys(ordered), ["clips", "type", "extra", "nested", "added"]);
  assert.deepEqual(Object.keys(ordered.nested), ["x", "y"]);
  assert.deepEqual(ordered.nested, { x: 3, y: 4 });
  assert.equal(JSON.stringify(ordered), '{"clips":[],"type":0,"extra":2,"nested":{"x":3,"y":4},"added":true}');
  assert.deepEqual(model.preserveOrder([1, 2], [3, 4, 5]), [3, 4, 5]);

  assert.deepEqual(model.cloneCompRef({ id: "one", clipLinks: { seed: 0, links: {} } }), { id: "one", clipLinks: null });
  assert.deepEqual(model.cloneCompRef({ id: "one", clipLinks: { seed: 1, links: {} } }), { id: "one", clipLinks: { seed: 1, links: {} } });
  const source = ["Scene clip"];
  const ref = model.cloneCompRef({ id: "one", clipLinks: null, compSource: source });
  source.push("changed");
  assert.deepEqual(ref, { id: "one", clipLinks: null, compSource: ["Scene clip"] });
});

test("media snapshots and insertion clone data and hold only existing assets", async () => {
  const savedPZ = globalThis.PZ;
  const created = [];
  class Media {
    constructor() {
      const name = { value: "", set(value) { this.value = value; }, get() { return this.value; } };
      this.properties = { name };
      created.push(this);
    }
  }
  const assetA = { key: "a" };
  const assetB = { key: "b" };
  const loaded = [];
  globalThis.PZ = { media: Media };
  try {
    const project = {
      assets: {
        list: { a: assetA, b: assetB },
        load(key, forMedia) { loaded.push([key, forMedia]); return key === "a" ? assetA : key === "b" ? assetB : null; },
      },
      media: [{ marker: "existing" }],
    };
    const original = {
      properties: { name: { get: () => "Comp" } },
      data: [{ type: 0, clips: [{ start: 0, length: 30 }] }],
      assets: [assetA, { key: "gone" }],
      comp: { id: "one", clipLinks: { seed: 0, links: {} }, compSource: ["Old clip"] },
    };
    original.properties.name.get = () => "Comp";
    const snapshot = model.snapshotMedia(project, original);
    assert.equal(snapshot.name, "Comp");
    assert.deepEqual(plain(snapshot.assets), ["a"]);
    assert.deepEqual(snapshot.comp, { id: "one", clipLinks: null, compSource: ["Old clip"] });
    snapshot.data[0].clips[0].start = 99;
    assert.equal(original.data[0].clips[0].start, 0, "snapshot data is cloned");

    const insertSnapshot = {
      name: "Intro",
      data: [{ type: 0, clips: [{ start: 2 }] }],
      assets: ["a", "missing", "b"],
      comp: { id: "two", clipLinks: null, compSource: ["Old clip"] },
    };
    const inserted = model.insertMedia(project, insertSnapshot, 0);
    assert.equal(created[0], inserted);
    assert.equal(project.media[0], inserted);
    assert.equal(project.media[1].marker, "existing");
    assert.equal(inserted.properties.name.get(), "Intro");
    assert.equal(inserted.icon, "layers");
    assert.equal(inserted.creationId, null);
    assert.equal(inserted.baseType, "track");
    assert.equal(inserted.preset, false);
    assert.equal(inserted.loaded, true);
    assert.deepEqual(inserted.assets, [assetA, assetB]);
    assert.deepEqual(loaded, [["a", true], ["missing", true], ["b", true]]);
    assert.deepEqual(inserted.comp, { id: "two", clipLinks: null, compSource: ["Old clip"] });
    assert.notEqual(inserted.comp.compSource, insertSnapshot.comp.compSource);
    assert.notEqual(inserted.data, insertSnapshot.data);
    insertSnapshot.data[0].clips[0].start = 42;
    assert.equal(inserted.data[0].clips[0].start, 2);
  } finally {
    if (savedPZ === undefined) delete globalThis.PZ;
    else globalThis.PZ = savedPZ;
  }
});

test("track switches travel with clips and absent fields leave live values alone", () => {
  assert.deepEqual(plain(model.trackSwitches({})), {});
  const track = { enabled: false, track3d: true, skip: false, zoidiumSolo: true, zoidiumLocked: true };
  assert.deepEqual(plain(model.trackSwitches(track)), {
    enabled: false, track3d: true, skip: false, zoidiumSolo: true, zoidiumLocked: true,
  });
  assert.deepEqual(plain(model.trackSwitches({ enabled: false, skip: undefined })), { enabled: false });

  const live = { enabled: true, track3d: false, skip: false, zoidiumSolo: true, zoidiumLocked: true };
  model.applyTrackSwitches(live, { enabled: false, track3d: 1, skip: 0 });
  assert.deepEqual(plain(live), {
    enabled: false, track3d: true, skip: false, zoidiumSolo: true, zoidiumLocked: true,
  });
  model.applyTrackSwitches(live, { zoidiumSolo: false, zoidiumLocked: false });
  assert.equal(live.zoidiumSolo, true);
  assert.equal(live.zoidiumLocked, true);
  assert.doesNotThrow(() => model.applyTrackSwitches(null, { enabled: false }));
  assert.doesNotThrow(() => model.applyTrackSwitches(live, null));
});

test("composition markers stay in the composition reference only when present and clone independently", async () => {
  const markers = [
    { value: "Cue", frame: 12, tween: 0, controlPoints: [[-10, 0], [10, 0]] },
    { value: "Beat", frame: 24, tween: 0, controlPoints: [[-10, 0], [10, 0]],
      zoidiumMarkerGroup: { name: "Beats", color: "#112233", hidden: true } },
  ];
  assert.equal("markers" in model.cloneCompRef({ id: "one", clipLinks: null, markers: [] }), false);
  const ref = model.cloneCompRef({ id: "one", clipLinks: null, markers });
  assert.deepEqual(plain(ref.markers), markers);
  ref.markers[1].zoidiumMarkerGroup.hidden = false;
  assert.equal(markers[1].zoidiumMarkerGroup.hidden, true);
  assert.deepEqual(plain(model.withCompMarkers({ id: "one", clipLinks: null }, markers)).markers, markers);
  assert.deepEqual(plain(model.withCompMarkers({ id: "one", clipLinks: null, markers }, [])), { id: "one", clipLinks: null });

  const mediaEntry = {
    properties: { name: { get: () => "Comp" } },
    comp: { id: "c", clipLinks: null, markers },
    data: [],
  };
  const project = {
    media: [mediaEntry],
    sequence: {
      videoTracks: [], audioTracks: [], clipLinks: null,
      properties: { markers: { keyframes: markers.slice() } },
    },
  };
  model.commitActive(project, { activeId: "c" });
  assert.deepEqual(plain(mediaEntry.comp.markers), markers);
  project.sequence.properties.markers.keyframes.length = 0;
  model.commitActive(project, { activeId: "c" });
  assert.equal("markers" in mediaEntry.comp, false);

  const saved = globalThis.PZ;
  class Media {
    constructor() {
      this.properties = { name: { value: "", set(value) { this.value = value; }, get() { return this.value; } } };
    }
  }
  globalThis.PZ = { media: Media };
  try {
    const assets = { list: {}, load() { return null; } };
    const snapshotProject = { assets, media: [], sequence: { videoTracks: [], audioTracks: [] } };
    const source = { ...mediaEntry, comp: model.cloneCompRef({ id: "c", clipLinks: null, markers }) };
    const snapshot = model.snapshotMedia(snapshotProject, source);
    assert.deepEqual(plain(snapshot.comp.markers), markers);
    source.comp.markers[0].value = "Changed";
    assert.equal(snapshot.comp.markers[0].value, "Cue");
    const inserted = model.insertMedia(snapshotProject, snapshot, 0);
    assert.deepEqual(plain(inserted.comp.markers), markers);
    snapshot.comp.markers[1].zoidiumMarkerGroup.name = "Changed";
    assert.equal(inserted.comp.markers[1].zoidiumMarkerGroup.name, "Beats");
  } finally {
    if (saved === undefined) delete globalThis.PZ;
    else globalThis.PZ = saved;
  }
});

test("active composition commits preserve key order and composition links", () => {
  const mediaEntry = {
    properties: { name: { get: () => "Comp" } },
    comp: { id: "c", clipLinks: null, compSource: ["Source"] },
    data: [{ clips: [], type: 0, extra: 1 }],
  };
  const project = {
    media: [mediaEntry],
    sequence: {
      videoTracks: [{ type: 0, clips: [], extra: 2 }],
      audioTracks: [],
      clipLinks: { seed: 1, links: { 0: { clips: [] } } },
    },
  };
  model.commitActive(project, { activeId: "c" });
  assert.deepEqual(Object.keys(mediaEntry.data[0]), ["clips", "type", "extra"]);
  assert.equal(mediaEntry.data[0].extra, 2);
  assert.deepEqual(plain(mediaEntry.comp), {
    id: "c", clipLinks: { seed: 1, links: { 0: { clips: [] } } }, compSource: ["Source"],
  });
  assert.doesNotThrow(() => model.commitActive({ media: [] }, { activeId: "missing" }));
});

function resourceModule(PZ) {
  const module = { exports: {} };
  const source = fs.readFileSync(path.join(__dirname, "../plugins/precomp-plus/comps-resources.js"), "utf8");
  new Function("module", "exports", "require", "PZ", source)(module, module.exports, require, PZ);
  return module.exports;
}

test("parking a composition resets schedules and disposes native render allocations once", () => {
  class Layer {}
  class Object3D {}
  const resources = resourceModule({ layer: Layer, object3d: Object3D });
  const disposed = [];
  const disposable = (name, extra = {}) => {
    const value = { name, disposed: 0, dispose() { this.disposed += 1; disposed.push(name); }, ...extra };
    return value;
  };
  const texture = name => disposable(name, { isTexture: true, image: { width: 2, height: 2 }, needsUpdate: false });
  const renderTexture = disposable("render-target-texture", { isTexture: true, image: null, needsUpdate: false });
  const target = disposable("render-target", { isWebGLRenderTarget: true, texture: renderTexture });

  const sharedGeometry = disposable("shared-geometry");
  const sharedTexture = texture("shared-texture");
  const material = disposable("material", { isMaterial: true, map: sharedTexture, renderTargetTexture: renderTexture, visible: true });
  const materialB = disposable("material-b", { isMaterial: true, map: texture("material-b-map") });
  const customThree = disposable("custom-three", { isMaterial: true, map: texture("custom-map") });
  const pluginThree = disposable("plugin-three", { isMaterial: true, map: texture("plugin-map") });
  const layerTexture = texture("layer-texture");
  const geometryA = disposable("geometry-a");
  const geometryB = disposable("geometry-b");
  const nestedGeometry = disposable("nested-geometry");
  const childTarget = disposable("child-target", { isWebGLRenderTarget: true });
  const skippedGeometry = disposable("skipped-geometry");

  const node = Object.assign(new Layer(), {
    type: 0,
    threeObj: { geometry: geometryA, material, shadow: { map: target } },
    composite: { quad: { geometry: sharedGeometry, material: [materialB, material] } },
    texture: layerTexture,
    material: { type: "custom", threeObj: customThree },
    envMap: { mirrorCubeCamera: { renderTarget: disposable("env-target", { isWebGLRenderTarget: true }) } },
    motionBlur: { velocityBuffer: disposable("motion-target", { isWebGLRenderTarget: true }) },
    objects: [],
  });
  const childMaterial = disposable("child-material", { isMaterial: true, map: texture("child-map") });
  const child = Object.assign(new Object3D(), {
    type: 2,
    threeObj: { geometry: geometryB, material: childMaterial },
    material: { type: "plugin", threeObj: pluginThree },
    objects: [
      Object.assign(new Object3D(), { type: 1, threeObj: { geometry: nestedGeometry, material: null }, objects: [] }),
    ],
  });
  child.objects[0].objects.push(Object.assign(new Object3D(), { type: 0, threeObj: null, material: null, objects: [], motionBlur: { velocityBuffer: childTarget } }));
  node.objects.push(child);
  const skippedNode = { type: 0, threeObj: { geometry: skippedGeometry } };
  const invalidNode = Object.assign(new Layer(), { type: 99, threeObj: { geometry: skippedGeometry } });
  const audioObject = { type: 1, threeObj: { geometry: skippedGeometry } };

  const video = { resetCount: 0, playing: true, reset() { this.resetCount += 1; },
    el: { paused: false, src: "blob:video", loaded: 0, pause() { this.paused = true; },
      removeAttribute(name) { assert.equal(name, "src"); this.src = null; }, load() { this.loaded += 1; } } };
  const audio = { resetCount: 0, playing: true, reset() { this.resetCount += 1; } };
  const sequence = { videoSchedules: [video], audioSchedules: [audio] };
  const state = { videoTracks: [{ clips: [{ object: node }, { object: skippedNode }, { object: invalidNode }] }], audioTracks: [{ clips: [{ object: audioObject }] }] };

  resources.suspend(state, sequence);
  assert.equal(video.resetCount, 1);
  assert.equal(video.el.paused, true);
  assert.equal(video.el.src, null);
  assert.equal(video.el.loaded, 1);
  assert.equal(video.playing, false);
  assert.equal(audio.resetCount, 1);
  assert.equal(audio.playing, true, "a schedule without an element keeps its flag");
  assert.equal(sharedGeometry.disposed, 1);
  assert.equal(sharedTexture.disposed, 1);
  assert.equal(material.disposed, 1);
  assert.equal(materialB.disposed, 1);
  assert.equal(customThree.disposed, 1);
  assert.equal(pluginThree.disposed, 0, "plugin material wrappers own their allocations");
  assert.equal(geometryA.disposed, 1);
  assert.equal(geometryB.disposed, 1);
  assert.equal(nestedGeometry.disposed, 1);
  assert.equal(skippedGeometry.disposed, 0, "non-native nodes are left alone");
  assert.equal(target.disposed, 1);
  assert.equal(childTarget.disposed, 1);
  assert.equal(layerTexture.disposed, 1);
  assert.ok(state.suspendedTextures instanceof Set);
  assert.equal(state.suspendedTextures.has(sharedTexture), true);
  assert.equal(state.suspendedTextures.has(renderTexture), false, "render-target textures upload no CPU pixels");

  resources.resume(state);
  assert.equal(sharedTexture.needsUpdate, true);
  assert.equal(renderTexture.needsUpdate, false);
  assert.equal(state.suspendedTextures, null);
  resources.resume(state);
});

test("empty and cyclic projects still list, render and refuse unsafe operations", () => {
  const env = createEnvironment();
  try {
    assert.equal(env.engine.entries(env.editor)[0].length, 0);
    const made = env.engine.newEmptyComp(env.editor);
    assert.equal(made.ok, true);
    assert.equal(env.engine.openComp(env.editor, made.id).ok, true);
    const rows = env.engine.entries(env.editor);
    assert.equal(rows[0].length, 0, "empty Main stays zero frames while a composition is open");
    assert.equal(rows[1].length, 1);
    assert.equal(rows[1].editing, true);
    env.engine.openComp(env.editor, null);
  } finally { env.uninstall(); }

  const cyclic = createEnvironment();
  try {
    addCompMedia(cyclic, "A", "A", [{ type: 0, clips: [clipRef("B")] }]);
    addCompMedia(cyclic, "B", "B", [{ type: 0, clips: [clipRef("A")] }]);
    addClip(cyclic, 0, { start: 0, length: 30, compId: "A" });
    const rows = cyclic.engine.entries(cyclic.editor);
    assert.equal(rows[1].uses, 2);
    assert.equal(rows[2].uses, 1);
    const refused = cyclic.engine.removeComp(cyclic.editor, "A");
    assert.equal(refused.ok, false);
    assert.match(refused.message, /used by/);
    assert.doesNotThrow(() => cyclic.PZ.schedule.analyzeSequence(cyclic.project.sequence));
    assert.doesNotThrow(() => {
      const track = cyclic.project.sequence.videoTracks[0];
      track.update(10);
      if (track.layer) track.layer.update(10);
    });
    assert.equal(cyclic.engine.removeComp(cyclic.editor, "missing").ok, false);
    const unused = addCompMedia(cyclic, "U", "Unused", [{ type: 1, clips: [] }]);
    assert.equal(cyclic.engine.referenceSources(cyclic.editor).some(source => source.id === "U"), true);
    assert.equal(cyclic.engine.removeComp(cyclic.editor, "U").ok, true);
    assert.equal(cyclic.engine.referenceSources(cyclic.editor).some(source => source.id === "U"), false);
    assert.equal(cyclic.engine.openComp(cyclic.editor, "U").message, "That composition no longer exists.");
    assert.equal(JSON.stringify(cyclic.project).includes("Unused"), false);
    assert.ok(unused);
  } finally { cyclic.uninstall(); }

  const fractional = createEnvironment();
  try {
    const first = addClip(fractional, 0, { start: 10.5, length: 4.25, name: "First" });
    const second = addClip(fractional, 0, { start: 14.75, length: 2.5, name: "Second" });
    fractional.tracks.selectedClips = [first, second];
    const result = fractional.engine.precompose(fractional.editor, "Fractional");
    assert.equal(result.ok, true, result.message);
    const composite = fractional.project.sequence.videoTracks[0].clips[0];
    assert.equal(composite.start, 10.5);
    assert.equal(composite.length, 6.75);
    const stored = fractional.project.media.find(item => item.comp && item.comp.id === result.id);
    assert.deepEqual(stored.data[0].clips.map(clip => clip.start), [0, 4.25]);
    assert.equal(fractional.engine.entries(fractional.editor)[1].length, 6.75);
  } finally { fractional.uninstall(); }
});
