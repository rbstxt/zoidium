"use strict";

// Detached consumers, properties and tracks can throw on property getters.
// Layer Input must treat them as empty or unlabeled instead of breaking the
// editor, validation and source picks.

const assert = require("node:assert/strict");
const test = require("node:test");

const LayerInput = require("../plugins/layer-input/layer-input");

function createContext() {
  class VideoTrack {}
  const track = { clips: [] };
  Object.setPrototypeOf(track, VideoTrack.prototype);
  track.parentProject = {};
  const project = { sequence: { videoTracks: [track] } };
  track.parentProject = project;
  return {
    project,
    track,
    context: {
      editor: { project },
      PZ: {
        track: { video: VideoTrack },
        property: { type: { LIST: 10 } },
        ui: { objectTypes: { get: () => [] } },
      },
      document: {
        activeElement: null,
        createElement: () => ({ id: "", textContent: "", remove() {} }),
        getElementById: () => null,
        head: { appendChild() {} },
      },
      window: { clearTimeout, setTimeout },
    },
  };
}

test("a throwing source property getter reads as no source and does not break registration", () => {
  const { context, project, track } = createContext();
  const api = LayerInput.activate(context);
  try {
    const property = {
      definition: { _zoidiumLayerSource: true },
      get() { throw new TypeError("detached property"); },
    };
    const consumer = {
      type: 1,
      parentProject: project,
      parentObject: track,
      customProperties: [property],
    };
    assert.doesNotThrow(() => api.registerConsumer(consumer));
    assert.doesNotThrow(() => api.validateProject(project));
    assert.equal(api.getSourceToken(consumer), "");
    assert.equal(api.getSourceStatus(consumer), "");
    const options = api.getSourceOptions(consumer);
    assert.equal(options[0].value, "");
    assert.equal(options.some((option) => option.label === "(Missing source)"), false);
  } finally {
    LayerInput.deactivate();
  }
});

test("a detached consumer with a throwing property list still lists tracks safely", () => {
  const { context, project, track } = createContext();
  const api = LayerInput.activate(context);
  try {
    const consumer = {
      type: 1,
      parentProject: project,
      parentObject: track,
      get customProperties() { throw new TypeError("detached properties"); },
    };
    assert.doesNotThrow(() => api.registerConsumer(consumer));
    assert.equal(api.getSourceToken(consumer), "");
    assert.equal(api.getSourceStatus(consumer), "");
    const options = api.getSourceOptions(consumer);
    assert.equal(options[0].value, "");
    assert.equal(options.length, 2, "the track remains available");
  } finally {
    LayerInput.deactivate();
  }
});

test("a track whose clip list throws still produces a plain source option", () => {
  const { context, project, track } = createContext();
  Object.defineProperty(track, "clips", {
    get() { throw new TypeError("detached clips"); },
  });
  const api = LayerInput.activate(context);
  try {
    const property = {
      definition: { _zoidiumLayerSource: true },
      get: () => "",
    };
    const consumer = {
      type: 1,
      parentProject: project,
      parentObject: track,
      customProperties: [property],
    };
    const options = api.getSourceOptions(consumer);
    assert.equal(options[1].label, "Track 1");
  } finally {
    LayerInput.deactivate();
  }
});
