"use strict";
// A saved legacy Layer Input references its track by position. Reordering or
// deleting tracks must not make that positional address resolve to a
// different track: the resolved track is remembered, so the source keeps its
// track after a reorder and reports a missing track once that track is gone.
// The consumer sits on its own track so a wrong re-bind is visible as another
// track rather than being hidden by the cycle check.
const test = require("node:test"),
  assert = require("node:assert/strict");
const { state: shared } = require("../plugins/layer-input/layer-input-state");
const createSources = require("../plugins/layer-input/layer-input-sources");
const createRender = require("../plugins/layer-input/layer-input-render");

const LEGACY_PREFIX = "track:";

function makeHost() {
  class VideoTrack {}
  const track = (name) => {
    const value = Object.create(VideoTrack.prototype);
    value.clips = [{ properties: { name: { get: () => name } } }];
    return value;
  };
  const owner = track("Owner"),
    first = track("First"),
    second = track("Second"),
    third = track("Third");
  const project = {
    sequence: { videoTracks: [owner, first, second, third] },
    ui: { onChanged: { update() {} } },
    // CM3's positional address walks the parent's child list. Here that list
    // is the current track order, which is what a legacy token means.
    addressLookup(address) {
      let node = project.sequence.videoTracks;
      for (const key of address) {
        if (node == null) return null;
        node = node[key];
      }
      return node || null;
    },
  };
  for (const value of [owner, first, second, third]) value.parentProject = project;

  let stored = "";
  const property = {
    definition: { _zoidiumLayerSource: true },
    get: () => stored,
    set: (value) => {
      stored = String(value);
    },
  };
  const consumer = {
    type: 1,
    parentProject: project,
    parentObject: owner,
    customProperties: [property],
  };

  const testPZ = { track: { video: VideoTrack }, clip: null };
  Object.assign(shared, { editor: { project }, PZ: testPZ });
  const deps = { scheduleValidation() {} };
  Object.assign(deps, createSources(shared, deps));
  Object.assign(deps, createRender(shared, deps));
  deps.registerConsumer(consumer);
  shared.consumers.add(consumer);
  return { project, consumer, property, deps, owner, first, second, third };
}

function makeTrack(host, name) {
  const value = Object.create(Object.getPrototypeOf(host.first));
  value.clips = [{ properties: { name: { get: () => name } } }];
  value.parentProject = host.project;
  return value;
}

function selectLegacy(host, index) {
  host.property.set(LEGACY_PREFIX + JSON.stringify([index]));
  host.deps.registerConsumer(host.consumer);
  return host.deps.getConsumerTrack(host.consumer, host.property);
}

test("a legacy positional source keeps its track when the tracks are reordered", () => {
  const host = makeHost();
  assert.equal(selectLegacy(host, 2), host.second);
  // Swapping the two tracks puts First in the slot the token names.
  host.project.sequence.videoTracks = [host.owner, host.second, host.first, host.third];
  host.deps.validateProject(host.project);
  const track = host.deps.getConsumerTrack(host.consumer, host.property);
  assert.equal(track, host.second, "the source must not follow the positional slot");
  assert.notEqual(track, host.first);
  assert.equal(host.deps.getSourceStatus(host.consumer, host.property), "");
  assert.equal(host.property.get(0), LEGACY_PREFIX + JSON.stringify([2]));
});

test("a legacy positional source stays missing when its track is deleted", () => {
  const host = makeHost();
  assert.equal(selectLegacy(host, 2), host.second);
  host.project.sequence.videoTracks = [host.owner, host.first, host.third];
  host.deps.validateProject(host.project);
  assert.equal(host.deps.getConsumerTrack(host.consumer, host.property), null);
  assert.equal(host.deps.getSourceStatus(host.consumer, host.property), "Source track is missing");
  const options = host.deps.getSourceOptions(host.consumer, host.property);
  assert.equal(options.some((option) => option.label === "(Missing source)"), true);
});

test("a deleted legacy source is not taken over by the track that fills its slot", () => {
  const host = makeHost();
  assert.equal(selectLegacy(host, 2), host.second);
  // Delete Second and insert a new track at the same position.
  const replacement = makeTrack(host, "Replacement");
  host.project.sequence.videoTracks = [host.owner, host.first, replacement, host.third];
  host.deps.validateProject(host.project);
  assert.equal(host.deps.getConsumerTrack(host.consumer, host.property), null);
  assert.equal(host.deps.getSourceStatus(host.consumer, host.property), "Source track is missing");
  assert.equal(host.property.get(0), LEGACY_PREFIX + JSON.stringify([2]));
});

test("a legacy positional source keeps its track when a track before it is removed", () => {
  const host = makeHost();
  assert.equal(selectLegacy(host, 3), host.third);
  host.project.sequence.videoTracks = [host.owner, host.second, host.third];
  host.deps.validateProject(host.project);
  assert.equal(host.deps.getConsumerTrack(host.consumer, host.property), host.third);
  assert.equal(host.deps.getSourceStatus(host.consumer, host.property), "");
});

test("a stable source follows its track through a reorder", () => {
  const host = makeHost();
  const token = host.deps.trackToken(host.second);
  host.property.set(token);
  host.deps.registerConsumer(host.consumer);
  assert.equal(host.deps.getConsumerTrack(host.consumer, host.property), host.second);
  host.project.sequence.videoTracks = [host.owner, host.third, host.first, host.second];
  host.deps.validateProject(host.project);
  assert.equal(host.deps.getConsumerTrack(host.consumer, host.property), host.second);
  assert.equal(host.deps.getSourceStatus(host.consumer, host.property), "");
});

test("a pinned legacy source reports a stable identifier for saving", () => {
  const host = makeHost();
  assert.equal(selectLegacy(host, 2), host.second);
  const stable = host.deps.trackToken(host.second);
  assert.equal(host.deps.getCurrentSourceToken(host.consumer, host.property), stable);
  host.project.sequence.videoTracks = [host.owner, host.third, host.first, host.second];
  host.deps.validateProject(host.project);
  assert.equal(host.deps.getCurrentSourceToken(host.consumer, host.property), stable);
  // The saved identifier names the same track after another reorder.
  host.project.sequence.videoTracks = [host.second, host.owner, host.third, host.first];
  host.property.set(stable);
  host.deps.registerConsumer(host.consumer);
  assert.equal(host.deps.getConsumerTrack(host.consumer, host.property), host.second);
});

test("an unresolvable legacy positional source reports a missing track", () => {
  const host = makeHost();
  assert.equal(selectLegacy(host, 9), null);
  assert.equal(host.deps.getSourceStatus(host.consumer, host.property), "Source track is missing");
});
