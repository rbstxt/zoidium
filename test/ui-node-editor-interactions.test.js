"use strict";

// Node editor interactions without a browser: gestures, menus, clipboard and
// keyboard run against the fake DOM. Every path must resolve its shared
// state and helpers across the split part files without throwing, and each
// gesture must commit exactly once through onChange.

// Loose deepEqual: arrays built inside the vm context have another realm's prototypes.
const looseAssert = require("node:assert");
const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");

const { nodeEditorScripts, readScript } = require("./uikit-files");
const { makeDocument } = require("./fake-dom");

const nodeTypes = {
  noise: {
    title: "Noise",
    category: "Texture",
    inputs: [
      { id: "uv", label: "UV", type: "vector" },
      { id: "scale", label: "Scale", type: "float", default: 4 },
    ],
    outputs: [{ id: "value", label: "Value", type: "float" }],
    params: [{ id: "octaves", label: "Octaves", control: "number", min: 1, max: 8, step: 1, default: 4 }],
  },
  mix: {
    title: "Mix",
    category: "Color",
    inputs: [
      { id: "a", label: "A", type: "color" },
      { id: "b", label: "B", type: "color" },
    ],
    outputs: [{ id: "out", label: "Out", type: "color" }],
    params: [],
  },
};

function graph() {
  return {
    nodes: [
      { id: "n1", type: "noise", x: 10, y: 20, params: {} },
      { id: "n2", type: "mix", x: 150, y: 40, params: {} },
    ],
    links: [{ id: "l1", from: { node: "n1", port: "value" }, to: { node: "n2", port: "a" } }],
  };
}

function loadEditor() {
  const context = {
    console: { error() {} },
    document: makeDocument(),
    requestAnimationFrame() { return 0; },
    cancelAnimationFrame() {},
  };
  context.window = context;
  vm.createContext(context);
  for (const file of nodeEditorScripts()) vm.runInContext(readScript(file), context, { filename: file });
  return context.ZoidiumUIModules[0].install({}).nodeEditor;
}

function setup() {
  const nodeEditor = loadEditor();
  const changes = [];
  const selections = [];
  const editor = nodeEditor({
    nodeTypes: nodeTypes,
    graph: graph(),
    onChange: (next, info) => changes.push(info.kind),
    onSelect: (ids) => selections.push(ids),
  });
  const viewport = editor.element.querySelector(".zoidium-node-editor-viewport");
  return { editor, viewport, changes, selections };
}

test("Command undo and redo reach the node editor's window host", () => {
  const { editor } = setup();
  let stopped = 0;
  for (const key of ["z", "y", "s"]) editor.element.dispatch("keydown", {
    key, metaKey: true, stopPropagation() { stopped++; },
  });
  assert.equal(stopped, 0);
  editor.destroy();
});

function pointer(target, type, detail) {
  return target.dispatch(type, Object.assign({
    button: 0,
    pointerId: 1,
    clientX: 0,
    clientY: 0,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
  }, detail));
}

function socketOf(editor, nodeId, dir, port) {
  return editor.element.querySelectorAll(".zoidium-node-editor-socket").find(
    (entry) => entry.dataset.nodeId === nodeId && entry.dataset.dir === dir && entry.dataset.port === port
  );
}

test("marquee selection then Delete commits once", () => {
  const { editor, viewport, changes, selections } = setup();
  pointer(viewport, "pointerdown", { clientX: 5, clientY: 15 });
  pointer(viewport, "pointermove", { clientX: 20, clientY: 30 });
  pointer(viewport, "pointerup", { clientX: 20, clientY: 30 });
  looseAssert.deepEqual(selections, [["n1"]]);
  editor.element.dispatch("keydown", { key: "Delete" });
  assert.deepEqual(changes, ["delete"]);
  looseAssert.deepEqual(editor.getGraph().nodes.map((node) => node.id), ["n2"]);
  editor.destroy();
});

test("header drag moves every selected node and commits a move", () => {
  const { editor, viewport, changes } = setup();
  editor.element.dispatch("keydown", { key: "a", ctrlKey: true });
  const head = editor.element.querySelector(".zoidium-node-editor-head");
  pointer(viewport, "pointerdown", { clientX: 10, clientY: 20, target: head });
  pointer(viewport, "pointermove", { clientX: 40, clientY: 20 });
  pointer(viewport, "pointerup", { clientX: 40, clientY: 20 });
  assert.deepEqual(changes, ["move"]);
  const moved = editor.getGraph().nodes.find((node) => node.id === "n1");
  assert.equal(moved.x, 40, "dragged 30 world units right");
  editor.destroy();
});

test("copy and paste duplicates the selection with fresh ids", () => {
  const { editor, changes } = setup();
  editor.element.dispatch("keydown", { key: "a", ctrlKey: true });
  editor.element.dispatch("keydown", { key: "c", ctrlKey: true });
  pointer(editor.element.querySelector(".zoidium-node-editor-viewport"), "pointermove", { clientX: 200, clientY: 200 });
  editor.element.dispatch("keydown", { key: "v", ctrlKey: true });
  assert.deepEqual(changes, ["paste"]);
  assert.equal(editor.getGraph().nodes.length, 4);
  assert.equal(editor.getGraph().links.length, 2, "the internal link is remapped to the copies");
  editor.destroy();
});

test("dragging output to input connects a link", () => {
  const { editor, viewport, changes } = setup();
  const out = socketOf(editor, "n1", "out", "value");
  pointer(viewport, "pointerdown", { clientX: 10, clientY: 20, target: out });
  pointer(viewport, "pointermove", { clientX: 150, clientY: 40 });
  pointer(viewport, "pointerup", { clientX: 150, clientY: 40 });
  assert.deepEqual(changes, ["connect"]);
  // Zero-size fake sockets share their node's anchor, so the drop ties and
  // the last compatible port wins; the point is the gesture connects.
  assert.equal(editor.getGraph().links.length, 2);
  editor.destroy();
});

test("dragging to empty canvas connects a new node", () => {
  const { editor, viewport, changes } = setup();
  const out = socketOf(editor, "n1", "out", "value");
  pointer(viewport, "pointerdown", { clientX: 10, clientY: 20, target: out });
  pointer(viewport, "pointermove", { clientX: 400, clientY: 400 });
  pointer(viewport, "pointerup", { clientX: 400, clientY: 400 });
  assert.ok(editor.element.querySelector(".zoidium-node-editor-menu"), "connect menu opened");
  editor.element.querySelector(".zoidium-node-editor-search").dispatch("keydown", { key: "Enter" });
  assert.equal(editor.getGraph().nodes.length, 3);
  assert.equal(editor.getGraph().links.length, 2, "the new node is wired to the drag source");
  assert.deepEqual(changes, ["add"]);
  editor.destroy();
});

test("dropping a picked link on empty canvas disconnects it", () => {
  const { editor, viewport, changes } = setup();
  const input = socketOf(editor, "n2", "in", "a");
  pointer(viewport, "pointerdown", { clientX: 150, clientY: 40, target: input });
  pointer(viewport, "pointermove", { clientX: 400, clientY: 400 });
  pointer(viewport, "pointerup", { clientX: 400, clientY: 400 });
  assert.deepEqual(changes, ["disconnect"]);
  assert.equal(editor.getGraph().links.length, 0);
  editor.destroy();
});

test("Escape during a node drag restores positions", () => {
  const { editor, viewport, changes } = setup();
  editor.element.dispatch("keydown", { key: "a", ctrlKey: true });
  const head = editor.element.querySelector(".zoidium-node-editor-head");
  pointer(viewport, "pointerdown", { clientX: 10, clientY: 20, target: head });
  pointer(viewport, "pointermove", { clientX: 90, clientY: 20 });
  editor.element.dispatch("keydown", { key: "Escape" });
  const kept = editor.getGraph().nodes.find((node) => node.id === "n1");
  assert.equal(kept.x, 10, "the drag was undone");
  assert.deepEqual(changes, [], "a cancelled drag never commits");
  editor.destroy();
});

test("Tab opens the add menu and Enter adds the first node", () => {
  const { editor, changes } = setup();
  const before = editor.getGraph().nodes.length;
  editor.element.dispatch("keydown", { key: "Tab" });
  assert.ok(editor.element.querySelector(".zoidium-node-editor-menu"), "menu opened");
  editor.element.querySelector(".zoidium-node-editor-search").dispatch("keydown", { key: "Enter" });
  assert.equal(editor.getGraph().nodes.length, before + 1);
  assert.deepEqual(changes, ["add"]);
  assert.equal(editor.element.querySelector(".zoidium-node-editor-menu"), null, "menu closed after activation");
  editor.destroy();
});

test("node shortcuts and menu leave composition and editable targets alone", () => {
  const { editor, selections } = setup();
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    editor.element.dispatch("keydown", { key: "a", ...composition });
    assert.equal(selections.length, 0);
  }
  const editable = { matches: () => false, closest: selector => selector.includes("contenteditable") ? {} : null };
  editor.element.dispatch("keydown", { key: "a", target: editable });
  assert.equal(selections.length, 0);
  assert.doesNotThrow(() => editor.element.dispatch("keydown", { key: "x", target: null }));
  editor.element.dispatch("keydown", { key: "Tab" });
  const search = editor.element.querySelector(".zoidium-node-editor-search");
  for (const key of ["Enter", "Escape"]) for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    search.dispatch("keydown", { key, ...composition });
    assert.ok(editor.element.querySelector(".zoidium-node-editor-menu"));
    assert.equal(editor.getGraph().nodes.length, 2);
  }
  editor.destroy();
});

test("context menu opens on the grid and Escape closes it", () => {
  const { editor, viewport } = setup();
  pointer(viewport, "contextmenu", { clientX: 60, clientY: 60 });
  assert.ok(editor.element.querySelector(".zoidium-node-editor-menu"), "menu opened");
  editor.element.dispatch("keydown", { key: "Escape" });
  assert.equal(editor.element.querySelector(".zoidium-node-editor-menu"), null, "menu closed");
  editor.destroy();
});

test("Home, F, wheel and pan resolve without throwing", () => {
  const { editor, viewport, changes } = setup();
  editor.element.dispatch("keydown", { key: "Home" });
  editor.element.dispatch("keydown", { key: "f" });
  pointer(viewport, "wheel", { deltaX: 0, deltaY: -100, deltaMode: 0 });
  pointer(viewport, "pointerdown", { button: 1, clientX: 50, clientY: 50 });
  pointer(viewport, "pointermove", { button: 1, clientX: 70, clientY: 60 });
  pointer(viewport, "pointerup", { button: 1, clientX: 70, clientY: 60 });
  pointer(viewport, "pointerdown", { clientX: 400, clientY: 400, ctrlKey: true });
  pointer(viewport, "pointermove", { clientX: 450, clientY: 450, ctrlKey: true });
  pointer(viewport, "pointerup", { clientX: 450, clientY: 450, ctrlKey: true });
  assert.deepEqual(changes, [], "view gestures never commit");
  editor.destroy();
});

test("a keydown with no key, as autofill sends, is ignored without an error", () => {
  const { editor, changes } = setup();
  for (const event of [{}, { key: undefined }, { key: undefined, ctrlKey: true }]) {
    assert.doesNotThrow(() => editor.element.dispatch("keydown", event));
  }
  assert.deepEqual(changes, []);
  assert.equal(editor.element.querySelectorAll(".zoidium-node-editor-node").length, 2);
  editor.destroy();
});

test("Color Ramp stops pass Ctrl/Cmd+Z, Y and S through to the host while keeping arrow and delete keys", () => {
  const nodeEditor = loadEditor();
  const rampTypes = {
    ramp: {
      title: "Color Ramp",
      category: "Color",
      inputs: [],
      outputs: [{ id: "out", label: "Out", type: "color" }],
      params: [{ id: "stops", label: "Ramp", control: "ramp", default: [[0, 0, 0, 0, 1], [1, 1, 1, 1, 1]] }],
    },
  };
  const editor = nodeEditor({
    nodeTypes: rampTypes,
    graph: { nodes: [{ id: "r1", type: "ramp", x: 0, y: 0, params: {} }], links: [] },
    onChange() {},
  });
  const ramp = editor.element.querySelector(".zoidium-node-editor-ramp");
  const stop = editor.element.querySelector(".zoidium-node-editor-ramp-stop");
  assert.ok(ramp && stop, "color ramp and stop handle exist");
  for (const shortcut of [
    { key: "z", ctrlKey: true },
    { key: "Z", metaKey: true },
    { key: "y", ctrlKey: true },
    { key: "s", metaKey: true },
  ]) {
    let stopped = false;
    stop.dispatch("keydown", { ...shortcut, stopPropagation() { stopped = true; } });
    assert.equal(stopped, false, `stop handle lets ${shortcut.key} bubble`);
    ramp.dispatch("keydown", { ...shortcut, stopPropagation() { stopped = true; } });
    assert.equal(stopped, false, `ramp root lets ${shortcut.key} bubble`);
  }
  let arrowStopped = false;
  stop.dispatch("keydown", { key: "ArrowRight", stopPropagation() { arrowStopped = true; } });
  assert.equal(arrowStopped, true, "stop handle keeps ArrowRight local");
  editor.destroy();
});
