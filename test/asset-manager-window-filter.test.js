"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { FakeElement } = require("./fake-dom.js");
const { createAssetsWindow } = require("../plugins/asset-manager/assets-window.js");

class Element extends FakeElement {
  append(...nodes) { nodes.forEach((node) => this.appendChild(node)); }
  scrollIntoView() {}
}

test("selecting an imported asset once does not reset the user's filter later", async () => {
  const previousNode = global.Node, previousCSS = global.CSS;
  global.Node = Element;
  global.CSS = { escape: (value) => value };
  try {
    const doc = new Element("document");
    doc.createElement = (tag) => new Element(tag);
    doc.body = new Element("body");
    const subscribers = new Set();
    let snapshot = { items: [{ id: "a", name: "A", kind: "image", source: "file", status: "ready", usages: [] }] };
    const registry = {
      subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn); },
      snapshot: () => snapshot,
      capabilities: () => ({}),
      import() {
        snapshot = { items: [
          snapshot.items[0],
          { id: "b", name: "B", kind: "image", source: "file", status: "ready", usages: [{}] },
        ] };
        for (const fn of subscribers) fn(snapshot);
        return Promise.resolve({ items: [{ id: "b", created: true }], errors: [] });
      },
    };
    let mountedBody = null;
    const session = {
      document: doc,
      context: { ui: { getWindow: () => null, openWindow(options) {
        const body = new Element("div");
        mountedBody = body;
        options.mount(body, {});
        return { close() {}, reveal() {} };
      } } },
      kit: { confirm: async () => true, notify() {}, openMenu: () => ({ close() {} }),
        controls: { note: () => ({ element: new Element("div") }) } },
      registry: () => registry,
      notify() {},
      icon: () => null,
      window: {},
      editor: {},
    };
    createAssetsWindow(session).open();
    const root = mountedBody.children[0];
    root.dispatch("drop", { dataTransfer: { types: ["Files"], files: [{}] },
      preventDefault() {}, stopPropagation() {} });
    await Promise.resolve();
    await Promise.resolve();
    const filter = findByClass(root, "zam-filter");
    assert.ok(filter);
    filter.value = "unused";
    filter.dispatch("change");
    assert.equal(filter.value, "unused");
    snapshot = { items: snapshot.items };
    for (const fn of subscribers) fn(snapshot);
    assert.equal(filter.value, "unused", "a later snapshot keeps the chosen filter");
  } finally {
    global.Node = previousNode;
    global.CSS = previousCSS;
  }
});

function findByClass(node, className) {
  if (node.classList?.contains(className)) return node;
  for (const child of node.children || []) {
    const found = findByClass(child, className);
    if (found) return found;
  }
  return null;
}
