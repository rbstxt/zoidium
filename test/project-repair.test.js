"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { repair, repairCount, installLoader, FIELD } = require("../plugins/core/project-repair.js");

const scene = (objects = []) => ({ type: 4, properties: {}, effects: [], objects });
const clip = (start, object = scene(), length = 10) => ({ start, length, properties: {}, object });
const project = (clips = [clip(0)], more = {}) => ({
  assets: {}, media: [],
  sequence: { properties: { resolution: [640, 360], rate: 30 }, length: 60,
    videoTracks: [{ type: 0, clips }], audioTracks: [{ type: 1, clips: [] }], clipLinks: { seed: 0, links: {} } },
  ...more,
});

test("an intact project stays exactly as it is", () => {
  const document = project([clip(0, scene([{ type: 5, objects: [{ type: 0 }], customProperties: [] }])), clip(10, {
    type: 7, properties: {}, effects: [{ type: 0, objects: [{ type: "fxaa" }] }],
    objects: [{ type: 0, objects: [], operations: [{ type: 0 }, { type: 1 }] }],
  })]);
  document.assets["/assets/a.glsl"] = { url: "/assets/a.glsl", source: 3 };
  const before = JSON.stringify(document);
  assert.deepEqual(repair(document), []);
  assert.equal(JSON.stringify(document), before);
});

test("missing lists are added so that the loader can read the rest", () => {
  const document = project([clip(0, { type: 4, properties: {} })]);
  delete document.assets;
  delete document.media;
  delete document.sequence.audioTracks;
  delete document.sequence.clipLinks;
  assert.equal(repair(document).length, 5);
  assert.deepEqual(document.assets, {});
  assert.deepEqual(document.media, []);
  assert.deepEqual(document.sequence.audioTracks, []);
  assert.deepEqual(document.sequence.videoTracks[0].clips[0].object, { type: 4, properties: {}, effects: [], objects: [] });
  assert.equal(document[FIELD], undefined, "nothing was removed");
});

test("an unreadable clip is kept aside and the links of later clips follow", () => {
  const broken = { start: 10, length: 10, properties: { name: "Broken" } };
  const document = project([clip(0), broken, null, clip(20)]);
  document.sequence.clipLinks = { seed: 3, links: { 1: { clips: [[0, 1, 0, 0, 1], [0, 1, 0, 0, 3]] } } };
  repair(document);
  assert.deepEqual(document.sequence.videoTracks[0].clips.map(entry => entry.start), [0, 20]);
  assert.deepEqual(document.sequence.clipLinks.links[1].clips, [[0, 1, 0, 0, 1]]);
  assert.deepEqual(document[FIELD], [{ path: "project.sequence.videoTracks.0.clips.1", data: broken }]);
  // A second damage later does not replace what is already kept.
  document.sequence.videoTracks[0].clips.push({ start: 40, length: 1 });
  repair(document);
  assert.equal(document[FIELD].length, 2);
});

test("a damaged track keeps its place", () => {
  const document = project();
  document.sequence.videoTracks.unshift(null);
  repair(document);
  assert.deepEqual(document.sequence.videoTracks[0], { type: 0, clips: [] });
  assert.equal(document.sequence.videoTracks[1].clips.length, 1);
});

test("numbers that cannot place a clip get a usable value", () => {
  const document = project([clip(0), clip(null), clip(30, scene(), 1e300), clip(50, scene(), -4)]);
  document.sequence.length = null;
  document.sequence.properties = { resolution: [1e300, 360], rate: 0 };
  repair(document);
  assert.deepEqual(document.sequence.videoTracks[0].clips.map(entry => [entry.start, entry.length]), [[0, 10], [10, 10], [30, 20], [50, 1]]);
  assert.equal(document.sequence.length, 51);
  assert.deepEqual(document.sequence.properties, {}, "CM3 uses its defaults");
});

test("damaged assets, effects, objects and shapes do not reach the loader", () => {
  const document = project([clip(0, { type: 4, effects: [null, { type: "fxaa" }], objects: ["x", { type: 5, objects: null }] }),
    clip(10, { type: 7, effects: [], objects: [{ type: 0, operations: [{ type: 0 }] }] })]);
  document.assets = { "/assets/a.glsl": { url: "x" }, "/assets/b.glsl": null, abc: null, def: { sha256: "def" } };
  document.sequence.clipLinks = { seed: null, links: { 4: null, 6: { clips: [] } } };
  repair(document);
  assert.deepEqual(Object.keys(document.assets), ["def"]);
  const [first, second] = document.sequence.videoTracks[0].clips.map(entry => entry.object);
  assert.deepEqual(first.effects, [{ type: "fxaa" }]);
  assert.deepEqual(first.objects, [{ type: 5, objects: [] }]);
  assert.deepEqual(second.objects, [], "the loader creates the default shape");
  assert.deepEqual(document.sequence.clipLinks, { seed: 7, links: { 6: { clips: [] } } });
});

test("a text layer with an unknown inner shape gets a new one, and the old one is kept", () => {
  const styles = [{ type: 0 }, { type: 1 }];
  for (const inner of [{ type: 9, operations: styles }, { operations: styles }, { type: 0, operations: [{ type: 0 }, { type: 9 }] }]) {
    const document = project([clip(0, { type: 7, properties: { childProperties: { text: "Hi" } }, effects: [], objects: [inner] })]);
    const given = JSON.parse(JSON.stringify(inner));
    repair(document);
    const { object } = document.sequence.videoTracks[0].clips[0];
    assert.deepEqual([object.objects, object.properties], [[], { childProperties: { text: "Hi" } }]);
    assert.deepEqual(document[FIELD], [{ path: "project.sequence.videoTracks.0.clips.0.object.objects", data: [given] }]);
  }
});

// Reads an archive as CM3 does: it takes the entries out and converts old formats.
function loader({ upgrade = () => {} } = {}) {
  const PZ = { compatibility: { CM2: { check: archive => archive.files.some(file => file.name === "objects") }, getCurrentVersion: () => "1.0.102" },
    project: { async load(archive) {
      const version = JSON.parse(archive.getFileString("meta")).version, document = JSON.parse(archive.getFileString("project"));
      if (parseInt((version ?? "1.0.21").split(".")[2], 10) < 102) upgrade(document);
      return document;
    } } };
  installLoader(PZ);
  const archive = (document, version = "1.0.102", extra = []) => ({
    files: [["meta", { version }], ["project", document], ...extra].map(([name, value]) => ({ name, data: new TextEncoder().encode(JSON.stringify(value)) })),
    getFileString(name) {
      const index = this.files.findIndex(file => file.name === name);
      return new TextDecoder().decode(this.files.splice(index, 1)[0].data);
    },
  });
  return { archive, open: async file => {
    const { warn } = console;
    console.warn = () => {};
    try { return await PZ.project.load(file); } finally { console.warn = warn; }
  } };
}

test("loading repairs a damaged project and leaves an intact one alone", async () => {
  const { archive, open } = loader();
  const intact = archive(project(), undefined, [["font", {}]]), damaged = archive(project([null]));
  assert.deepEqual(await open(intact), project());
  assert.equal(repairCount(intact), 0);
  assert.deepEqual(intact.files.map(file => file.name), ["font"]);
  assert.deepEqual((await open(damaged)).sequence.videoTracks[0].clips, []);
  assert.equal(repairCount(damaged), 1);
});

test("an old project is converted before the repair looks at it", async () => {
  const upgrade = document => {
    for (const { object } of document.sequence.videoTracks[0].clips) { object.objects = object.group.objects; delete object.group; }
  };
  const { archive, open } = loader({ upgrade }), objects = [{ type: 0 }];
  const old = archive(project([clip(0, { type: 4, properties: {}, effects: [], group: { objects } })]), "1.0.20");
  assert.deepEqual((await open(old)).sequence.videoTracks[0].clips[0].object, { type: 4, properties: {}, effects: [], objects });
  assert.equal(repairCount(old), 0);
  // The conversion itself fails on a null clip, so this project is repaired first.
  const damaged = archive(project([null, clip(0, { type: 4, properties: {}, effects: [], group: { objects } })]), "1.0.20");
  assert.deepEqual((await open(damaged)).sequence.videoTracks[0].clips[0].object.objects, objects);
  assert.equal(repairCount(damaged) > 0, true);
});

test("a version of the wrong type counts as the current one", async () => {
  const { archive, open } = loader({ upgrade: () => assert.fail("no conversion") }), file = archive(project(), 7, [["font", {}]]);
  assert.deepEqual(await open(file), project());
  assert.deepEqual(file.files.map(entry => entry.name), ["font"]);
});

test("an error that no repair explains still reaches the user", async () => {
  const { archive, open } = loader({ upgrade: () => { throw new Error("broken conversion"); } });
  await assert.rejects(open(archive(project(), "1.0.20")), /broken conversion/);
});

const composition = (data, comp = {}) => ({ properties: { name: "Intro" }, assets: [], baseType: "track", data, isComp: true, comp: { id: "comp-1", clipLinks: null, ...comp } });

test("the tracks of a composition are repaired like the tracks of the project", () => {
  const broken = { start: 10, length: 10, properties: { name: "Broken" }, object: null };
  const links = { seed: 3, links: { 1: { clips: [[0, 1, 1, 0, 1], [0, 1, 1, 0, 2], [0, 2, 0, 0, 0]] }, 2: 5 } };
  const media = composition([null, { type: 1, clips: [{ start: 0, length: 5, properties: {} }] },
    { type: 0, clips: [clip(0, { type: 4, properties: {}, effects: null, objects: [null, { type: 0 }] }), broken, clip("x"), clip(20)] }, { type: 0 }],
  { clipLinks: links, markers: [null, { frame: 4, value: {} }] });
  const document = project([clip(0)], { media: [media] });
  repair(document);
  const [empty, audio, video, noClips] = media.data;
  assert.deepEqual([empty, noClips], [{ type: 0, clips: [] }, { type: 0, clips: [] }]);
  assert.deepEqual(audio.clips[0].object, {});
  assert.deepEqual(video.clips.map(entry => entry.start), [0, 10, 20]);
  assert.deepEqual(video.clips[0].object, { type: 4, properties: {}, effects: [], objects: [{ type: 0 }] });
  // The removed clip was number 1 of the second video track.
  assert.deepEqual(media.comp.clipLinks.links, { 1: { clips: [[0, 1, 1, 0, 1], [0, 2, 0, 0, 0]] } });
  assert.deepEqual(media.comp.markers, [{ frame: 4, value: {} }]);
  assert.deepEqual(document[FIELD].find(entry => entry.path === "project.media.0.data.2.clips.1"), { path: "project.media.0.data.2.clips.1", data: broken });
  assert.deepEqual(repair(document), [], "the result needs no second repair");
});

test("a composition without readable tracks or identity still opens, and other media stays as it is", () => {
  const lost = composition({ later: 1 }), nameless = composition([], { id: 5 }), imported = { properties: {}, assets: [], data: null };
  const intact = composition([{ type: 0, clips: [clip(0)], enabled: false }, { type: 1, clips: [] }]), before = JSON.stringify([imported, intact]);
  const document = project([], { media: [lost, nameless, imported, intact] });
  assert.equal(repair(document).length, 2);
  assert.deepEqual(lost.data, []);
  assert.equal(nameless.comp, undefined);
  assert.deepEqual(document[FIELD].map(entry => entry.path), ["project.media.0.data", "project.media.1.comp"]);
  assert.equal(JSON.stringify([imported, intact]), before);
});
