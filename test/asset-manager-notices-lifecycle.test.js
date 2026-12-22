"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { FakeElement } = require("./fake-dom.js");
const { installNotices } = require("../plugins/asset-manager/assets-notices.js");

test("asset notices cancel pending save and project timers on disable", () => {
  const host = new FakeElement("window"), timers = new Map(), subscribers = new Set(); let next = 0;
  host.setTimeout = fn => { const id = ++next; timers.set(id, fn); return id; };
  host.clearTimeout = id => timers.delete(id);
  const registry = { subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn); }, snapshot: () => ({ items: [] }) };
  const editor = { project: {} }, session = { window: host, editor, registry: () => registry, notify() {}, openWindow() {} };
  for (let i = 0; i < 15; i++) {
    const dispose = installNotices(session);
    host.dispatch("zoidium:project-saved", {});
    editor.project = {}; for (const fn of subscribers) fn();
    assert.equal(timers.size, 2);
    dispose();
    assert.equal(timers.size, 0); assert.equal(subscribers.size, 0);
    assert.equal(host.listeners["zoidium:project-saved"].length, 0);
  }
});

test("a project already open when Assets starts reports its problems after loading settles", () => {
  const host = new FakeElement("window"), timers = new Map(), notices = []; let next = 0;
  host.setTimeout = (fn, ms) => { assert.equal(ms, 2500); const id = ++next; timers.set(id, fn); return id; };
  host.clearTimeout = id => timers.delete(id);
  const snapshot = { items: [{ id: "a", name: "missing.mp4", status: "missing", usages: [] }] };
  const registry = { subscribe() { return () => {}; }, snapshot: () => snapshot };
  const editor = { project: {} };
  const session = { window: host, editor, registry: () => registry,
    notify: (detail) => notices.push(detail), openWindow() {} };
  const dispose = installNotices(session);
  try {
    assert.equal(timers.size, 1);
    const [id, run] = [...timers][0];
    timers.delete(id);
    run();
    assert.equal(notices.length, 1);
    assert.match(notices[0].title, /missing or failed/);
  } finally { dispose(); }
  assert.equal(timers.size, 0);
});

test("asset notices tolerate a missing or detached editor", () => {
  const host = new FakeElement("window"), timers = new Map(); let next = 0;
  host.setTimeout = fn => { const id = ++next; timers.set(id, fn); return id; };
  host.clearTimeout = id => timers.delete(id);
  const registry = { subscribe() { return () => {}; }, snapshot: () => ({ items: [] }) };
  for (const editor of [null, { get project() { throw new TypeError("detached project"); } }]) {
    const session = { window: host, editor, registry: () => registry, notify() {}, openWindow() {} };
    let dispose = null;
    assert.doesNotThrow(() => { dispose = installNotices(session); });
    assert.doesNotThrow(() => host.dispatch("zoidium:project-saved", {}));
    dispose();
    assert.equal(timers.size, 0);
  }
});
