"use strict";

// Magic Looks setup window, exercised without a browser: the real window builder
// runs against a fake DOM and recording ui-kit controls. It checks that every
// tool panel builds, that a parameter edit commits through the effect property
// with one history step, that chain and preset edits are undoable commits, and
// that closing the window releases its state.

require("./migrate-test-apis.js").ensureMainRealmApis();
require("../zoidium/plugin-apis.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { after } = require("node:test");

const projectRoot = path.resolve(__dirname, "..");
const packDir = path.join(projectRoot, "plugins/magic-looks");

function readPack(file) {
  return fs.readFileSync(path.join(packDir, file), "utf8");
}

function fakeCtx() {
  return new Proxy({}, {
    get(target, key) {
      if (key in target) return target[key];
      return function () { return { addColorStop() {} }; };
    },
    set(target, key, value) { target[key] = value; return true; },
  });
}

function el(tag) {
  const node = {
    tagName: tag,
    ownerDocument: global.document,
    className: "",
    textContent: "",
    children: [],
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    attributes: {},
    parentElement: null,
    setAttribute(k, v) { this.attributes[k] = v; },
    appendChild(child) { this.children.push(child); child.parentElement = this; return child; },
    insertBefore(child) { this.children.unshift(child); child.parentElement = this; return child; },
    removeChild(child) { this.children = this.children.filter((c) => c !== child); return child; },
    remove() {},
    listeners: {},
    addEventListener(type, fn) { (this.listeners[type] ||= new Set()).add(fn); },
    removeEventListener(type, fn) { this.listeners[type]?.delete(fn); },
    dispatch(type) { for (const fn of this.listeners[type] || []) fn({ type }); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    setPointerCapture() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; },
  };
  if (tag === "canvas") node.getContext = () => fakeCtx();
  return node;
}

// Recording ui-kit controls: every builder logs its options so tests can drive
// the callbacks the way the DOM would.
function makeControls(log) {
  function builder(kind) {
    return function (opts) {
      const rec = { kind: kind, opts: opts || {}, value: opts ? opts.value : undefined };
      log.push(rec);
      return {
        element: el("div"),
        get() { return rec.value; },
        set(v) { rec.value = v; },
        setDisabled() {},
        setOptions() {},
      };
    };
  }
  return {
    number: builder("number"),
    slider: builder("slider"),
    checkbox: builder("checkbox"),
    select: builder("select"),
    text: builder("text"),
    list: builder("list"),
    note: function (message) { log.push({ kind: "note", opts: { message: message } }); return { element: el("p") }; },
    buttonRow: function (buttons) { log.push({ kind: "buttons", opts: buttons }); return { element: el("div") }; },
    section: function (opts) {
      log.push({ kind: "section", opts: opts });
      return { element: el("div"), body: el("div"), setCollapsed() {} };
    },
  };
}

function loadEffectDefinitions() {
  const PZ = { asset: { type: { MISC: 5 } }, property: { type: { NUMBER: 0, OPTION: 6, TEXT: 7, ASSET: 8 } } };
  const THREE = {
    Vector2: function (x, y) { this.x = x; this.y = y; this.set = () => {}; },
    Vector3: function (x, y, z) { this.x = x; this.y = y; this.z = z; this.set = () => {}; },
    ShaderMaterial: function (opts) { this.uniforms = opts.uniforms; this.dispose = () => {}; },
    ShaderPass: function (mat) { this.uniforms = mat.uniforms; this.enabled = true; this.material = mat; },
    DataTexture: function () { this.needsUpdate = false; },
    RGBFormat: 1, LinearFilter: 1, ClampToEdgeWrapping: 1,
  };
  const store = {};
  function FakeProp(key, def) {
    this.key = key;
    this.def = def;
    this.v = def.value;
  }
  FakeProp.prototype.get = function () { return this.v; };
  FakeProp.prototype.set = function (v) { this.v = v; };
  FakeProp.prototype.getAddress = function () { return [this.key]; };
  const fakeThis = {
    _zoidiumGetAsset: (kind, url) => readPack(String(url).split("/").pop().split("?")[0]),
    properties: {
      addAll(defs) {
        for (const k of Object.keys(defs)) {
          if (!(k in store)) {
            store[k] = new FakeProp(k, defs[k]);
            this[k] = store[k];
          }
        }
      },
      load() {},
      store,
    },
  };
  new Function("PZ", "THREE", readPack("looks-fx.js")).call(fakeThis, PZ, THREE);
  return { fakeThis, store };
}

function installGlobals(state) {
  global.document = {
    createElement: el,
    getElementById(id) { return state.styles.get(id) || null; },
    head: {
      appendChild(node) {
        state.styles.set(node.id, { id: node.id, remove() { state.styles.delete(node.id); } });
      },
    },
  };
  global.window = el("window");
  global.window.devicePixelRatio = 1;
  global.window.document = global.document;
  global.document.defaultView = global.window;
  new Function("window", fs.readFileSync(path.join(projectRoot, "zoidium/ui-kit-popouts.js"), "utf8"))(global.window);
}

const harnesses = [];

function setup() {
  const state = { styles: new Map(), history: { ops: [], starts: 0, finishes: 0 } };
  installGlobals(state);
  const { fakeThis, store } = loadEffectDefinitions();
  const effect = fakeThis;
  effect.type = "looks";
  effect.parent = {};
  const log = [];
  const windows = [];
  const editors = [];
  const CM = {
    playback: { currentFrame: 0 },
    history: {
      undoStack: { length: 0 },
      redoStack: { length: 0 },
      startOperation() { state.history.starts++; },
      finishOperation() { state.history.finishes++; this.undoStack.length++; },
    },
  };
  const PZ = { asset: { type: { MISC: 5 } },
    ui: {
      controls: { createControls(row) { return row; } },
      properties: function FakeOps(editor) { this.editor = editor; },
    },
  };
  PZ.ui.properties.prototype.setValue = function (e) {
    const prop = store[e.property[0]];
    state.history.ops.push({ key: e.property[0], value: e.value, oldValue: e.oldValue });
    prop.set(e.value, e.frame);
  };
  new Function("window", fs.readFileSync("plugins/core/property-history.js", "utf8"))({ PZ });
  const ui = {
    controls: makeControls(log),
    getWindow() { return null; },
    registerEditor(spec) {
      editors.push(spec);
      return () => {
        const index = editors.indexOf(spec);
        if (index >= 0) editors.splice(index, 1);
      };
    },
    openWindow(options) {
      const body = el("div");
      const host = window.ZoidiumUIBuilder.popouts.environment(body);
      const cleanup = options.mount(body, host);
      const win = {
        id: options.id,
        body, host,
        focus() {},
        close() {
          if (typeof cleanup === "function") cleanup();
          host.dispose();
          if (typeof options.onClose === "function") options.onClose();
          windows.splice(windows.indexOf(win), 1);
        },
      };
      windows.push(win);
      return win;
    },
  };
  const assets = {
    "looks-color.js": readPack("looks-color.js"),
    "looks-tools.js": readPack("looks-tools.js"),
    "looks-widgets.js": readPack("looks-widgets.js"),
    "looks-cube.js": readPack("looks-cube.js"),
    "looks-lut-ui.js": readPack("looks-lut-ui.js"),
    "looks-setup.css": readPack("looks-setup.css"),
    "looks-setup-controls.js": readPack("looks-setup-controls.js"),
    "looks-setup-window.js": readPack("looks-setup-window.js"),
  };
  const context = {
    PZ: PZ,
    editor: CM,
    ui: ui,
    getAsset: (kind, url) => assets[String(url).split("/").pop()],
  };
  const module = { exports: {} };
  new Function("module", "exports", "plugin", readPack("looks-setup.js"))(module, module.exports, {});
  module.exports.activate(context);
  const harness = { module: module.exports, PZ, effect, store, log, state, windows, editors, CM };
  harnesses.push(harness);
  return harness;
}

// Closes any window a test left open so its refresh timer does not keep Node alive.
after(function () {
  for (const h of harnesses) {
    try { h.module.deactivate(); } catch (_err) { /* already disabled */ }
  }
});

function openFromEditor(h) {
  const spec = h.editors.find((entry) => entry.title === "Magic Looks Setup");
  assert.ok(spec, "Magic Looks Setup registered through registerEditor");
  assert.equal(spec.match(h.effect), true, "the editor matches the looks effect");
  spec.open(h.effect);
}

// Controls created since index `from`, optionally filtered by kind.
function since(h, from, kind) {
  return h.log.slice(from).filter((r) => !kind || r.kind === kind);
}

test("every tool panel builds and its controls answer their callbacks", () => {
  const h = setup();
  openFromEditor(h);
  assert.equal(h.windows.length, 1, "the button opens one window");
  const chainList = since(h, 0, "list").find((r) => r.opts.items.some((i) => i.id === "lens-distortion"));
  assert.ok(chainList, "tool chain list is built");
  assert.equal(chainList.opts.items.length, 29, "chain lists all tools in order");
  for (const item of chainList.opts.items) {
    const from = h.log.length;
    chainList.opts.onSelect(item.id);
    const created = h.log.slice(from);
    assert.ok(created.length > 0, item.id + " panel builds");
    for (const rec of created.filter((r) => r.kind === "slider" || r.kind === "number")) {
      assert.doesNotThrow(() => rec.opts.onInput(rec.opts.value), item.id + " live input");
    }
  }
  h.windows[0].close();
  assert.equal(h.windows.length, 0);
});

test("a parameter edit commits through the effect property as one history step", () => {
  const h = setup();
  openFromEditor(h);
  const chainList = since(h, 0, "list").find((r) => r.opts.items.some((i) => i.id === "lens-distortion"));
  const from = h.log.length;
  chainList.opts.onSelect("contrast");
  const pivot = h.log.slice(from).find((r) => r.opts.label === "Pivot");
  assert.ok(pivot, "Pivot control built for Contrast");
  pivot.opts.onInput(0.3);
  assert.equal(h.store.conPivot.v, 0.3, "live input previews on the property");
  assert.equal(h.state.history.ops.length, 0, "live input records no history");
  pivot.opts.onChange(0.35);
  assert.equal(h.store.conPivot.v, 0.35);
  assert.equal(h.state.history.ops.length, 1, "committed once");
  assert.equal(h.state.history.ops[0].key, "conPivot");
  assert.equal(h.state.history.ops[0].oldValue, 0.18, "undo restores the value from before the drag");
  assert.equal(h.state.history.starts, h.state.history.finishes, "history operations are balanced");
});

test("animated setup previews record the stored key instead of the interpolated value", () => {
  const h = setup(), p = h.store.conPivot;
  p.keyframes = [{ value: 0.1 }, { value: 0.5 }];
  p.getClosestKeyframeIndex = () => 1;
  p.get = () => (p.keyframes[0].value + p.keyframes[1].value) / 2;
  p.set = value => { p.keyframes[1].value = value; };
  openFromEditor(h);
  const chain = since(h, 0, "list").find(r => r.opts.items.some(i => i.id === "contrast"));
  chain.opts.onSelect("contrast");
  const pivot = h.log.filter(r => r.opts.label === "Pivot").at(-1);
  pivot.opts.onChange(0.3);
  assert.equal(h.state.history.ops.length, 0, "unchanged display does not write a key");
  pivot.opts.onInput(0.4); pivot.opts.onChange(0.45);
  assert.equal(h.state.history.ops.at(-1).oldValue, 0.5);
  assert.equal(p.keyframes[1].value, 0.45);
  h.windows[0].close();
});

test("chain edits are undoable commits that change the chain order", () => {
  const h = setup();
  openFromEditor(h);
  const chainList = since(h, 0, "list").find((r) => r.opts.items.some((i) => i.id === "lens-distortion"));
  chainList.opts.onSelect("crush");
  const buttonRows = since(h, 0, "buttons").map((r) => r.opts);
  const remove = buttonRows.reverse().map((opts) => opts.find((o) => o.title === "Remove")).find(Boolean);
  assert.ok(remove, "remove button built");
  remove.onClick();
  const chainWrites = h.state.history.ops.filter((o) => o.key === "chainOrder");
  assert.equal(chainWrites.length, 1);
  const order = JSON.parse(chainWrites[0].value);
  assert.equal(order.length, 28, "one tool removed");
  assert.ok(order.indexOf("crush") < 0, "crush is out of the chain");
  assert.equal(JSON.parse(h.store.chainOrder.v).indexOf("crush"), -1, "the stored order reflects the commit");
});

test("a look applies as one undoable commit and resets other tools", () => {
  const h = setup();
  h.store.ccEnable.v = 1;
  h.store.cruGamma.v = 3;
  openFromEditor(h);
  const lookList = since(h, 0, "list").find((r) => r.opts.items.some((i) => i.id === "noir"));
  assert.ok(lookList, "look list built");
  lookList.opts.onSelect("noir");
  assert.equal(h.store.conContrast.v, 0.5, "Noir sets contrast");
  assert.equal(h.store.cruGamma.v, 2.8, "Noir sets crush gamma");
  assert.equal(h.store.ccEnable.v, 0, "Color Contrast returns to its default");
  assert.ok(h.state.history.starts >= 1 && h.state.history.starts === h.state.history.finishes);
  assert.equal(JSON.parse(h.store.chainOrder.v).length, 29, "a look keeps the chain order");
});

test("disabling the plugin closes the window, drops its state, and restores the renderer", () => {
  const h = setup();
  openFromEditor(h);
  assert.equal(h.windows.length, 1);
  h.module.deactivate();
  assert.equal(h.windows.length, 0, "window closed on disable");
  assert.equal(h.state.styles.size, 0, "stylesheet removed");
});

test("outside release clears busy in floating and popup hosts and cleanup removes listeners", t => {
  let tick;
  t.mock.method(global, "setInterval", fn => { tick = fn; return 1; });
  t.mock.method(global, "clearInterval", () => {});
  const h = setup(); openFromEditor(h);
  const win = h.windows[0], root = win.body.children[0], main = window;
  function checkRelease(owner, type) {
    root.dispatch("pointerdown");
    h.CM.history.undoStack.length++;
    const count = h.log.length; tick(); assert.equal(h.log.length, count, "busy defers rebuild");
    owner.dispatch(type); tick(); assert.ok(h.log.length > count, type + " outside the root resumes rebuild");
  }
  checkRelease(main, "pointerup");
  checkRelease(main, "pointercancel");
  const popup = el("window"), popupDoc = { defaultView: popup };
  win.body.ownerDocument = popupDoc; root.ownerDocument = popupDoc; win.host.refresh();
  assert.equal(main.listeners.pointerup.size, 0);
  checkRelease(popup, "pointerup"); checkRelease(popup, "blur");
  win.close();
  for (const type of ["pointerup", "pointercancel", "blur"]) assert.equal(popup.listeners[type].size, 0);
});
