"use strict";
// P1.7b: the Properties panel mounts the P1.3 mask row and wires every
// control to the real mask model and history.
const test = require("node:test");
const assert = require("node:assert/strict");
const { FakeElement, makeDocument } = require("./fake-dom.js");
const { validateMasks, createMask } = require("../plugins/shape-plus/mask-model.js");
const panels = require("../plugins/shape-plus/mask-panels.js");

const PATH_VALUE_1 = [0, 0, 0, 0, 0, 0];
const PATH_VALUE_2 = [10, 10, 0, 0, 0, 0, 60, 10, 0, 0, 0, 0];

function maskAm(id, name, overrides = {}) {
  const base = createMask(id, name, [20, 30]);
  base.vertexIds = ["a-" + id, "b-" + id];
  base.properties.path = {
    animated: false,
    keyframes: [{ frame: 0, value: PATH_VALUE_2.slice(), tween: 1 }],
  };
  base.properties.closed = 1;
  return { ...base, ...overrides };
}

function legacyMask(id, name) {
  const item = maskAm(id, name);
  delete item.outlineColor;
  delete item.locked;
  delete item.expansion;
  return item;
}

function makeSession(masks, opts = {}) {
  let stored = JSON.parse(JSON.stringify(masks));
  const messages = [];
  let history = 0;
  let n = 0;
  const session = {
    host: {
      contents: () => JSON.parse(JSON.stringify(stored)),
      write: data => {
        validateMasks(data);
        stored = JSON.parse(JSON.stringify(data));
      },
    },
    s: null,
    nativeLayer: { tryGetParentOfType: () => null },
  };
  const s = {
    PZ: { clip: function Clip() {} },
    editor: { playback: { currentFrame: opts.frame ?? 10 } },
    activeId: opts.activeId ?? null,
    treeSelection: new Set(opts.activeId ? [opts.activeId] : []),
    selection: new Set(),
    localFrame() { return this.editor.playback.currentFrame; },
    nextId: () => "fresh-" + (++n),
    message: text => messages.push(String(text)),
    mutate(work) {
      try {
        work();
        history++;
        return true;
      } catch (error) {
        messages.push(error.message);
        return false;
      }
    },
    selectItem(id) {
      this.treeSelection = new Set([id]);
      this.activeId = id;
    },
    keyframe() {
      return this.mutate(() => {
        const item = stored.find(mask => mask.id === this.activeId);
        if (!item || item.kind !== "path") return;
        const path = item.properties.path;
        const at = this.editor.playback.currentFrame;
        const has = path.keyframes.some(key => key.frame === at);
        if (path.animated && has) {
          if (path.keyframes.length > 1) path.keyframes = path.keyframes.filter(key => key.frame !== at);
          else path.animated = false;
        } else {
          path.animated = true;
          if (!has) {
            const value = path.keyframes.length ? path.keyframes[0].value.slice() : PATH_VALUE_1.slice();
            path.keyframes.push({ frame: at, value, tween: 1 });
            path.keyframes.sort((a, b) => a.frame - b.frame);
          }
        }
        validateMasks(stored);
      });
    },
    treeAction(action) {
      return this.mutate(() => {
        if (action === "delete") {
          const ids = [...this.treeSelection];
          stored = stored.filter(mask => !ids.includes(mask.id));
          validateMasks(stored);
        }
      });
    },
    addItem(kind, point) {
      const id = this.nextId();
      const item = createMask(id, "Mask", point);
      stored.push(item);
      validateMasks(stored);
      return item;
    },
  };
  session.s = s;
  session.__test = {
    stored: () => JSON.parse(JSON.stringify(stored)),
    messages, history: () => history,
  };
  return session;
}

function render(session, layer = {}, hooks) {
  const document = makeDocument();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const calls = { refresh: 0 };
  panels.renderMasksSection(document, container, session, layer, () => {}, () => { calls.refresh++; }, hooks);
  return { document, container, calls };
}

function rows(container) {
  return container.querySelectorAll(".mask-row-view");
}

test("panel mounts one row per mask with names and the active highlight", () => {
  const session = makeSession([maskAm("m1", "Mask 1"), maskAm("m2", "Mask 2")], { activeId: "m2" });
  const { container } = render(session);
  assert.equal(rows(container).length, 2);
  assert.match(rows(container)[0].querySelector(".mask-row-name").textContent, /Mask 1/);
  assert.equal(rows(container)[1].getAttribute("aria-current"), "true");
  assert.ok(rows(container)[1].classList.contains("is-active"));
  assert.equal(rows(container)[0].getAttribute("aria-current"), null);
});

test("rename keeps IDs and records one history step", () => {
  const session = makeSession([maskAm("m1", "Mask 1")]);
  const before = session.__test.history();
  const { container } = render(session);
  const input = rows(container)[0].querySelector(".mask-row-name-input");
  input.value = "Hero";
  input.dispatch("change", { target: input });
  const [item] = session.__test.stored();
  assert.equal(item.properties.name, "Hero");
  assert.equal(item.id, "m1");
  assert.equal(session.__test.history(), before + 1);
});

test("mode, invert and enable round-trip through the model", () => {
  const session = makeSession([maskAm("m1", "Mask 1")]);
  const { container } = render(session);
  const mode = rows(container)[0].querySelector(".mask-row-mode");
  mode.value = "subtract";
  mode.dispatch("change", { target: mode });
  assert.equal(session.__test.stored()[0].mode, "subtract");
  const invert = rows(container)[0].querySelector(".mask-row-invert");
  invert.click();
  assert.equal(session.__test.stored()[0].invert, 1);
  const enable = rows(container)[0].querySelector(".mask-row-enable");
  enable.click();
  assert.equal(session.__test.stored()[0].properties.enabled, 0);
});

test("feather, opacity percent and outline colour round-trip", () => {
  const session = makeSession([maskAm("m1", "Mask 1")]);
  const { container } = render(session);
  const row = rows(container)[0];
  const feather = row.querySelector(".mask-row-feather");
  feather.value = "12";
  feather.dispatch("change", { target: feather });
  assert.equal(session.__test.stored()[0].feather, 12);
  const opacity = row.querySelector(".mask-row-opacity");
  assert.equal(opacity.value, "100");
  opacity.value = "80";
  opacity.dispatch("change", { target: opacity });
  assert.equal(session.__test.stored()[0].opacity, 0.8);
  const color = row.querySelector(".mask-row-color");
  color.value = "#ff0000";
  color.dispatch("change", { target: color });
  assert.equal(session.__test.stored()[0].outlineColor, "#ff0000");
});

test("expansion accepts +-128 and rejects out-of-range without writing", () => {
  const session = makeSession([maskAm("m1", "Mask 1")]);
  const { container } = render(session);
  const expansion = rows(container)[0].querySelector(".mask-row-expansion");
  expansion.value = "-128";
  expansion.dispatch("change", { target: expansion });
  assert.equal(session.__test.stored()[0].expansion, -128);
  const history = session.__test.history();
  // The row view restores out-of-range edits itself, so no callback fires.
  expansion.value = "500";
  expansion.dispatch("change", { target: expansion });
  assert.equal(session.__test.stored()[0].expansion, -128);
  assert.equal(session.__test.history(), history);
  // Direct (programmatic) out-of-range writes are rejected visibly.
  panels.rowCallbacks(session, {}, () => {}, () => {}).onExpansionChange("m1", 500);
  assert.equal(session.__test.stored()[0].expansion, -128);
  assert.equal(session.__test.history(), history);
  assert.ok(session.__test.messages.some(text => /expansion/i.test(text)));
});

test("duplicate mints fresh mask and vertex IDs from one namespace", () => {
  const session = makeSession([maskAm("m1", "Mask 1")]);
  const { container } = render(session);
  rows(container)[0].querySelector(".mask-row-duplicate").click();
  const stored = session.__test.stored();
  assert.equal(stored.length, 2);
  const copy = stored[1];
  assert.notEqual(copy.id, "m1");
  assert.ok(!stored[0].vertexIds.includes(copy.vertexIds[0]));
  assert.ok(!stored.flatMap(mask => [mask.id, ...mask.vertexIds]).filter((id, i, all) => all.indexOf(id) !== i).length);
  assert.deepEqual(copy.properties.path, stored[0].properties.path);
  assert.notEqual(copy.properties.path, stored[0].properties.path);
  assert.ok(copy.properties.name.includes("copy"));
  assert.equal(session.s.activeId, copy.id);
});

test("delete removes the mask in one history step", () => {
  const session = makeSession([maskAm("m1", "Mask 1"), maskAm("m2", "Mask 2")], { activeId: "m1" });
  const before = session.__test.history();
  const { container } = render(session);
  rows(container)[0].querySelector(".mask-row-delete").click();
  assert.deepEqual(session.__test.stored().map(mask => mask.id), ["m2"]);
  assert.equal(session.__test.history(), before + 1);
});

test("lock blocks properties and delete but allows reorder", () => {
  const session = makeSession([maskAm("m1", "Mask 1", { locked: true }), maskAm("m2", "Mask 2")]);
  const { container } = render(session);
  const history = session.__test.history();
  rows(container)[0].querySelector(".mask-row-delete").click();
  assert.equal(session.__test.stored().length, 2);
  assert.equal(session.__test.history(), history);
  assert.ok(session.__test.messages.some(text => /locked/i.test(text)));
  const feather = rows(container)[0].querySelector(".mask-row-feather");
  feather.value = "9";
  feather.dispatch("change", { target: feather });
  assert.equal(session.__test.stored()[0].feather, 0);
  // Reorder around the locked mask is allowed and records one step.
  rows(container)[0].querySelector(".mask-row-down").click();
  assert.deepEqual(session.__test.stored().map(mask => mask.id), ["m2", "m1"]);
  assert.equal(session.__test.history(), history + 1);
});

test("reorder buttons move combine order up and down", () => {
  const session = makeSession([maskAm("m1", "Mask 1"), maskAm("m2", "Mask 2"), maskAm("m3", "Mask 3")]);
  const { container } = render(session);
  rows(container)[1].querySelector(".mask-row-up").click();
  assert.deepEqual(session.__test.stored().map(mask => mask.id), ["m2", "m1", "m3"]);
});

test("keyframe diamond shows off, armed and keyed states", () => {
  const animated = maskAm("m1", "Mask 1");
  animated.properties.path = { animated: true, keyframes: [{ frame: 4, value: PATH_VALUE_2.slice(), tween: 1 }] };
  const off = makeSession([maskAm("m1", "Mask 1")], { frame: 10 });
  assert.equal(panels.keyframeStateFor(off.__test.stored()[0], 10), "off");
  const armed = makeSession([animated], { frame: 10 });
  assert.equal(panels.keyframeStateFor(armed.__test.stored()[0], 10), "armed");
  const keyed = makeSession([animated], { frame: 4 });
  assert.equal(panels.keyframeStateFor(keyed.__test.stored()[0], 4), "keyed");
  const { container } = render(armed);
  assert.equal(rows(container)[0].querySelector(".mask-row-key").textContent, "◈");
});

test("keyframe toggle adds a logical key in one history step", () => {
  const session = makeSession([maskAm("m1", "Mask 1")], { frame: 10, activeId: "m1" });
  const before = session.__test.history();
  const { container } = render(session);
  rows(container)[0].querySelector(".mask-row-key").click();
  const [item] = session.__test.stored();
  assert.equal(item.properties.path.animated, true);
  assert.ok(item.properties.path.keyframes.some(key => key.frame === 10));
  assert.equal(session.__test.history(), before + 1);
});

test("previous and next jump to the nearest path key", () => {
  const item = maskAm("m1", "Mask 1");
  item.properties.path = {
    animated: true,
    keyframes: [
      { frame: 2, value: PATH_VALUE_2.slice(), tween: 1 },
      { frame: 8, value: PATH_VALUE_2.slice(), tween: 1 },
    ],
  };
  const session = makeSession([item], { frame: 5, activeId: "m1" });
  const { container } = render(session);
  rows(container)[0].querySelector(".mask-row-key-prev").click();
  assert.equal(session.s.editor.playback.currentFrame, 2);
  rows(container)[0].querySelector(".mask-row-key-next").click();
  assert.equal(session.s.editor.playback.currentFrame, 8);
});

test("name click activates by default and honours the injectable hook", () => {
  const session = makeSession([maskAm("m1", "Mask 1")]);
  const { container } = render(session, {}, undefined);
  rows(container)[0].querySelector(".mask-row-name").click();
  assert.equal(session.s.activeId, "m1");

  const seen = [];
  panels.setPanelActivator((sess, layer, id) => { seen.push(id); });
  try {
    const session2 = makeSession([maskAm("m1", "Mask 1")]);
    const { container: c2 } = render(session2);
    c2.querySelectorAll(".mask-row-view")[0].querySelector(".mask-row-name").click();
    assert.deepEqual(seen, ["m1"]);
    assert.equal(session2.s.activeId, null);
  } finally {
    panels.setPanelActivator(null);
  }

  const hooked = [];
  const session3 = makeSession([maskAm("m1", "Mask 1")]);
  const { container: c3 } = render(session3, {}, { onActivate: (sess, layer, id) => hooked.push(id) });
  c3.querySelectorAll(".mask-row-view")[0].querySelector(".mask-row-name").click();
  assert.deepEqual(hooked, ["m1"]);
});

test("rendering and saving without edits leaves legacy data byte-identical", () => {
  const legacy = [legacyMask("m1", "Mask 1"), legacyMask("m2", "Mask 2")];
  const before = JSON.stringify(legacy);
  const session = makeSession(legacy);
  render(session);
  assert.equal(JSON.stringify(session.__test.stored()), before);
  assert.equal(session.__test.history(), 0);
  assert.equal(session.__test.messages.length, 0);
});

test("path activation refreshes the mask highlight without refreshing for vertex changes", () => {
  const session = makeSession([maskAm("m1", "Mask 1"), maskAm("m2", "Mask 2")], { activeId: "m1" });
  let calls = 0, previous = 0;
  session.s.onPathSelection = () => { previous++; };
  const dispose = panels.watchPathSelection(session, () => { calls++; });
  session.s.onPathSelection();
  assert.equal(calls, 0);
  session.s.activeId = "m2";
  session.s.onPathSelection();
  assert.equal(calls, 1);
  session.s.onPathSelection();
  assert.equal(calls, 1);
  assert.equal(previous, 3);
  dispose();
  session.s.activeId = "m1";
  session.s.onPathSelection();
  assert.equal(calls, 1);
  assert.equal(previous, 4);
});

test("Add mask makes the new mask the drawing target so the next click appends", () => {
  const session = makeSession([maskAm("m1", "Mask 1")]);
  session.s.pathController = {
    calls: [],
    activate(host, id) { this.calls.push(["activate", id]); this.activePathId = id; },
    startDrawing(options) { this.calls.push(["startDrawing", options.points]); this.drawing = options; },
    activePathId: null,
    drawing: null,
  };
  session.s.sharedPathHost = session.host;
  session.host.hasPath = id => session.__test.stored().some(mask => mask.id === id);
  const { container } = render(session);
  container.querySelectorAll(".actionbutton").find(node => node.textContent === "+ Add mask").click();
  const stored = session.__test.stored();
  assert.equal(stored.length, 2);
  const created = stored[1];
  assert.deepEqual(session.s.pathController.calls[0], ["activate", created.id]);
  assert.equal(session.s.pathController.calls[1][0], "startDrawing");
  assert.deepEqual(session.s.pathController.calls[1][1], [[320, 180]]);
  assert.equal(session.s.activeId, created.id);
});

test("installMaskPanels registers each mask session with the path registry", () => {
  const { PZ } = require("./shape-plus-host.js");
  const { createModel } = require("../plugins/shape-plus/model.js");
  const { FIELD } = require("../plugins/shape-plus/mask-model.js");
  const { createMaskHost } = require("../plugins/shape-plus/mask-host.js");
  const previous = { window: globalThis.window, document: globalThis.document };
  function Edit() {}
  Edit.prototype.generateListItem = function (container) {
    const li = container.ownerDocument.createElement("li");
    container.appendChild(li);
    return li;
  };
  Edit.prototype.unloadListItem = row => row.remove?.();
  const nativeLayer = {
    type: "scene", parent: null,
    getAddress: () => [7],
    tryGetParentOfType: () => ({ start: 0, offset: 0 }),
    properties: { resolution: { get: () => [640, 360] } },
  };
  nativeLayer[FIELD] = [createMask("m1", "Mask 1", [10, 20])];
  delete nativeLayer[FIELD][0].properties.name;
  nativeLayer[FIELD][0].properties.name = "Mask 1";
  const project = { addressLookup: () => nativeLayer, ui: { onChanged: null } };
  const editor = { project, onProjectChanged: { watch() {}, unwatch() {} }, playback: { currentFrame: 0 } };
  const { Content } = createModel(PZ);
  PZ.clip = function Clip() {};
  const PZ2 = Object.assign(Object.create(PZ), { ui: { edit: Edit } });
  globalThis.window = { PZ: PZ2, CM: editor, requestAnimationFrame: () => 0, cancelAnimationFrame() {} };
  globalThis.document = { createElement: tag => new (require("./fake-dom.js").FakeElement)(tag) };
  try {
    const { createEditorPathRegistry } = require("../plugins/shape-plus/path-hosts.js");
    editor.onProjectChanged = { watch() {}, unwatch() {} };
    const paths = createEditorPathRegistry(editor, {});
    const registered = [];
    const register = paths.register;
    paths.register = (kind, layer, state) => {
      registered.push([kind, layer, state]);
      return register(kind, layer, state);
    };
    const context = { ui: { notify() {}, openMenu() { return { close() {} }; } }, lifecycle: { onDispose() {} } };
    const api = require("../plugins/shape-plus/mask-panels.js")
      .installMaskPanels(context, Content, () => {}, null, paths);
    assert.equal(registered.length, 0, "no registration before a session is requested");
    const session = api.sessionFor(nativeLayer);
    assert.equal(registered.length, 1, "requesting the session registers it");
    assert.equal(registered[0][0], "mask");
    assert.equal(registered[0][1], nativeLayer);
    assert.equal(registered[0][2], session.s);
    assert.ok(session.s.pathController, "the session has a path controller without the overlay");
    assert.ok(session.s.sharedPathHost, "the session has a shared path host without the overlay");
    paths.dispose();
  } finally {
    if (previous.window === undefined) delete globalThis.window;
    else globalThis.window = previous.window;
    if (previous.document === undefined) delete globalThis.document;
    else globalThis.document = previous.document;
  }
});

test("a live re-render keeps focus on number inputs and text caret under browser NodeList semantics", () => {
  // Mirror real browser behavior: querySelectorAll returns a NodeList (iterable,
  // no .find) and reading selectionStart/selectionEnd on type="number" throws
  // InvalidStateError.
  function makeNodeList(items) {
    return {
      length: items.length,
      item: index => items[index] ?? null,
      [Symbol.iterator]: () => items[Symbol.iterator](),
    };
  }
  class BrowserElement extends FakeElement {
    constructor(tag) {
      super(tag);
      this._selStart = null;
      this._selEnd = null;
    }
    get selectionStart() {
      if (this.type === "number") throw new Error("InvalidStateError: selectionStart not supported on number");
      return this._selStart;
    }
    set selectionStart(value) { this._selStart = value; }
    get selectionEnd() {
      if (this.type === "number") throw new Error("InvalidStateError: selectionEnd not supported on number");
      return this._selEnd;
    }
    set selectionEnd(value) { this._selEnd = value; }
    focus() { this.ownerDocument.activeElement = this; }
    setSelectionRange(start, end) {
      if (this.type === "number") throw new Error("InvalidStateError: setSelectionRange not supported on number");
      this._selStart = start;
      this._selEnd = end;
    }
    querySelectorAll(selector) {
      return makeNodeList(super.querySelectorAll(selector));
    }
  }
  const document = makeDocument();
  document.activeElement = document.body;
  document.createElement = tag => {
    const element = new BrowserElement(tag);
    element.ownerDocument = document;
    return element;
  };
  const session = makeSession([maskAm("m1", "Mask 1"), maskAm("m2", "Mask 2")]);
  const container = document.createElement("div");
  document.body.appendChild(container);
  panels.renderMasksSection(document, container, session, {}, () => {}, () => {});

  // Number input (Feather): must not throw on selectionStart and must stay focused.
  const feather = Array.from(container.querySelectorAll(".mask-row-feather"))[1];
  assert.ok(feather && feather.id, "the feather control has an id");
  assert.equal(feather.type, "number");
  document.activeElement = feather;
  panels.renderMasksSection(document, container, session, {}, () => {}, () => {});
  const rebuiltFeather = Array.from(container.querySelectorAll(".mask-row-feather"))[1];
  assert.equal(rebuiltFeather === feather, false, "the row was rebuilt");
  assert.equal(document.activeElement === rebuiltFeather, true, "the rebuilt number control is focused again");

  // Text input (Name): focus and caret range must both survive live re-render.
  const nameInput = Array.from(container.querySelectorAll(".mask-row-name-input"))[1];
  assert.ok(nameInput, "the name input exists");
  nameInput.selectionStart = 1;
  nameInput.selectionEnd = 4;
  document.activeElement = nameInput;
  panels.renderMasksSection(document, container, session, {}, () => {}, () => {});
  const rebuiltName = Array.from(container.querySelectorAll(".mask-row-name-input"))[1];
  assert.equal(rebuiltName === nameInput, false, "the name row was rebuilt");
  assert.equal(document.activeElement === rebuiltName, true, "the rebuilt name input is focused again");
  assert.equal(rebuiltName.selectionStart, 1, "the caret start is restored");
  assert.equal(rebuiltName.selectionEnd, 4, "the caret end is restored");
});

test("Add mask does not start drawing when pen entry is refused", () => {
  const session = makeSession([maskAm("m1", "Mask 1")]);
  session.s.pathController = {
    calls: [],
    activate(host, id) { this.calls.push(["activate", id]); this.activePathId = id; },
    startDrawing(options) { this.calls.push(["startDrawing", options.points]); this.drawing = options; },
    activePathId: null,
    drawing: null,
  };
  session.s.sharedPathHost = session.host;
  session.host.hasPath = id => session.__test.stored().some(mask => mask.id === id);
  const document = makeDocument();
  const container = document.createElement("div");
  panels.renderMasksSection(document, container, session, {}, () => false, () => {});
  container.querySelectorAll(".actionbutton").find(node => node.textContent === "+ Add mask").click();
  assert.equal(session.s.pathController.calls.filter(([name]) => name === "startDrawing").length, 0);
});
