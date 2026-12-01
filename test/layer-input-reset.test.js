"use strict";
// Effect reset of a Layer Input. The reset writes the definition's empty
// value; a saved project must load that empty value as "no source" and must
// never report a missing track. A track that really disappeared still does.
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm");
const { nativeHost, cache } = require("./expressions-plus-harness");
const { state: shared } = require("../plugins/layer-input/layer-input-state");
const createSources = require("../plugins/layer-input/layer-input-sources");
const createRender = require("../plugins/layer-input/layer-input-render");
const createHost = require("../plugins/layer-input/layer-input-host");
const { installReset } = require("../plugins/shader-plus/reset");

function makeHost() {
  const native = nativeHost(),
    { PZ, context } = native;
  try {
    vm.runInContext(fs.readFileSync(cache + "/ui-1.0.72.js", "utf8"), context);
  } catch (error) {
    if (error.message !== "Image is not defined") throw error;
  }
  class VideoTrack {}
  const track = (name) => {
    const value = Object.create(VideoTrack.prototype);
    value.clips = [{ properties: { name: { get: () => name } } }];
    return value;
  };
  const first = track("First"),
    second = track("Second");
  const root = new PZ.object(),
    effect = Object.create(PZ.effect.shader.prototype);
  effect.type = 1;
  root.children = [effect];
  effect.parent = root;
  effect.customProperties = new PZ.objectList(effect, PZ.property);
  effect.children = [effect.customProperties];
  const project = {
    sequence: { videoTracks: [first, second] },
    ui: { onChanged: { update() {} } },
    addressLookup: (address) =>
      address.reduce((node, key) => (node.children ? node.children[key] : node[key]), root),
  };
  first.parentProject = project;
  second.parentProject = project;
  Object.defineProperty(effect, "parentProject", { configurable: true, value: project });
  const editor = { project, onProjectChanged: new PZ.observable() };
  editor.history = new PZ.ui.history(editor);
  editor.history.projectChanged();

  const testPZ = Object.assign({}, PZ, { track: { video: VideoTrack } });
  Object.assign(shared, { editor, PZ: testPZ, installation: { active: true } });
  const deps = { scheduleValidation() {} };
  Object.assign(deps, createSources(shared, deps));
  Object.assign(deps, createRender(shared, deps));
  shared.api = { setSource: deps.setConsumerSource };
  const hostApi = createHost(shared, deps);
  Object.assign(deps, hostApi);
  // The plugin installs this with its other CM3 patches during activation.
  if (typeof hostApi.installSourceLoadPatch === "function") hostApi.installSourceLoadPatch();
  return { PZ, effect, project, editor, deps, hostApi, first, second, native };
}

function addLayerInput(host, name) {
  host.hostApi.installShaderPropertyType();
  const definition = shared.propertyTypeEntry.type;
  const property = host.PZ.property.create(definition);
  host.effect.customProperties.push(property);
  property.load();
  property.properties.name.set(name);
  host.deps.registerConsumer(host.effect);
  return property;
}

function resetAll(host) {
  const ops = new host.PZ.ui.properties(host.editor);
  host.editor.history.startOperation();
  ops.resetAll(host.effect.customProperties);
  host.editor.history.finishOperation();
}

function status(host, property) {
  return {
    value: property.get(0),
    options: host.deps.getSourceOptions(host.effect, property),
    error: host.deps.getSourceStatus(host.effect, property),
    track: host.deps.getConsumerTrack(host.effect, property),
  };
}

test("a reset layer input keeps its empty choice and reports no missing track", () => {
  const host = makeHost();
  const property = addLayerInput(host, "Input");
  const token = host.deps.getSourceOptions(host.effect, property)[2].value;
  assert.equal(host.deps.setConsumerSource(host.effect, token, { sourceProperty: property }), true);
  assert.equal(property.get(0), token);
  resetAll(host);
  const after = status(host, property);
  assert.equal(after.value, "");
  assert.equal(after.track, null);
  assert.equal(after.error, "");
  assert.equal(after.options[0].value, "");
  assert.equal(after.options[0].label, "(No source)");
  assert.equal(after.options.some((option) => option.label === "(Missing source)"), false);
});

test("the Shader+ custom property reset leaves the same empty choice", () => {
  const host = makeHost();
  const property = addLayerInput(host, "Input");
  const token = host.deps.getSourceOptions(host.effect, property)[2].value;
  host.deps.setConsumerSource(host.effect, token, { sourceProperty: property });
  const { resetCustom } = installReset({ context: { PZ: host.PZ, editor: host.editor }, patch: host.native.patch });
  assert.equal(resetCustom(host.effect), true);
  const after = status(host, property);
  assert.equal(after.value, "");
  assert.equal(after.error, "");
  assert.equal(after.options.some((option) => option.label === "(Missing source)"), false);
});

test("undo of the reset restores the source and redo clears it again", () => {
  const host = makeHost();
  const property = addLayerInput(host, "Input");
  const token = host.deps.getSourceOptions(host.effect, property)[2].value;
  host.deps.setConsumerSource(host.effect, token, { sourceProperty: property });
  resetAll(host);
  assert.equal(property.get(0), "");
  host.editor.history.undo();
  assert.equal(property.get(0), token);
  assert.equal(host.deps.getConsumerTrack(host.effect, property), host.second);
  host.editor.history.redo();
  assert.equal(property.get(0), "");
  assert.equal(host.deps.getConsumerTrack(host.effect, property), null);
});

test("a saved reset value reloads as an empty source", () => {
  const host = makeHost();
  const property = addLayerInput(host, "Input");
  const token = host.deps.getSourceOptions(host.effect, property)[2].value;
  host.deps.setConsumerSource(host.effect, token, { sourceProperty: property });
  resetAll(host);
  const saved = JSON.parse(JSON.stringify(property));
  assert.equal(saved.value, "");
  const reopened = host.PZ.property.create(saved.type);
  reopened.load(saved);
  const after = status(host, reopened);
  assert.equal(after.value, "");
  assert.equal(after.error, "");
  assert.equal(after.options.some((option) => option.label === "(Missing source)"), false);
});

test("a project that already stored the record as the value shows no source", () => {
  const host = makeHost();
  const property = addLayerInput(host, "Input");
  const token = host.deps.getSourceOptions(host.effect, property)[2].value;
  host.deps.setConsumerSource(host.effect, token, { sourceProperty: property });
  resetAll(host);
  const saved = JSON.parse(JSON.stringify(property));
  // An earlier build kept the whole record as the value of a saved empty
  // source. Such a project must open on the empty choice.
  saved.value = JSON.parse(JSON.stringify(saved.type));
  const reopened = host.PZ.property.create(saved.type);
  reopened.load(saved);
  const after = status(host, reopened);
  assert.equal(after.error, "");
  assert.equal(after.track, null);
  assert.equal(after.options.some((option) => option.label === "(Missing source)"), false);
  assert.equal(after.options[0].value, "");
});

test("a deleted source track still reports a missing source", () => {
  const host = makeHost();
  const property = addLayerInput(host, "Input");
  const token = host.deps.getSourceOptions(host.effect, property)[2].value;
  host.deps.setConsumerSource(host.effect, token, { sourceProperty: property });
  host.project.sequence.videoTracks = [host.first];
  // A sequence change schedules this validation, which re-resolves sources.
  host.deps.validateProject(host.project);
  const after = status(host, property);
  assert.equal(after.error, "Source track is missing");
  assert.equal(after.options.some((option) => option.label === "(Missing source)"), true);
});
