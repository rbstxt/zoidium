"use strict";

// Stored window geometry ("zoidium.ui.windows.v1") is a map from persist key
// to geometry. A stored array (a corrupted or foreign value) dropped every
// key written into it, so no window could save its geometry again.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const { kitScripts, readScript } = require("./uikit-files");
const { makeDocument, FakeElement } = require("./fake-dom");

const KEY = "zoidium.ui.windows.v1";

function memoryStorage(initial) {
  const stored = new Map(initial === undefined ? [] : [[KEY, initial]]);
  return { stored, getItem: key => stored.has(key) ? stored.get(key) : null, setItem: (key, value) => stored.set(key, String(value)) };
}

function loadShared() {
  const sandbox = {};
  vm.createContext(sandbox);
  const file = path.join(__dirname, "../zoidium/shared/windows.js");
  vm.runInContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  return sandbox.ZoidiumSharedWindows;
}

function loadKit(storage) {
  const context = { console: { error() {} }, document: makeDocument(), innerWidth: 1280, innerHeight: 720,
    addEventListener() {}, removeEventListener() {}, localStorage: storage };
  context.document.head = new FakeElement("head");
  context.window = context;
  vm.createContext(context);
  for (const file of kitScripts()) vm.runInContext(readScript(file), context, { filename: file });
  return context.ZoidiumUI;
}

test("shared helpers save geometry over a stored array", () => {
  const Windows = loadShared();
  const storage = memoryStorage("[]");
  assert.equal(Array.isArray(Windows.readWindowGeometries(storage)), false);
  Windows.writeWindowGeometry(storage, "vhs-setup", { x: 10, y: 20 });
  assert.deepEqual(JSON.parse(storage.stored.get(KEY)), { "vhs-setup": { x: 10, y: 20 } });
});

test("UI kit windows save their geometry over a stored array", () => {
  const storage = memoryStorage("[]");
  const api = loadKit(storage);
  const win = api.openWindow({ id: "test:array", persistKey: "array-store", title: "Array", width: 400, height: 300 });
  win.setCollapsed(true);
  win.close();
  const saved = JSON.parse(storage.stored.get(KEY));
  assert.equal(Array.isArray(saved), false);
  assert.equal(saved["array-store"].width, 400);
});
