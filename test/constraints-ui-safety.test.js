"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { FakeElement } = require("./fake-dom.js");
const { createControls } = require("../plugins/constraints/constraint-ui.js");

function fixture(controls = {}) {
  const history = controls.history || { operation: null, discarded: 0,
    discardOperation() { this.operation = null; this.discarded += 1; } };
  const propertyOps = controls.propertyOps || { setValue() {} };
  const ul = new FakeElement("ul");
  ul.pz_controls = { editor: { history }, propertyOps };
  const document = {
    activeElement: null,
    createElement(tag) {
      const element = new FakeElement(tag);
      if (tag === "select") element.closest = (selector) => (selector === "ul" ? ul : null);
      if (tag === "div") element.pz_frame = 0;
      return element;
    },
  };
  const editCalls = [];
  const PZ = {
    property: { type: { TEXT: 7, OPTION: 6 } },
    ui: { controls: {
      editStart(property) { editCalls.push(["start", property]); history.operation = []; },
      editFinish(property, discard) {
        editCalls.push(["finish", property, Boolean(discard)]);
        if (history.operation !== null) history.operation = null;
      },
    } },
  };
  const store = {
    KEYS: { target: "zoidiumTrackTo", follow: "zoidiumFollow", trackAxis: "zoidiumTrackAxis",
      upAxis: "zoidiumUpAxis", influence: "zoidiumInfluence" },
    CONTROL_IDS: { target: "constraints/track-to", follow: "constraints/follow",
      trackAxis: "constraints/track-axis", upAxis: "constraints/up-axis" },
    readTrackAxis(object) { return object?.properties?.zoidiumTrackAxis?.get?.() ?? 2; },
    readUpAxis(object) { return object?.properties?.zoidiumUpAxis?.get?.() ?? 1; },
    readTarget(object) { return object?.trackTarget ?? ""; },
    readFollow(object) { return ""; },
    readId(object) { return object?.id ?? ""; },
    propertyOf(object, key) { return object?.properties?.[key] || null; },
    ensureId(object) { return object.id || ""; },
  };
  const evaluator = { sceneOf: () => null, sequenceScenes: () => [], resolveTarget: () => null };
  const created = new Map();
  const controlsApi = createControls({ PZ, document, store, evaluator });
  controlsApi.register({ register(id, spec) { created.set(id, spec.create); return () => {}; } });
  return { created, editCalls, history, document };
}

test("failed Constraint edits close the history operation", () => {
  const f = fixture();
  const property = {
    parentObject: {},
    get: () => 2,
    set() { throw new Error("set failed"); },
    getAddress: () => "track-axis",
  };
  const container = f.created.get("constraints/track-axis")(property);
  const select = container.children[0];
  select.value = "1";
  assert.throws(() => select.onchange(), /set failed/);
  assert.equal(f.editCalls.length, 2, "editStart and editFinish both ran");
  assert.equal(f.editCalls[1][2], true, "a failed edit is discarded");
  assert.equal(f.history.operation, null, "no history operation stays open");

  const failure = fixture({ propertyOps: { setValue() { throw new Error("extra failed"); } } });
  const object = { properties: {} };
  const trackAxis = {
    parentObject: object,
    get: () => 2,
    set() {},
    getAddress: () => "track-axis",
  };
  const upAxis = { get: () => 0, getAddress: () => "up-axis" };
  object.properties.zoidiumUpAxis = upAxis;
  const extraContainer = failure.created.get("constraints/track-axis")(trackAxis);
  const extraSelect = extraContainer.children[0];
  extraSelect.value = "0";
  assert.throws(() => extraSelect.onchange(), /extra failed/);
  assert.equal(failure.editCalls.length, 2);
  assert.equal(failure.editCalls[1][2], true);
  assert.equal(failure.history.operation, null);
});

test("detached Constraint controls ignore missing parent objects and properties", () => {
  const f = fixture();
  assert.doesNotThrow(() => detachedTargetControlSafe(f));

  const throwingGet = {
    get parentObject() { throw new TypeError("detached property"); },
    get() { throw new TypeError("detached property"); },
    set() { throw new Error("detached property was written"); },
  };
  const trackContainer = f.created.get("constraints/track-axis")(throwingGet);
  const trackSelect = trackContainer.children[0];
  assert.doesNotThrow(() => trackContainer.pz_update());
  assert.doesNotThrow(() => { trackSelect.value = "1"; trackSelect.onchange(); });
  const upContainer = f.created.get("constraints/up-axis")(throwingGet);
  assert.doesNotThrow(() => upContainer.pz_update());
  assert.doesNotThrow(() => upContainer.children[0].onfocus());
});

function detachedTargetControlSafe(f) {
  const property = { get parentObject() { throw new TypeError("detached object"); } };
  const container = f.created.get("constraints/track-to")(property);
  assert.doesNotThrow(() => container.pz_update());
  const select = container.children[0];
  assert.doesNotThrow(() => select.onfocus());
  assert.doesNotThrow(() => { select.value = ""; select.onchange(); });
}
