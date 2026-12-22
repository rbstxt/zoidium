"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { FakeElement } = require("./fake-dom");

function surface() {
  const doc = new FakeElement("document"), view = new FakeElement("window");
  view.document = doc; doc.defaultView = view;
  view.innerWidth = 1280; view.innerHeight = 720;
  doc.body = new FakeElement("body"); doc.documentElement = new FakeElement("html");
  doc.body.isConnected = true; doc.documentElement.isConnected = true;
  Object.defineProperty(doc, "activeElement", { value: null, writable: true });
  const create = tag => {
    const el = new FakeElement(tag);
    el.ownerDocument = doc;
    el.isConnected = true;
    el.setAttribute = function (key, value) {
      this.attributes[String(key)] = String(value);
      if (String(key) === "class") this.className = String(value);
    };
    el.getAttribute = function (key) {
      return Object.hasOwn(this.attributes, key) ? this.attributes[key] : null;
    };
    el.style = { setProperty() {} };
    return el;
  };
  doc.createElement = create;
  doc.createElementNS = (ns, tag) => create(tag);
  doc.head = create("head");
  const timers = [], cleared = [];
  view.setInterval = callback => { timers.push(callback); return timers.length; };
  view.clearInterval = id => { cleared.push(id); };
  view.MutationObserver = undefined;
  const listeners = {};
  view.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  view.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter(item => item !== fn); };
  view.dispatchEvent = () => true;
  const storage = new Map();
  view.localStorage = {
    getItem: key => storage.has(key) ? storage.get(key) : null,
    setItem: (key, value) => storage.set(key, String(value)),
  };
  view.ZoidiumUIBuilder = { notify() {}, popups: { attach() {} } };
  view.CM = { project: { id: 1 } };
  view.window = view;
  vm.runInNewContext(fs.readFileSync("zoidium/ui-kit-windows.js", "utf8"), { window: view, console, Object });
  return { view, doc, storage, timers, cleared, listeners, windows: view.ZoidiumUIBuilder.windows };
}

test("window geometry ignores non-object storage and restores normal persistence", () => {
  const s = surface();
  s.storage.set("zoidium.ui.windows.v1", "[]");
  const win = s.windows.openWindow({
    id: "geometry", persistKey: "geometry", width: 300, height: 200,
    resizable: false, collapsible: false,
  });
  win.setCollapsed(true);
  const saved = JSON.parse(s.storage.get("zoidium.ui.windows.v1"));
  assert.equal(saved.geometry.width, 300);
  assert.equal(saved.geometry.height, 200);
  win.close();
});

test("window geometry ignores unsafe keys from storage", () => {
  const s = surface();
  s.storage.set("zoidium.ui.windows.v1",
    '{"__proto__":{"width":999,"height":999},"constructor":{"width":111,"height":111},"safe":{"x":10,"y":10,"width":300,"height":200}}');
  const first = s.windows.openWindow({
    id: "unsafe-proto", persistKey: "__proto__", width: 250, height: 150,
    resizable: false, collapsible: false,
  });
  assert.equal(first.element.style.width, "250px");
  assert.equal(first.element.style.height, "150px");
  first.close();
  const second = s.windows.openWindow({
    id: "unsafe-constructor", persistKey: "constructor", width: 250, height: 150,
    resizable: false, collapsible: false,
  });
  assert.equal(second.element.style.width, "250px");
  assert.equal(second.element.style.height, "150px");
  second.close();
  const safe = s.windows.openWindow({
    id: "safe", persistKey: "safe", width: 250, height: 150,
    resizable: false, collapsible: false,
  });
  assert.equal(safe.element.style.width, "300px");
  assert.equal(safe.element.style.height, "200px");
  safe.close();
});

test("project-bound windows close on project replacement while editor-level windows stay open", () => {
  const s = surface();
  const editorWin = s.windows.openWindow({
    id: "editor-tool", width: 300, height: 200, resizable: false, collapsible: false,
  });
  const boundWin = s.windows.openWindow({
    id: "project-bound", width: 300, height: 200, resizable: false, collapsible: false,
    isValid: () => true,
  });
  assert.equal(editorWin.isOpen(), true);
  assert.equal(boundWin.isOpen(), true);
  assert.equal(s.timers.length, 1);
  s.view.CM.project = { id: 2 };
  s.timers[0]();
  assert.equal(boundWin.isOpen(), false);
  assert.equal(boundWin.element.removed, true);
  assert.equal(editorWin.isOpen(), true);
  editorWin.close();
});

test("a throwing validity check with a reserved window id still closes", () => {
  const s = surface();
  const win = s.windows.openWindow({
    id: "__proto__", width: 300, height: 200, resizable: false, collapsible: false,
    isValid() { throw new Error("broken"); },
  });
  assert.equal(s.timers.length, 1);
  assert.doesNotThrow(() => s.timers[0]());
  assert.equal(win.isOpen(), false);
});

test("closing the last window clears the validity timer", () => {
  const s = surface();
  const win = s.windows.openWindow({
    id: "timer", width: 300, height: 200, resizable: false, collapsible: false, isValid: () => true,
  });
  assert.equal(s.timers.length, 1);
  win.close();
  assert.deepEqual(s.cleared, [1]);
});

test("Enter restores floating window focus after a numeric edit without stealing it", async () => {
  const { doc, windows } = surface();
  const win = windows.openWindow({ id: "enter-focus", width: 300, height: 200 });
  const root = win.element;
  root.focus = () => { doc.activeElement = root; };
  const target = doc.createElement("input");
  const other = doc.createElement("button");
  for (const next of [other, doc.body]) {
    doc.activeElement = target;
    root.dispatch("keydown", { key: "Enter", target });
    doc.activeElement = next;
    await Promise.resolve();
    assert.equal(doc.activeElement === (next === other ? other : root), true);
  }
  win.close();
});

test("shrinking the editor keeps a floating window fully visible", () => {
  const s = surface();
  const win = s.windows.openWindow({
    id: "resize-clamp", persistKey: "resize-clamp", width: 620, height: 560, x: 560, y: 60,
  });
  assert.equal(parseFloat(win.element.style.left) + parseFloat(win.element.style.width) <= 1280, true);
  s.view.innerWidth = 1100;
  s.view.innerHeight = 700;
  s.listeners.resize.forEach(fn => fn());
  const left = parseFloat(win.element.style.left), top = parseFloat(win.element.style.top);
  const width = parseFloat(win.element.style.width), height = parseFloat(win.element.style.height);
  assert.equal(left + width <= 1100 - 8 + 0.5, true, "right edge inside: left=" + left + " width=" + width);
  assert.equal(top + height <= 700 - 8 + 0.5, true, "bottom edge inside: top=" + top + " height=" + height);
  assert.equal(left >= 8, true);
  assert.equal(top >= 8, true);
  win.close();
});
