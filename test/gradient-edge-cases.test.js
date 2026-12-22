"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), vm = require("node:vm"), fs = require("node:fs");
const { FakeElement } = require("./fake-dom.js");
const M = require("../zoidium/gradient-model.js");

function makeEditor({ stored, value, options = {} } = {}) {
  const doc = new FakeElement("document"), win = new FakeElement("window");
  class Element extends FakeElement {
    constructor(tag) { super(tag); this.ownerDocument = doc; }
    append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
    getContext() { return { createImageData: () => ({ data: new Uint8ClampedArray(1024) }), putImageData() {} }; }
  }
  doc.defaultView = win; win.AbortController = AbortController;
  for (const target of [doc, win]) {
    const add = target.addEventListener.bind(target);
    target.addEventListener = (type, fn, opts) => {
      add(type, fn);
      opts?.signal?.addEventListener("abort", () => target.removeEventListener(type, fn), { once: true });
    };
  }
  doc.createElement = tag => new Element(tag);
  doc.createTextNode = text => { const node = new Element("span"); node.textContent = text; return node; };
  win.document = doc; win.ZoidiumGradientModel = M;
  win.ZoidiumGradientColorPanel = { create: ({ node }) => ({ element: node("div"), update() {}, setDisabled() {} }) };
  if (stored === "blocked") Object.defineProperty(win, "localStorage", { get() { throw new Error("storage blocked"); } });
  else win.localStorage = {
    getItem: () => stored ?? null,
    setItem() { throw new Error("quota exceeded"); },
  };
  vm.runInNewContext(fs.readFileSync("zoidium/gradient-editor.js", "utf8"), { window: win });
  return { editor: win.ZoidiumGradientEditor.create({ document: doc, value, ...options }), doc, win };
}

test("gradient model clamps malformed stop positions and colors", () => {
  const malformed = [
    { position: NaN, color: "rgba(300, -10, 20, 2)" },
    { position: Infinity, color: [2, -1, NaN, Infinity] },
    { position: -4, color: "not a color" },
  ];
  const normalized = M.normalize({
    stops: malformed,
    opacityStops: [{ position: 5, alpha: 9 }, { position: -3, alpha: "bad" }],
    cyclic: true,
  });
  assert.equal(normalized.cyclic, true);
  for (const stop of normalized.stops) {
    assert.ok(Number.isFinite(stop.position) && stop.position >= 0 && stop.position <= 1);
    if (Array.isArray(stop.color)) assert.ok(stop.color.every(v => Number.isFinite(v) && v >= 0 && v <= 1));
    else assert.match(stop.color, /^rgba\(/);
  }
  for (const stop of normalized.opacityStops) {
    assert.ok(Number.isFinite(stop.position) && stop.position >= 0 && stop.position <= 1);
    assert.ok(Number.isFinite(stop.alpha) && stop.alpha >= 0 && stop.alpha <= 1);
  }
  for (const t of [0, .5, 1, NaN, Infinity]) {
    const sampled = M.sample(malformed, t);
    assert.ok(sampled.every(v => Number.isFinite(v) && v >= 0 && v <= 1));
  }
  const text = M.nativeSample(malformed, .5);
  const channels = text.slice(text.indexOf("(") + 1, -1).split(",").map(Number);
  assert.equal(channels.length, 4);
  assert.ok(channels.every(Number.isFinite));
  assert.ok(channels.slice(0, 3).every(v => v >= 0 && v <= 255));
  assert.ok(channels[3] >= 0 && channels[3] <= 1);
  assert.deepEqual(M.nativeSample([], .5), [1, 1, 1, 1]);
  const reversed = M.reverse(malformed);
  assert.ok(reversed.every(stop => Number.isFinite(stop.position) && stop.position >= 0 && stop.position <= 1));
});

test("gradient editor normalizes loaded values and malformed positions", () => {
  const { editor } = makeEditor({
    value: { stops: [{ position: NaN, color: "rgba(300, -10, 20, 2)" }, { position: 5, color: [2, -1, 0, 5] }], opacityStops: [{ position: 9, alpha: 4 }] },
  });
  const value = editor.get();
  assert.ok(value.stops.every(stop => Number.isFinite(stop.position) && stop.position >= 0 && stop.position <= 1));
  assert.equal(value.stops[0].color, "rgba(255, 0, 20, 1)");
  assert.ok(value.stops[1].color.every(v => Number.isFinite(v) && v >= 0 && v <= 1));
  assert.ok(value.opacityStops.every(stop => Number.isFinite(stop.position) && stop.position >= 0 && stop.position <= 1));
  assert.ok(value.opacityStops.every(stop => Number.isFinite(stop.alpha) && stop.alpha >= 0 && stop.alpha <= 1));
  const markers = editor.element.querySelectorAll(".zge-stop");
  assert.ok(markers.length >= 2);
  for (const marker of markers) assert.doesNotMatch(String(marker.style.left), /NaN|Infinity/);
  assert.doesNotThrow(() => editor.set({ stops: null }));
  assert.deepEqual(editor.get().stops, []);
  assert.doesNotThrow(() => editor.set({ stops: [{ position: 2, color: "rgba(1,2,3,1)" }] }));
  assert.equal(editor.get().stops[0].position, 1);
});

test("clearing a gradient percentage preserves its value without making a history edit", () => {
  const stop = { position: .2, color: [1, 0, 0, .6], midpoint: .7 };
  let edits = 0;
  const { editor } = makeEditor({ value: { stops: [stop] }, options: { onStart() { edits++; } } });
  const initial = editor.get();
  for (const [label, expected] of [["Stop position", 20], ["Stop opacity", 60], ["Midpoint", 70]]) {
    const input = editor.element.querySelectorAll(".pz-inputbox").find(el => el.title === label);
    input.value = "";
    input.valueAsNumber = NaN;
    input.onchange();
    assert.equal(input.value, expected);
  }
  assert.deepEqual(editor.get(), initial);
  assert.equal(edits, 0);

  const opacity = editor.element.querySelectorAll(".pz-inputbox").find(el => el.title === "Stop opacity");
  opacity.value = "0";
  opacity.valueAsNumber = 0;
  opacity.onchange();
  assert.equal(editor.get().stops[0].color[3], 0);
  assert.equal(edits, 1);
});

test("stored gradient presets skip malformed entries and clamp valid ones", () => {
  const stored = JSON.stringify([
    null,
    { name: "Broken", stops: [null] },
    { name: "Wrong", stops: [{ position: "0.5", color: [0, 0, 0, 1] }] },
    { name: "Clamped", stops: [{ position: 5, color: [2, -1, .5, 3], midpoint: 4 }, { position: -2, color: [-1, 2, 0, 1] }] },
    { name: "Valid", stops: [{ position: 0, color: [0, 0, 0, 1] }, { position: 1, color: [1, 1, 1, 1] }] },
  ]);
  const { editor } = makeEditor({ stored });
  const labels = editor.element.querySelectorAll(".zge-preset").map(button => button.getAttribute("aria-label"));
  assert.ok(labels.includes("Clamped"));
  assert.ok(labels.includes("Valid"));
  assert.ok(!labels.includes("Broken"));
  assert.ok(!labels.includes("Wrong"));
  const clamped = editor.element.querySelectorAll(".zge-preset").find(button => button.getAttribute("aria-label") === "Clamped");
  clamped.onclick({ stopPropagation() {} });
  const value = editor.get();
  assert.ok(value.stops.every(stop => Number.isFinite(stop.position) && stop.position >= 0 && stop.position <= 1));
  assert.ok(value.stops.every(stop => stop.color.every(v => Number.isFinite(v) && v >= 0 && v <= 1)));
  assert.equal(value.stops[0].position, 1);
  assert.equal(value.stops[1].position, 0);
  assert.ok(value.stops.every(stop => stop.midpoint === undefined || (Number.isFinite(stop.midpoint) && stop.midpoint >= 0 && stop.midpoint <= 1)));
});

test("gradient editor survives blocked storage and keeps session presets", () => {
  const { editor } = makeEditor({ stored: "blocked" });
  const labels = editor.element.querySelectorAll(".zge-preset").map(button => button.getAttribute("aria-label"));
  assert.ok(labels.includes("Black to white"));
  const save = editor.element.querySelectorAll(".zge-button").find(button => button.getAttribute("aria-label") === "Save preset");
  assert.doesNotThrow(() => save.onclick({ stopPropagation() {} }));
  assert.ok(editor.element.querySelectorAll(".zge-preset").map(button => button.getAttribute("aria-label")).includes("User preset 1"));
});

test("a failed gradient restore still finishes the edit session", () => {
  let finished = null, thrown = null;
  const { editor, doc } = makeEditor({
    options: {
      onInput() { throw new Error("restore failed"); },
      onFinish(cancel) { finished = cancel; },
    },
  });
  const marker = editor.element.querySelector(".zge-stop");
  marker.dispatch("pointerdown", { button: 0, preventDefault() {}, stopPropagation() {} });
  assert.equal(editor.editing, true);
  try {
    doc.dispatch("keydown", { key: "Escape", isComposing: false, keyCode: 27, target: { closest: () => null }, preventDefault() {}, stopPropagation() {} });
  } catch (error) {
    thrown = error;
  }
  assert.equal(editor.editing, false);
  assert.equal(finished, true);
  assert.equal(thrown?.message, "restore failed");
  assert.ok(Object.values(doc.listeners).every(list => list.length === 0));
});
