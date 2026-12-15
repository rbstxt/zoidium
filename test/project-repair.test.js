"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { repair, repairArchive, repairCount, FIELD } = require("../plugins/core/project-repair.js");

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

test("an archive changes only when its project needs a repair", async () => {
  const archive = document => {
    const entry = { name: "project", data: new TextEncoder().encode(JSON.stringify(document)) };
    return { files: [entry], peekFile(name) { return this.files.find(file => file.name === name); } };
  };
  const decode = async data => new TextDecoder().decode(data);
  const intact = archive(project()), entry = intact.files[0];
  await repairArchive(intact, decode);
  assert.equal(intact.files[0], entry);
  assert.equal(repairCount(intact), 0);
  const warn = console.warn;
  console.warn = () => {};
  const damaged = archive(project([null]));
  try { await repairArchive(damaged, decode); } finally { console.warn = warn; }
  assert.equal(repairCount(damaged), 1);
  assert.deepEqual(JSON.parse(await decode(damaged.files[0].data)).sequence.videoTracks[0].clips, []);
});
