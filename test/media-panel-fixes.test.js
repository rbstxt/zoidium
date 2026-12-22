"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

function setup() {
  const calls = [], created = [];
  let clipboardText = "";
  const history = {
    operation: null,
    startOperation() { this.operation = []; calls.push("start"); },
    finishOperation() { this.operation = null; calls.push("finish"); },
    pushCommand() { calls.push("command"); },
  };
  const prototype = {
    keydown() { throw new Error("native keydown must not run"); },
    deleteMedia(rows) { calls.push(["delete", rows.length]); },
  };
  function ProjectPanel() {}
  ProjectPanel.prototype = prototype;
  const PZ = {
    ui: {
      toolbar: {
        prototype: {
          shouldIgnoreKeydown(target, key) {
            const tag = target.tagName;
            return !("INPUT" !== tag && "SELECT" !== tag && "TEXTAREA" !== tag && !target.isContentEditable) ||
              "BUTTON" === tag && ("Enter" === key || " " === key);
          },
        },
      },
      media: { list: { project: ProjectPanel } },
    },
  };
  const navigator = {
    clipboard: {
      writeText(text) { clipboardText = text; },
      async readText() { return clipboardText; },
    },
  };
  vm.runInNewContext(fs.readFileSync("plugins/core/media-panel-fixes.js", "utf8"), { PZ, navigator });
  const project = { media: [] };
  const rows = [];
  const panel = Object.create(prototype);
  panel.editor = { project, history };
  panel.media = {
    createMedia({ address, data }) {
      created.push({ address, data });
      project.media.push(data);
      history.pushCommand();
    },
  };
  panel.el = { querySelectorAll: selector => (selector === ".selected" ? rows : []) };
  return {
    panel, calls, created, project, rows,
    setClipboard: text => { clipboardText = text; },
  };
}

test("Delete and Ctrl+X in media search do not touch the selected media", async () => {
  const f = setup();
  f.rows.push({ pz_object: { name: "photo.png" } });
  await f.panel.keydown({ key: "Delete", target: { tagName: "INPUT" }, stopPropagation() {} });
  await f.panel.keydown({ key: "x", ctrlKey: true, target: { tagName: "INPUT" }, stopPropagation() {} });
  assert.deepEqual(f.calls, []);
  assert.equal(f.rows.length, 1);
  await f.panel.keydown({ key: "Delete", target: { tagName: "DIV" }, stopPropagation() {} });
  assert.deepEqual(f.calls, ["start", ["delete", 1], "finish"]);
});

test("pasting project media creates each item inside one history operation", async () => {
  const f = setup();
  const data = [{ properties: { name: "first.png" } }, { properties: { name: "second.png" } }];
  f.setClipboard(JSON.stringify(data));
  await f.panel.keydown({ key: "v", ctrlKey: true, target: { tagName: "DIV" } });
  assert.deepEqual(JSON.parse(JSON.stringify(f.created)), [
    { address: [1, 0], data: data[0] },
    { address: [1, 1], data: data[1] },
  ]);
  assert.deepEqual(f.calls, ["start", "command", "command", "finish"]);
  assert.equal(f.project.media.length, 2);
});
