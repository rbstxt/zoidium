"use strict";
// Projects with a damaged composition must still draw everything else.
const assert = require("node:assert/strict");
const test = require("node:test");
const { createEnvironment, addClip, addCompMedia } = require("./precomp-fixtures.js");

const clip = (object, start = 0, length = 30) => ({ start, length, properties: {}, link: null, hasMedia: false, object: { properties: {}, effects: [], ...object } });
const comp = id => clip({ type: 2, compId: id, offset: 0, objects: [] });
const track = (...clips) => ({ type: 0, clips });

function draw(env, frame = 5) {
  let layers = 0;
  const layer = env.project.sequence.videoTracks[0].clips[0].object;
  layer.update(frame);
  (function count(node) { layers += 1; for (const child of node.objects || []) count(child); })(layer);
  return layers;
}

test("a composition inside itself is drawn once instead of without an end", () => {
  const env = createEnvironment(), labels = [];
  env.PZ.zoidium = { ...env.PZ.zoidium, projectLoadGuard: { loadPart: (_project, _source, work) => work(), unavailable: (_project, label) => labels.push(label) } };
  // Two ways back into each composition double the layers at every level.
  addCompMedia(env, "A", "Outer", [track(comp("B")), track(comp("B"))]);
  addCompMedia(env, "B", "Inner", [track(comp("A")), track(comp("B")), track(clip({ type: 0 }))]);
  addClip(env, 0, { start: 0, length: 30, compId: "A" });
  assert.equal(draw(env), 1 + 2 * (1 + 3));
  assert.deepEqual([...new Set(labels)].sort(), ['Composition "Inner" inside itself', 'Composition "Outer" inside itself']);
  env.uninstall();
});

test("a composition next to itself is drawn every time", () => {
  const env = createEnvironment();
  addCompMedia(env, "A", "Outer", [track(comp("B")), track(comp("B"))]);
  addCompMedia(env, "B", "Inner", [track(clip({ type: 0 }))]);
  addClip(env, 0, { start: 0, length: 30, compId: "A" });
  assert.equal(draw(env), 1 + 2 * 2);
  env.uninstall();
});

test("the tracks of a composition load through the guard of the project", () => {
  const env = createEnvironment(), sources = [], labels = [];
  env.PZ.zoidium = { ...env.PZ.zoidium, projectLoadGuard: {
    loadPart(project, source, work) { assert.equal(project, env.project); sources.push(source); return work(); },
    unavailable: (_project, label) => labels.push(label) } };
  addCompMedia(env, "A", "Outer", [track(comp("gone")), { type: 1, clips: [] }]);
  addClip(env, 0, { start: 0, length: 30, compId: "A" });
  draw(env);
  env.PZ.schedule.analyzeSequence(env.project.sequence);
  assert.deepEqual([...new Set(sources)].sort(), ["A/audio", "A/video"]);
  assert.ok(labels.length && labels.every(label => label === 'Composition "gone"'));
  env.uninstall();
});
