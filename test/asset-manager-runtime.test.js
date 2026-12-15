"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");
const { FakeElement } = require("./fake-dom.js");
const runtime = require("../plugins/asset-manager/assets-runtime.js");

function fixture() {
  const doc = new FakeElement("document");
  doc.createElement = (tag) => new FakeElement(tag);
  doc.getElementById = () => null;
  doc.querySelector = () => null;
  doc.head = new FakeElement("head");
  const host = { document: doc, ZoidiumUI: { openWindow() {}, notify() {} } };
  const disposers = [];
  const context = {
    window: host,
    document: doc,
    editor: { project: {} },
    PZ: null,
    getAsset(type, url) {
      if (type === "text" && url.endsWith(".css")) return ".zam {}";
      throw new Error("unexpected asset " + url);
    },
    apis: { modules: {
      createRequire() {
        return (name) => require(path.join(__dirname, "../plugins/asset-manager/", name.replace(/^\.\//, "")));
      },
    } },
    lifecycle: { onDispose(fn) { disposers.push(fn); return fn; } },
    ui: {
      sidePanel() {
        const tab = new FakeElement("div"), body = new FakeElement("div");
        return { tab, body, remove() { tab.removed = true; body.removed = true; } };
      },
      controls: { buttonRow: () => ({ element: new FakeElement("div") }) },
    },
  };
  runtime.activate(context);
  return { host, doc, disposers };
}

test("disabling Assets removes only its own panel API and stylesheet", () => {
  const first = fixture();
  const own = first.host.ZoidiumAssetsPanel;
  assert.ok(own);
  const replacement = { open() {} };
  first.host.ZoidiumAssetsPanel = replacement;
  for (const dispose of first.disposers.reverse()) dispose();
  assert.equal(first.host.ZoidiumAssetsPanel, replacement);
  assert.equal(first.doc.head.children.length, 0, "the stylesheet is removed");

  const second = fixture();
  assert.ok(second.host.ZoidiumAssetsPanel);
  for (const dispose of second.disposers.reverse()) dispose();
  assert.equal(second.host.ZoidiumAssetsPanel, undefined);
});
