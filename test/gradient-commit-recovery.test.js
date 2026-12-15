"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const M = require("../zoidium/gradient-model.js");
const source = fs.readFileSync(require.resolve("../zoidium/gradient-native.js"), "utf8");
const stops = [{ position: 0, color: "rgba(0,0,0,1)" }, { position: 1, color: "rgba(255,255,255,1)" }];

function fixture(overrides = {}) {
  const history = { operation: null, finished: 0, discarded: 0 };
  const controls = {
    editStart() { history.operation = { open: true }; },
    editFinish() { history.operation = null; history.finished += 1; },
    ...overrides.controls,
  };
  const widgets = [], warnings = [];
  const document = {
    createElement() {
      return {
        append() {},
        closest: () => ({ pz_controls: { editor: { history } } }),
      };
    },
  };
  const api = {
    create(options) {
      const widget = { element: {}, options, value: options.value };
      widgets.push(widget);
      return widget;
    },
  };
  const window = {
    PZ: { ui: { controls } }, document, ZoidiumGradientEditor: api, ZoidiumGradientModel: M,
    ZoidiumUI: { refreshEditors() {} }, console: { warn(...args) { warnings.push(args); } },
  };
  vm.runInNewContext(source, { window, console: window.console });
  return { api, controls, history, widgets, warnings };
}

test("a failed native gradient cancel closes the history operation and keeps editing usable", () => {
  const f = fixture();
  const property = {
    definition: {}, get: () => stops,
    set() { throw new Error("write failed"); },
  };
  f.controls.generateGradientInput(property);
  const options = f.widgets[0].options;
  assert.equal(options.onStart(), true);
  assert.ok(f.history.operation !== null);
  assert.doesNotThrow(() => options.onFinish(true));
  assert.equal(f.history.operation, null);
  assert.equal(f.history.finished, 1);
  assert.equal(options.onStart(), true, "the control accepts the next edit");
  assert.doesNotThrow(() => options.onFinish(true));
  assert.equal(f.history.operation, null);
  assert.ok(f.warnings.length >= 1);
});

test("a gradient editStart failure discards the operation it opened", () => {
  const f = fixture({
    controls: {
      editStart() {
        f.history.operation = { open: true };
        throw new Error("panel detached");
      },
    },
  });
  const property = { definition: {}, get: () => stops, set() {} };
  f.controls.generateGradientInput(property);
  const options = f.widgets[0].options;
  assert.throws(() => options.onStart(), /panel detached/);
  assert.equal(f.history.operation, null);
  assert.ok(f.history.finished + f.history.discarded >= 1);
});

test("a failed native gradient finish write still closes the history operation", () => {
  const f = fixture({
    controls: {
      editFinish() { throw new Error("history unavailable"); },
    },
  });
  const property = { definition: {}, get: () => stops, set() {} };
  f.controls.generateGradientInput(property);
  const options = f.widgets[0].options;
  assert.equal(options.onStart(), true);
  assert.ok(f.history.operation !== null);
  assert.doesNotThrow(() => options.onFinish(false));
  assert.equal(f.history.operation, null);
  assert.ok(f.warnings.length === 1, "warning is reported once per property");
});
