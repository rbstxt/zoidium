"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");

const { kitScripts, readScript } = require("./uikit-files");
const { makeDocument, FakeElement } = require("./fake-dom");

function loadKit(width, height) {
  const context = { console: { error() {} }, document: makeDocument(), innerWidth: width, innerHeight: height,
    addEventListener() {}, removeEventListener() {} };
  context.document.head = new FakeElement("head");
  context.window = context;
  vm.createContext(context);
  for (const file of kitScripts()) vm.runInContext(readScript(file), context, { filename: file });
  return { context, api: context.ZoidiumUI };
}

test("reveal expands a collapsed window and fits it fully inside the editor", () => {
  const { context, api } = loadKit(1280, 720);
  const win = api.openWindow({ id: "test:reveal", title: "Reveal", width: 600, height: 400, minWidth: 300, minHeight: 200 });
  win.setCollapsed(true);
  context.innerWidth = 500;
  context.innerHeight = 300;
  win.reveal();
  assert.equal(win.element.classList.contains("collapsed"), false);
  const style = win.element.style;
  const left = parseFloat(style.left), top = parseFloat(style.top);
  const width = parseFloat(style.width), height = parseFloat(style.height);
  assert.ok(left >= 8 && top >= 8, `inside the top-left margin: ${left},${top}`);
  assert.ok(left + width <= 492 && top + height <= 292, `inside the bottom-right margin: ${left + width},${top + height}`);
  win.close();
});

test("opening a window again shows it even after it was collapsed", () => {
  const { context, api } = loadKit(1280, 720), stored = new Map();
  context.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)) };
  const options = { id: "test:again", persistKey: "again", title: "Again", width: 600, height: 400 };
  const win = api.openWindow(options);
  win.setCollapsed(true);
  assert.equal(api.openWindow(options), win, "the same window");
  assert.equal(win.element.classList.contains("collapsed"), false);
  win.setCollapsed(true);
  win.close();
  const next = api.openWindow(options);
  assert.notEqual(next, win);
  assert.equal(next.element.classList.contains("collapsed"), false, "a closed window does not reopen as a title bar");
  next.close();
});

test("a new window starts fully inside a small editor", () => {
  const { api } = loadKit(1000, 720);
  for (const placement of ["center", "left", "right"]) {
    const win = api.openWindow({ id: "test:small-" + placement, title: "Small", placement, width: 1060, height: 600, minWidth: 760, minHeight: 420 });
    assert.ok(parseFloat(win.element.style.left) >= 8, placement);
    assert.ok(parseFloat(win.element.style.top) + parseFloat(win.element.style.height) <= 712, placement);
    win.close();
  }
});

test("reveal keeps a maximized window maximized", () => {
  const { api } = loadKit(1000, 600);
  const win = api.openWindow({ id: "test:max", title: "Max", width: 400, height: 300, maximizable: true });
  win.setMaximized(true);
  win.reveal();
  assert.equal(win.isMaximized(), true);
  assert.equal(win.element.style.width, "984px");
  win.close();
});

test("popup commands preserve the target and translate Command and Shift+Z without forwarding text undo", () => {
  const { context, api } = loadKit(1000, 600), commands = [];
  context.CM = { keydown(event) { assert.ok(event.target); commands.push(event); event.preventDefault(); } };
  const win = api.openWindow({ id: "commands", title: "Commands" });
  win.isPoppedOut = () => true;
  function key(options) {
    const event = { key: "z", metaKey: true, ctrlKey: false, shiftKey: false,
      target: win.element, ...options };
    win.element.dispatch("keydown", event);
  }
  key({});
  assert.equal(commands.length, 1); assert.equal(commands[0].ctrlKey, true);
  assert.equal(commands[0].key, "z"); assert.equal(commands[0].target, win.element);
  key({ shiftKey: true }); assert.equal(commands.at(-1).key, "y");
  const text = new FakeElement("textarea");
  text.closest = () => text;
  key({ target: text }); assert.equal(commands.length, 2);
  key({ defaultPrevented: true }); assert.equal(commands.length, 2);
  win.close();
});

test("docked windows forward Command undo and Shift+Z redo exactly once", () => {
  const { context, api } = loadKit(1000, 600), commands = [];
  context.CM = { keydown(event) { commands.push(event.key); event.preventDefault(); } };
  const win = api.openWindow({ id: "docked-commands", title: "Commands" });
  for (const options of [{ metaKey: true }, { metaKey: true, shiftKey: true }, { ctrlKey: true, shiftKey: true }]) {
    win.element.dispatch("keydown", { key: "z", target: win.element, ...options });
  }
  assert.deepEqual(commands, ["z", "y", "y"]);
  const input = new FakeElement("textarea"); input.closest = () => input;
  win.element.dispatch("keydown", { key: "z", metaKey: true, target: input });
  assert.equal(commands.length, 3, "text undo remains local");
  win.close();
});

test("popup host and Graph chrome listeners together forward each command exactly once", () => {
  const { context, api } = loadKit(1000, 600), commands = [];
  const editor = context.CM = { keydown(event) { commands.push(event.key); } };
  const win = api.openWindow({ id: "graph-commands", title: "Graph" });
  win.isPoppedOut = () => true;
  const graph = { module: { exports: {} }, console };
  vm.runInNewContext(fs.readFileSync("plugins/graph-plus/graph-plus.js", "utf8"), graph);
  const forward = graph.module.exports.__test.forwardChromeCommand;
  win.element.addEventListener("keydown", event => forward(editor, win, event));
  for (const [key, metaKey, shiftKey] of [["z", false, false], ["y", false, false], ["s", false, false], ["z", true, true]]) {
    win.element.dispatch("keydown", { key, ctrlKey: !metaKey, metaKey, shiftKey, target: win.element });
  }
  assert.deepEqual(commands, ["z", "y", "s", "y"], "CM3 need not preventDefault to avoid a second chrome forward");
  win.close();
});

test("Graph chrome does not forward commands from editable or composing targets", () => {
  const graph = { module: { exports: {} }, console };
  vm.runInNewContext(fs.readFileSync("plugins/graph-plus/graph-plus.js", "utf8"), graph);
  const forward = graph.module.exports.__test.forwardChromeCommand;
  let calls = 0;
  const editor = { keydown() { calls++; } }, host = { isPoppedOut: () => false };
  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { target: { closest: () => ({}) } }]) {
    forward(editor, host, { key: "n", ctrlKey: true, stopPropagation() {}, ...extra });
    assert.equal(calls, 0);
  }
  forward(editor, host, { key: "n", ctrlKey: true, stopPropagation() {} });
  assert.equal(calls, 1);
});

test("a window saved outside the editor opens fully inside it", () => {
  const { context, api } = loadKit(1280, 720);
  const saved = { x: 1200, y: 688, width: 600, height: 400 };
  context.localStorage = { getItem: () => JSON.stringify({ edge: saved, kept: { ...saved, x: 40, y: 60 } }), setItem() {} };
  const win = api.openWindow({ id: "test:edge", persistKey: "edge", title: "Edge" });
  assert.equal(parseFloat(win.element.style.left) + 600, 1272);
  assert.equal(parseFloat(win.element.style.top) + 400, 712);
  win.close();
  const kept = api.openWindow({ id: "test:kept", persistKey: "kept", title: "Kept" });
  assert.deepEqual([kept.element.style.left, kept.element.style.top], ["40px", "60px"]);
  kept.close();
});

test("a window that closes itself while it mounts is cleaned up", () => {
  const { api } = loadKit(1280, 720);
  let cleaned = 0;
  const win = api.openWindow({ id: "test:gone", title: "Gone", mount(_body, own) { own.close(); return () => { cleaned++; }; } });
  assert.equal(win.isOpen(), false);
  assert.equal(cleaned, 1);
});
