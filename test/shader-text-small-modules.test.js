"use strict";

require("./migrate-test-apis.js").ensureMainRealmApis();
const assert = require("node:assert/strict");
const test = require("node:test");
const { FakeElement } = require("./fake-dom.js");
const { installDiagnostics } = require("../plugins/shader-plus/code-diagnostics.js");
const { createCurveGraph } = require("../plugins/shader-plus/curve-graph.js");
const { settingsFields } = require("../plugins/shader-plus/settings-fields.js");
const curves = require("../plugins/material-plus/graph-curves.js");
const curveMath = require("../plugins/shader-plus/curve-math.js");
const { KINDS, DEFAULT_CURVE } = require("../plugins/shader-plus/kinds.js");
const { symbols } = require("../plugins/shader-plus/code-assist.js");
const legacy = require("../plugins/text-plus/legacy-text-scale.js");
const textProperties = require("../plugins/text-plus/text-plus-properties.js");
const { DEGREES_TO_RADIANS, PIVOT_LABELS, DELAY_ORDER_LABELS } = require("../plugins/text-plus/text-plus-utils.js");

class Element extends FakeElement {
  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }
  get value() {
    return this._value ?? "";
  }
  set value(value) {
    this._value = value == null ? "" : String(value);
  }
  get selectedIndex() {
    return this.children.findIndex(child => child.value === this.value);
  }
  set selectedIndex(index) {
    this.value = index >= 0 && index < this.children.length ? this.children[index].value : "";
  }
  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}

function diagnosticsHarness() {
  const doc = { createElement: tag => new Element(tag) };
  const body = new Element("div");
  const pane = new Element("div");
  body.append(pane);
  const input = new Element("textarea");
  input.ownerDocument = { defaultView: { getComputedStyle: () => ({ lineHeight: "20px" }) } };
  input.focus = () => { input.focused = true; };
  pane.append(input);
  const status = new Element("div");
  const timers = new Map();
  let nextTimer = 1;
  const global = {
    setTimeout(callback, delay) {
      const id = nextTimer++;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  };
  const logs = { 2: "" };
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    createShader: type => ({ type }), createProgram: () => ({}),
    shaderSource(shader, text) { shader.source = text; },
    compileShader() {},
    getShaderInfoLog: shader => logs[shader.type] || "",
    getShaderParameter: (shader, parameter) => {
      if (parameter !== 3) return true;
      return shader.type === 1 ? true : !state.fragmentError;
    },
    attachShader() {}, linkProgram() {},
    getProgramParameter: () => true, getProgramInfoLog: () => "",
    deleteProgram() {}, deleteShader() {},
  };
  const property = {
    definition: { type: 0, dynamic: true },
    properties: { name: { get: () => "Amount" } },
  };
  const state = { validity: true, current: "precision highp float;", redrawn: null, fragmentError: false };
  input.value = state.current;
  const effect = { customProperties: [property], properties: { fragShader: { get: () => state.current } } };
  const writes = [];
  const aids = { write: edit => { writes.push(edit); }, dispose() {} };
  const diagnostics = installDiagnostics({
    input, pane, body,
    node(tag, className, text, parent = body) {
      const element = new Element(tag);
      element.className = className || "";
      element.textContent = text || "";
      parent.append(element);
      return element;
    },
    global, context: {
      apis: { shaderPipeline: { preview(_effect, source) {
        return {
          defines: {}, source, expanded: source, vertexShader: "void main(){}",
          locations: source.split("\n").map((_, index) => index + 1),
        };
      } } },
      editor: { mainViewport: { renderer: { getContext: () => gl } } },
    },
    effect, entries: () => symbols(effect), aids,
    valid: () => state.validity,
    status,
    redraw: bad => { state.redrawn = bad; },
  });
  function runNextTimer() {
    const [id, timer] = timers.entries().next().value;
    timers.delete(id);
    timer.callback();
    return timer;
  }
  return { body, pane, input, status, timers, global, logs, state, effect, writes, diagnostics, runNextTimer };
}

test("shader diagnostics debounce checks, show declaration hints, and jump to reported lines", () => {
  const h = diagnosticsHarness();
  h.diagnostics.schedule();
  assert.equal(h.timers.size, 1);
  assert.equal([...h.timers.values()][0].delay, 400);
  h.runNextTimer();
  assert.equal(h.status.textContent, "Check passed");
  assert.equal(h.status.classList.contains("is-error"), false);
  assert.equal(h.body.querySelector(".zsp-code-diagnostics").hidden, false);
  const hintButton = h.body.querySelector(".zsp-code-hint").children[0];
  assert.match(hintButton.textContent, /Amount has no uniform declaration/);
  const declare = h.body.querySelector(".zsp-code-hint").children[1];
  declare.onclick();
  assert.equal(h.writes.length, 1);
  assert.match(h.writes[0].text, /uniform float Amount;/);
  assert.equal(h.writes[0].start, 0);
  assert.equal(h.writes[0].end, 0);

  h.input.value = "precision highp float;\nvoid a() {}\nvoid b() {}\nvoid c() { bad }\n";
  h.state.current = h.input.value;
  h.state.fragmentError = true;
  h.logs[2] = "ERROR: 0:4: 'bad' : undeclared identifier";
  h.diagnostics.schedule();
  h.runNextTimer();
  assert.deepEqual(Array.from(h.diagnostics.lines()), [4]);
  assert.deepEqual(Array.from(h.state.redrawn), [4]);
  assert.equal(h.input.getAttribute("aria-invalid"), "true");
  const panel = h.body.querySelector(".zsp-code-diagnostics");
  const issue = panel.children.find(child => child.classList.contains("zsp-code-issue"));
  assert.match(issue.textContent, /Line 4: 'bad' : undeclared identifier/);
  issue.onclick();
  const line4Start = h.input.value.indexOf("void c()");
  assert.equal(h.input.focused, true);
  assert.equal(h.input.selectionStart, line4Start);
  assert.equal(h.input.selectionEnd, line4Start + "void c() { bad }".length);
  assert.equal(h.input.scrollTop, 20);
});

test("shader diagnostics keep warnings off the error line set, stop on invalid targets, and dispose timers", () => {
  const h = diagnosticsHarness();
  h.input.value = "precision highp float;\nuniform float Amount;\nvoid main() {\n  // warning line\n}\n";
  h.state.current = h.input.value;
  h.state.fragmentError = false;
  h.logs[2] = "WARNING: 0:4: unused value";
  h.diagnostics.schedule();
  h.runNextTimer();
  assert.equal(h.diagnostics.lines().size, 0);
  assert.equal(h.input.getAttribute("aria-invalid"), "false");
  const warning = h.body.querySelector(".zsp-code-diagnostics").children.find(child => child.textContent.includes("Line 4"));
  assert.ok(warning.classList.contains("is-hint"));

  h.state.fragmentError = true;
  h.logs[2] = "ERROR: 0:2: bad";
  h.state.validity = false;
  h.diagnostics.schedule();
  h.runNextTimer();
  assert.equal(h.diagnostics.lines().size, 0, "an invalid target leaves no stale errors");

  h.state.validity = true;
  h.logs[2] = "ERROR: 0:2: bad";
  h.diagnostics.schedule();
  assert.equal(h.timers.size, 1);
  const panel = h.body.querySelector(".zsp-code-diagnostics");
  const overlay = h.pane.querySelector(".zsp-code-errors");
  h.diagnostics.dispose();
  assert.equal(h.timers.size, 0);
  assert.equal(panel.removed, true);
  assert.equal(overlay.removed, true);
  assert.equal((h.input.listeners.scroll || []).length, 0);
});

function curveProperty(value, shader = {}, fallback) {
  const property = {
    value,
    definition: { zoidiumShader: shader, value: fallback === undefined ? value : fallback },
    get() { return this.value; },
    set(next) { this.value = next; },
  };
  return property;
}

function captureCurveGraph(property) {
  let context = null;
  const widget = createCurveGraph(property, {
    doc: {}, PZ: { ui: { controls: {} } },
    curves: {
      ...curves,
      createCurveControl(_property, value) {
        context = value;
        return { context };
      },
    },
  });
  return { widget, context };
}

test("Shader+ curve graph passes channel, axis, sampler, handle, preset and reset options", () => {
  const rgba = JSON.stringify({ channels: "rgba", range: [-2, 4], composite: [[0, 0], [1, 1]] });
  const property = curveProperty(rgba, {
    editor: "graph",
    axis: ["Start", "Peak", "End", "Ignored"],
    default: rgba,
  });
  const { widget, context } = captureCurveGraph(property);
  assert.ok(widget.context);
  assert.equal(typeof context.document, "object");
  assert.deepEqual(Array.from(context.channels, channel => [channel.id, channel.shortName, channel.name]), [
    ["composite", "RGB", "RGB"],
    ["red", "R", "red"],
    ["green", "G", "green"],
    ["blue", "B", "blue"],
    ["alpha", "A", "alpha"],
  ]);
  assert.equal(context.handles.get, curveMath.segmentHandles);
  assert.equal(context.handles.move, curveMath.moveHandle);
  assert.equal(context.handles.movePoint, curveMath.movePointHandles);
  assert.equal(context.options.filled, true);
  assert.equal(context.options.tools, true);
  assert.equal(context.options.presets, curveMath.PRESETS);
  assert.deepEqual(Array.from(context.options.axis), ["Start", "Peak", "End"]);
  assert.deepEqual(Array.from(context.options.range()), [-2, 4]);
  assert.deepEqual(Array.from(context.options.reset("red")), [[0, 0], [1, 1]]);
  assert.equal(typeof context.createSampler([[0, 0], [1, 1]]), "function");
  assert.equal(typeof context.parseState(rgba).composite[0][0], "number");

  const single = curveProperty(JSON.stringify({ points: [[0, 0], [1, 1]] }), {
    editor: "curves", axis: "Low / Middle / High",
  });
  const second = captureCurveGraph(single).context;
  assert.deepEqual(Array.from(second.channels, channel => [channel.id, channel.shortName, channel.name]), [
    ["composite", "Y", "Value"],
  ]);
  assert.equal(second.options.filled, false);
  assert.equal(second.options.axis, null, "the curves editor hides the graph axis labels");

  const stringAxis = curveProperty(DEFAULT_CURVE, { axis: " Low / Middle / High / Extra" });
  assert.deepEqual(Array.from(captureCurveGraph(stringAxis).context.options.axis), ["Low", "Middle", "High"]);
  const badAxis = curveProperty(DEFAULT_CURVE, { axis: "No slash" });
  assert.deepEqual(Array.from(captureCurveGraph(badAxis).context.options.axis), ["0", "1"]);
});

test("Shader+ curve graph preserves extra fields and handles when serializing edits and resets", () => {
  const defaultCurve = JSON.stringify({
    channels: "single", range: [0, 1],
    composite: [[0, 0], [1, 1]], red: [[0, 1], [1, 0]],
    green: [[0, 0], [1, 1]], blue: [[0, 0], [1, 1]],
  });
  const raw = JSON.stringify({
    custom: "keep",
    channels: "rgba",
    range: [-3, 7],
    composite: [[0, 0], [0.5, 0.25, null, { out: [0.6, 0.4] }], [1, 1]],
    red: [[0, 0], [1, 1]], green: [[0, 0], [1, 1]], blue: [[0, 0], [1, 1]],
    alpha: [[0, 0.25], [1, 0.75]],
  });
  const property = curveProperty(raw, { default: JSON.stringify({ channels: "rgba", red: [[0, 1], [1, 0]], alpha: [[0, 0], [1, 1]] }) });
  const { context } = captureCurveGraph(property);
  const parsed = context.parseState(property.get());
  assert.equal(parsed.composite[1][3].out[0], 0.6);
  assert.equal(parsed.channels, "rgba");
  assert.deepEqual(Array.from(parsed.range), [-3, 7]);
  const sampler = context.createSampler(parsed.composite);
  assert.equal(sampler(0), 0);
  assert.equal(sampler(1), 1);
  assert.ok(Number.isFinite(sampler(0.5)));
  assert.deepEqual(Array.from(context.options.reset("red")), [[0, 1], [1, 0]]);
  assert.deepEqual(Array.from(context.options.reset("green")), [[0, 0], [1, 1]], "missing reset channel falls back to identity");

  parsed.red = [[0, 0], [0.25, 1], [1, 0]];
  parsed.composite = [[0, 0], [1, 1]];
  const saved = JSON.parse(context.serializeState(parsed));
  assert.equal(saved.custom, "keep");
  assert.equal(saved.channels, "rgba");
  assert.deepEqual(saved.range, [-3, 7]);
  assert.deepEqual(saved.points, [[0, 0], [1, 1]]);
  assert.deepEqual(saved.composite, [[0, 0], [1, 1]]);
  assert.deepEqual(saved.red, [[0, 0], [0.25, 1], [1, 0]]);
  assert.deepEqual(saved.alpha, [[0, 0.25], [1, 0.75]]);

  property.set(JSON.stringify(saved));
  const again = context.parseState(property.get());
  again.blue = [[0, 0], [0.5, 0.5], [1, 1]];
  const second = JSON.parse(context.serializeState(again));
  assert.equal(second.custom, "keep");
  assert.deepEqual(second.blue, [[0, 0], [0.5, 0.5], [1, 1]]);
});

test("settings fields build labeled rows with grid alignment, inputs and select fallback", () => {
  const doc = { createElement: tag => new Element(tag) };
  const row = new Element("li");
  row.style.gridTemplateColumns = "140px 1fr";
  const parent = new Element("div");
  const { fields, line, input, select } = settingsFields(doc, row, 15);

  const text = input(parent, "name", "Name", null);
  assert.equal(text.tagName, "INPUT");
  assert.equal(text.type, "text");
  assert.equal(text.value, "");
  assert.equal(text.step, undefined);
  assert.equal(text.getAttribute("aria-label"), "Name");
  assert.equal(fields.name, text);
  const firstLine = parent.children[0];
  assert.equal(firstLine.className, "zsp-settings-line");
  assert.equal(firstLine.style.gridTemplateColumns, "140px 1fr");
  assert.equal(firstLine.children[0].textContent, "Name");
  assert.equal(firstLine.children[0].title, "Name");
  assert.equal(firstLine.children[0].style.paddingLeft, "15px");
  assert.equal(firstLine.children[1].className, "editbox");
  assert.equal(firstLine.children[1].children[0], text);

  const number = input(parent, "count", "Count", 0, "number");
  assert.equal(number.type, "number");
  assert.equal(number.step, "any");
  assert.equal(number.value, "0");
  const blank = input(parent, "blank", "Blank", undefined);
  assert.equal(blank.value, "");

  const dropdown = select(parent, "mode", "Mode", [["a", "Alpha"], ["b", "Beta"]], "b");
  assert.equal(dropdown.tagName, "SELECT");
  assert.deepEqual(Array.from(dropdown.children, option => [option.value, option.textContent]), [["a", "Alpha"], ["b", "Beta"]]);
  assert.equal(dropdown.value, "b");
  assert.equal(dropdown.selectedIndex, 1);
  assert.equal(fields.mode, dropdown);
  const fallback = select(parent, "fallback", "Fallback", [["a", "Alpha"], ["b", "Beta"]], "missing");
  assert.equal(fallback.selectedIndex, 0);
  assert.equal(fallback.value, "a");

  const custom = new Element("textarea");
  assert.equal(line(parent, "custom", "Custom", custom), custom);
  assert.equal(fields.custom, custom);
  assert.equal(custom.getAttribute("aria-label"), "Custom");
  assert.equal(parent.lastElementChild.children[1].children[0], custom);
  assert.equal(parent.children.length, 6);
});

test("legacy text scale keeps the native text scale and applies the unscaled character transform", () => {
  const scaleLog = [];
  const threeObj = { scale: { set(...values) { scaleLog.push(values); } } };
  const splitState = { textScale: [9, 9, 9] };
  const returned = legacy.keepNativeScale({ threeObj }, splitState, [2, 0, -3]);
  assert.deepEqual(scaleLog, [[2, 0, -3]]);
  assert.deepEqual(splitState.textScale, [1, 1, 1]);
  assert.equal(returned, splitState.textScale);
  const noMesh = { textScale: [9, 9, 9] };
  assert.deepEqual(legacy.keepNativeScale({}, noMesh, [0, 0, 0]), [1, 1, 1]);
  assert.deepEqual(noMesh.textScale, [1, 1, 1]);

  function nodeFixture() {
    const axis = {
      values: [0, 0, 0],
      length: 0,
      normalized: false,
      set(...values) { this.values = values; return this; },
      lengthSq() { return this.values.reduce((sum, value) => sum + value * value, 0); },
      normalize() {
        const length = Math.sqrt(this.lengthSq()) || 1;
        this.values = this.values.map(value => value / length);
        this.normalized = true;
        return this;
      },
    };
    const node = {
      matrixAutoUpdate: false,
      position: { set(...values) { this.values = values; } },
      scale: { set(...values) { this.values = values; } },
      rotation: { set(...values) { this.values = values; } },
      zoidiumTextPlusAxis: axis,
      rotated: [],
      rotateOnAxis(rotationAxis, angle) {
        this.rotated.push({ axis: rotationAxis.values.slice(), angle });
      },
    };
    return { node, axis };
  }

  const controls = {
    position: [5, -2, 3],
    scale: [2, 3, 4],
    rotation: [0.1, 0.2, 0.3],
    eulerOrder: "ZYX",
    pivot: "character",
    shakeAxis: [1, 2, 2],
    shake: 0.5,
  };
  const { node } = nodeFixture();
  const helpers = {
    THREE: { marker: true },
    PZ_EULER_ORDERS: new Set(["XYZ", "ZYX"]),
    getCharacterTransformReference: () => ({ pivotObject: null, referenceObject: null }),
    applyReferenceSpaceCharacterTransform() { throw new Error("reference path must not run"); },
  };
  legacy.applyCharacterTransform(node, controls, { zoidiumTextPlusMode: "character-transform" }, null, helpers);
  assert.equal(node.matrixAutoUpdate, true);
  assert.deepEqual(node.position.values, [5, -2, 3], "legacy character offsets stay unscaled");
  assert.deepEqual(node.scale.values, [2, 3, 4]);
  assert.deepEqual(node.rotation.values, [0.1, 0.2, 0.3, "ZYX"]);
  assert.equal(node.rotated.length, 1);
  assert.equal(node.rotated[0].angle, 0.5);
  assert.ok(Math.abs(node.rotated[0].axis[0] - 1 / 3) < 1e-12);
  assert.deepEqual(controls.position, [5, -2, 3]);

  const invalidOrder = nodeFixture().node;
  legacy.applyCharacterTransform(invalidOrder, { ...controls, eulerOrder: "BAD", shakeAxis: [0, 0, 0] }, {}, null, helpers);
  assert.equal(invalidOrder.rotation.values[3], "XYZ");
  assert.equal(invalidOrder.rotated.length, 0);
  legacy.applyCharacterTransform(invalidOrder, { ...controls, shake: 0 }, {}, null, helpers);
  assert.equal(invalidOrder.rotated.length, 0);
});

test("legacy text scale delegates reference-space pivots and random scatter before local transforms", () => {
  const calls = [];
  let accepts = true;
  const helpers = {
    THREE: { marker: "three" },
    PZ_EULER_ORDERS: new Set(["XYZ"]),
    getCharacterTransformReference(textPlus, controls) {
      return {
        pivotObject: controls.pivot === "text" ? { pivot: true } : null,
        referenceObject: { reference: true },
      };
    },
    applyReferenceSpaceCharacterTransform(...args) {
      calls.push(args);
      return accepts;
    },
  };
  const controls = { position: [1, 2, 3], scale: [1, 1, 1], rotation: [0, 0, 0], eulerOrder: "XYZ", pivot: "text", shakeAxis: [0, 0, 1], shake: 0 };
  const node = { matrixAutoUpdate: false };
  legacy.applyCharacterTransform(node, controls, {}, { textPivot: true }, helpers);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], helpers.THREE);
  assert.equal(calls[0][1], node);
  assert.equal(calls[0][2], controls, "legacy reference-space path receives the raw controls");
  assert.deepEqual(calls[0][3], { reference: true });
  assert.deepEqual(calls[0][4], { pivot: true });
  assert.equal(node.matrixAutoUpdate, false, "a handled reference-space transform returns early");

  accepts = false;
  const local = {
    matrixAutoUpdate: false,
    position: { set() {} }, scale: { set() {} }, rotation: { set() {} },
    zoidiumTextPlusAxis: { set() {}, lengthSq: () => 0 },
  };
  legacy.applyCharacterTransform(local, { ...controls, position: [4, 5, 6] }, {}, { textPivot: true }, helpers);
  assert.equal(calls.length, 2);
  assert.equal(local.matrixAutoUpdate, true, "a declined reference transform falls back to node properties");
  assert.deepEqual(local.position.values, undefined);

  const scatter = { matrixAutoUpdate: false, position: { set() {} }, scale: { set() {} }, rotation: { set() {} }, zoidiumTextPlusAxis: { set() {}, lengthSq: () => 0 } };
  accepts = true;
  legacy.applyCharacterTransform(scatter, { ...controls, pivot: "character" }, { zoidiumTextPlusMode: "random-scatter" }, null, helpers);
  assert.equal(calls.length, 3, "random scatter uses the reference-space path even with character pivot");
  assert.equal(calls[2][4], null);
});

function propertyPZ() {
  class PropertyList {
    constructor(definitions, owner) {
      this.definitions = definitions;
      this.owner = owner;
    }
  }
  return {
    property: {
      type: { NUMBER: 0, VECTOR3: 2, OPTION: 6, LIST: 9, TEXT: 10 },
    },
    propertyList: PropertyList,
    object3d: { eulerOrders: ["XYZ", "ZYX"] },
  };
}

test("Text+ property factories keep fresh arrays, component metadata and selected-only fields", () => {
  const PZ = propertyPZ();
  const first = textProperties.createTransformPropertyDefinitions(PZ, false);
  const second = textProperties.createTransformPropertyDefinitions(PZ, false);
  assert.equal(first.characterNumbers, undefined);
  assert.equal(textProperties.createTransformPropertyDefinitions(PZ, true).characterNumbers.value, "1");
  assert.equal(textProperties.createShakePropertyDefinitions(PZ, false).characterNumbers, undefined);
  assert.equal(textProperties.createShakePropertyDefinitions(PZ, true).characterNumbers.type, PZ.property.type.TEXT);

  assert.deepEqual(first.charPosition.value, [0, 0, 0]);
  assert.notEqual(first.charPosition.value, second.charPosition.value);
  assert.notEqual(first.charPosition.objects, second.charPosition.objects);
  first.charPosition.value[0] = 99;
  first.charPosition.objects[0].value = 99;
  assert.equal(second.charPosition.value[0], 0);
  assert.equal(second.charPosition.objects[0].value, 0);
  assert.deepEqual(first.charPosition.objects.map(component => component.name), ["Position.X", "Position.Y", "Position.Z"]);
  assert.ok(first.charPosition.objects.every(component => component.type === PZ.property.type.NUMBER && component.dynamic && component.interpolated && component.step === 1 && component.decimals === 2));
  assert.equal(first.charPosition.objects[0].min, undefined);
  assert.equal(first.charScale.linkRatio, true);
  assert.equal(first.charScale.value[0], 1);
  assert.ok(first.charScale.objects.every(component => component.min === 0.001 && component.step === 0.01 && component.decimals === 3));
  assert.equal(first.charRotation.scaleFactor, DEGREES_TO_RADIANS);
  assert.ok(first.charRotation.objects.every(component => component.scaleFactor === DEGREES_TO_RADIANS && component.step === 1 && component.decimals === 1));
  assert.equal(first.charEulerOrder.items, PZ.object3d.eulerOrders);
  assert.equal(first.pivot.items, PIVOT_LABELS.join(";"));
  assert.equal(first.delayOrder.items, DELAY_ORDER_LABELS.join(";"));
  assert.equal(first.delayPerCharacter.name, "Delay");
  assert.equal(first.delayPerCharacter.value, 0);
  assert.equal(first.delayPerCharacter.min, 0);
  assert.equal(first.delayPerCharacter.step, 1);
  assert.equal(first.delayPerCharacter.decimals, 2);
  assert.ok(first.delayPerCharacter.dynamic && first.delayPerCharacter.interpolated);
  assert.deepEqual([first.randomSeed.value, first.randomSeed.step, first.randomSeed.decimals], [1, 0.01, 2]);
  assert.ok(first.randomSeed.dynamic && first.randomSeed.interpolated);

  const gradient = textProperties.createGradientTransformPropertyDefinitions(PZ);
  assert.equal(gradient.pivot, undefined);
  assert.deepEqual(gradient.firstPosition.value, [0, 0, 0]);
  assert.deepEqual(gradient.firstScale.value, [1, 1, 1]);
  assert.deepEqual(gradient.lastScale.value, [1, 1, 1]);
  assert.equal(gradient.firstScale.linkRatio, true);
  assert.equal(gradient.lastScale.linkRatio, true);
  assert.equal(gradient.firstRotation.scaleFactor, DEGREES_TO_RADIANS);
  assert.equal(gradient.lastRotation.scaleFactor, DEGREES_TO_RADIANS);
  assert.equal(gradient.gradientEulerOrder.items, PZ.object3d.eulerOrders);
  assert.notEqual(gradient.firstPosition.value, textProperties.createGradientTransformPropertyDefinitions(PZ).firstPosition.value);

  const shake = textProperties.createShakePropertyDefinitions(PZ, false);
  assert.equal(shake.pivot.items, PIVOT_LABELS.join(";"));
  assert.deepEqual([shake.shakeAmplitude.value, shake.shakeAmplitude.min, shake.shakeAmplitude.max, shake.shakeAmplitude.scaleFactor, shake.shakeAmplitude.decimals], [0, 0, 360, DEGREES_TO_RADIANS, 1]);
  assert.deepEqual([shake.shakePeriod.value, shake.shakePeriod.min, shake.shakePeriod.step, shake.shakePeriod.decimals], [24, 0, 1, 2]);
  assert.deepEqual([shake.shakePhase.value, shake.shakePhase.step, shake.shakePhase.decimals], [0, 1, 2]);
  assert.deepEqual(shake.shakeAxis.value, [0, 0, 1]);
  assert.deepEqual(shake.shakeAxis.objects.map(component => component.name), ["Axis.X", "Axis.Y", "Axis.Z"]);
  assert.ok(shake.shakeAxis.objects.every(component => component.step === 0.1 && component.decimals === 3));
  assert.equal(shake.shakeDelayPerCharacter.name, "Phase offset");
  assert.deepEqual([shake.shakeDelayPerCharacter.value, shake.shakeDelayPerCharacter.min], [0, 0]);
  assert.equal(shake.shakeDelayOrder.items, DELAY_ORDER_LABELS.join(";"));
  assert.deepEqual([shake.shakeRandomSeed.value, shake.shakeRandomSeed.step, shake.shakeRandomSeed.decimals], [1, 0.01, 2]);

  const scatter = textProperties.createRandomScatterPropertyDefinitions(PZ);
  assert.deepEqual([scatter.amount.value, scatter.amount.min, scatter.amount.step, scatter.amount.decimals], [0, 0, 0.05, 2]);
  assert.ok(scatter.amount.dynamic && scatter.amount.interpolated);
  assert.deepEqual(scatter.positionMin.value, [-10, -10, -10]);
  assert.deepEqual(scatter.positionMax.value, [10, 10, 10]);
  assert.equal(scatter.rotationMin.scaleFactor, DEGREES_TO_RADIANS);
  assert.equal(scatter.rotationMax.scaleFactor, DEGREES_TO_RADIANS);
  assert.equal(scatter.scaleMin.linkRatio, true);
  assert.equal(scatter.scaleMax.linkRatio, true);
  assert.ok(scatter.scaleMin.objects.every(component => component.min === 0.001));
  assert.deepEqual([scatter.seed.value, scatter.seed.step, scatter.seed.decimals], [1, 0.01, 2]);
  assert.notEqual(scatter.positionMin.value, textProperties.createRandomScatterPropertyDefinitions(PZ).positionMin.value);
});

test("Text+ property categories insert in order and property lookup falls back safely", () => {
  const PZ = propertyPZ();
  const ownerProperties = { name: "properties" };
  const other = { name: "objects" };
  const owner = { properties: ownerProperties, children: [other, ownerProperties] };
  const properties = textProperties.createPropertyCategory(PZ, owner, "Character", { amount: { value: 1 } });
  assert.equal(properties.owner, owner);
  assert.equal(properties.definitions.amount.value, 1);
  assert.equal(owner.children[2], properties);
  assert.equal(owner.children.length, 3);
  assert.equal(properties._zoidiumCategoryName, "Character");
  assert.equal(Object.keys(properties).includes("_zoidiumCategoryName"), false);
  assert.doesNotThrow(() => Object.defineProperty(properties, "_zoidiumCategoryName", { value: "Renamed", configurable: true }));
  assert.equal(properties._zoidiumCategoryName, "Renamed");

  const appendedOwner = { properties: ownerProperties, children: [ownerProperties, other] };
  const appended = textProperties.createPropertyCategory(PZ, appendedOwner, "Bevel", {}, { append: true });
  assert.equal(appendedOwner.children[2], appended);

  const character = { value: "character" };
  const base = { value: "base" };
  assert.equal(textProperties.getTextPlusProperties({ characterProperties: character, properties: base }), character);
  assert.equal(textProperties.getTextPlusProperties({ properties: base }), base);
  const emptyA = textProperties.getTextPlusProperties({});
  const emptyB = textProperties.getTextPlusProperties({});
  assert.deepEqual(Object.keys(emptyA), []);
  assert.notEqual(emptyA, emptyB);
});
