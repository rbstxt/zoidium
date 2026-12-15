"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const createUi = require("../plugins/layer-input/layer-input-ui");
const createSources = require("../plugins/layer-input/layer-input-sources");

function element(tag) {
  return {
    tagName: String(tag || "div").toUpperCase(),
    children: [],
    classList: { add() {} },
    dataset: {},
    setAttribute() {},
    appendChild(child) { this.children.push(child); child.parentElement = this; },
    replaceChildren() { this.children = []; },
  };
}

function makeHistory() {
  return {
    operation: null,
    commands: [],
    starts: 0,
    finishes: 0,
    startOperation() {
      this.starts += 1;
      this.operation = [];
    },
    pushCommand(fn, arg) {
      this.commands.push([fn, arg]);
      if (this.operation) this.operation.push(() => fn(arg));
    },
    finishOperation() {
      this.finishes += 1;
      this.operation = null;
    },
  };
}

function makeInput(property) {
  const history = makeHistory();
  const project = {
    addressLookup: () => property,
    ui: { onChanged: { update() {} } },
  };
  const consumer = property.parentObject;
  const state = {
    editor: { project, history },
    document: { activeElement: null, createElement: element },
    window: { ZoidiumUI: { notify() {} } },
  };
  const deps = createSources(state, { scheduleValidation() {} });
  Object.assign(deps, {
    getSourceOptions: () => [],
    getCurrentSourceToken: () => "",
    getSourceError: () => "",
    getSourceStatus: () => "",
    getSourceModeOptions: () => [{ value: "source", label: "Source" }],
  });
  const ui = createUi(state, deps);
  const control = ui.createSourceInput(property);
  return { control, history, project, consumer, state, deps };
}

test("a failed source pick still closes its edit operation", () => {
  const property = {
    definition: { name: "Source" },
    parentObject: {},
    get: () => "",
    set() { throw new Error("set failed"); },
    getAddress: () => "source",
  };
  const started = [];
  const finished = [];
  const previousPZ = globalThis.PZ;
  globalThis.PZ = { ui: { controls: {
    editStart() { started.push(1); },
    editFinish() { finished.push(1); },
  } } };
  try {
    const { control } = makeInput(property);
    const select = control.children[0];
    select.value = "track:id:next";
    assert.throws(() => select.onchange(), /set failed/);
    assert.equal(started.length, 1);
    assert.equal(finished.length, 1, "editFinish closes the edit even when the write throws");
  } finally {
    if (previousPZ === undefined) delete globalThis.PZ;
    else globalThis.PZ = previousPZ;
  }
});

test("a mode change history command skips a deleted or detached target", () => {
  const property = {
    definition: { name: "Input", _zoidiumShaderLayerSource: true },
    type: {},
    parentObject: {},
    get: () => "",
    getAddress: () => "input",
    onChanged: { update() {} },
  };
  const { control, history, project } = makeInput(property);
  const mode = control.children[0].children[1];
  mode.value = "source";
  mode.onchange();
  assert.equal(history.operation, null);
  assert.equal(property._zoidiumSourceMode, "source");
  const [exchange, command] = history.commands.at(-1);
  project.addressLookup = () => null;
  assert.doesNotThrow(() => exchange(command));
  assert.equal(property._zoidiumSourceMode, "source");
  const detached = { get parentObject() { throw new TypeError("detached"); } };
  project.addressLookup = () => detached;
  assert.doesNotThrow(() => exchange(command));
  project.addressLookup = () => { throw new Error("no such address"); };
  assert.doesNotThrow(() => exchange(command));
  assert.equal(property._zoidiumSourceMode, "source");
});

test("refreshing a detached source input keeps the previous controls", () => {
  const property = {
    definition: { name: "Source" },
    parentObject: {},
    get: () => "image",
    getAddress: () => "source",
  };
  const { control } = makeInput(property);
  Object.defineProperty(property, "parentObject", {
    configurable: true,
    get() { throw new TypeError("detached object"); },
  });
  assert.doesNotThrow(() => control.pz_update(0));
  const readable = {
    definition: { name: "Source" },
    parentObject: {},
    get() { throw new TypeError("detached property"); },
    getAddress: () => "source",
  };
  const second = makeInput(readable);
  assert.doesNotThrow(() => second.control.pz_update(0));
});
