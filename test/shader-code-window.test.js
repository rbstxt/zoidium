"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { indentCode, shaderSymbols } = require("../plugins/shader-plus/code-model.js");
const { FakeElement } = require("./fake-dom.js");
const { installCodeWindows } = require("../plugins/shader-plus/code-window.js");
test("code window does not apply a composing shortcut", () => {
  class Element extends FakeElement {
    append(...items) { items.forEach(item => this.appendChild(item)); }
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  }
  const doc = { createElement: tag => new Element(tag) }, body = new Element("div");
  const property = { expression: { source: "old" }, parentObject: {}, getAddress: () => [0], onExpressionChanged: { watch() {}, unwatch() {} } };
  let edits = 0;
  const project = { addressLookup: () => property };
  const editor = { project, history: { operation: null, startOperation() { edits++; }, finishOperation() {}, discardOperation() {} } };
  const PZ = { ui: { controls: {}, properties: class { setExpression() {} } }, sequence: class {} };
  const context = { PZ, editor, document: doc, window: { setInterval: () => 1, clearInterval() {} }, lifecycle: { onDispose() {} },
    ui: { openWindow(options) { options.mount(body); return { close() {} }; } } };
  const api = installCodeWindows({ context, patch() {}, presetFont() {} });
  api.open(property, true);
  const input = body.querySelector(".zsp-code-input"); input.value = "new";
  let blocked = false;
  body.dispatch("keydown", { key: "Escape", preventDefault() { blocked = true; } });
  assert.equal(blocked, true);
  assert.equal(input.value, "new");
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    input.onkeydown({ key: "Enter", ctrlKey: true, ...composition, preventDefault() {}, stopPropagation() {} });
    assert.equal(edits, 0);
  }
  input.onkeydown({ key: "Enter", ctrlKey: true, preventDefault() {}, stopPropagation() {} });
  assert.equal(edits, 1);
});
test("repeated code window opens release timers and property watchers", () => {
  class Element extends FakeElement { append(...items) { items.forEach(item => this.appendChild(item)); } }
  const doc = { createElement: tag => new Element(tag) }, watchers = new Set(), timers = new Set(), disposers = [];
  const property = { expression: { source: "old" }, parentObject: {}, getAddress: () => [0],
    onExpressionChanged: { watch: fn => watchers.add(fn), unwatch: fn => watchers.delete(fn) } };
  const editor = { project: { addressLookup: () => property }, history: { operation: null } };
  const PZ = { ui: { controls: {} }, sequence: class {} };
  const context = { PZ, editor, document: doc, window: { setInterval(fn) { timers.add(fn); return fn; }, clearInterval(id) { timers.delete(id); } },
    lifecycle: { onDispose: fn => disposers.push(fn) }, ui: { openWindow(options) {
      const cleanup = options.mount(new Element("div")); return { close() { cleanup(); } };
    } } };
  const api = installCodeWindows({ context, patch() {}, presetFont() {} });
  for (let i = 0; i < 15; i++) {
    const win = api.open(property, true);
    assert.equal(timers.size, 1); assert.equal(watchers.size, 1);
    win.close(); assert.equal(timers.size, 0); assert.equal(watchers.size, 0);
  }
  api.open(property, true); disposers[0]();
  assert.equal(timers.size, 0); assert.equal(watchers.size, 0);
});
test("code editor indentation preserves multiline selection and removes only one level", () => {
  assert.deepEqual(indentCode("a\nb\nc", 0, 4), { text: "  a\n  b\nc", start: 2, end: 8 });
  assert.deepEqual(indentCode("  a\n\tb\nc", 0, 7, true), { text: "a\nb\nc", start: 0, end: 4 });
  assert.deepEqual(indentCode("ab", 1, 1), { text: "a  b", start: 3, end: 3 });
  assert.deepEqual(indentCode("\na", 0, 0, true), { text: "\na", start: 0, end: 0 });
  assert.deepEqual(indentCode("a", 0, 0, true), { text: "a", start: 0, end: 0 });
});
test("shader symbol list reflects native GLSL types and texture helper bindings", () => {
  const prop = (name, type, kind) => ({ definition: { type, zoidiumShader: { kind } }, properties: { name: { get: () => name } } });
  const symbols = shaderSymbols({ customProperties: [prop("My Point", 1), prop("Life", 7, "curve"), prop("Palette", 7, "palette"), prop("Title", 7, "text")] }, { expressions: true, controls: [prop("My Slider", 0)] });
  const types = Object.fromEntries(symbols.map(p => [p.name, p.type]));
  assert.equal(types.My_Point, "vec2"); assert.equal(types.Life, "sampler2D"); assert.equal(types.Life_range, "vec2");
  assert.equal(types.Palette, "vec4[16]"); assert.equal(types.Palette_count, "int"); assert.equal(types.Title_size, "vec2");
  assert.equal(types.ctl_My_Slider, "float"); assert.equal(types.zFrame, "float"); assert.equal(types.zCurves, "vec4()");
  assert.ok(!shaderSymbols(null).some(s => s.name === "zTime"));
});

test("symbol types follow explicit GLSL int and bool declarations", () => {
  const p = name => ({ definition: { type: 0, dynamic: true }, properties: { name: { get: () => name } } });
  const entries = shaderSymbols({ properties: { fragShader: { get: () => "uniform highp int Mode; uniform bool Enabled; // uniform vec4 Mode;" } }, customProperties: [p("Mode"), p("Enabled")] });
  assert.equal(entries.find(e => e.name === "Mode").type, "int");
  assert.equal(entries.find(e => e.name === "Enabled").type, "bool");
});
