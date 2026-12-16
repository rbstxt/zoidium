"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const loaderSource = fs.readFileSync(path.join(__dirname, "..", "zoidium", "runtime-loader.js"), "utf8");

class Element {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.style = {}; this.dataset = {}; }
  appendChild(child) { this.children.push(child); return child; }
  click() {}
  remove() {}
}

// Startup fails in initTool(), so the bootstrap failure box offers its own
// debug log download without the full debug journal.
async function failedBootstrap(href, error) {
  let box = null;
  const blobs = [];
  const document = {
    baseURI: "https://zoidium.example/",
    readyState: "complete",
    documentElement: { dataset: {} },
    head: { appendChild(element) {
      context.CM = {};
      context.initTool = async () => { throw error; };
      element.onload();
    } },
    body: { appendChild(element) { if (element.tagName === "PRE") box = element; } },
    addEventListener() {},
    createElement: (tag) => new Element(tag),
  };
  const context = {
    URL: Object.assign(function (value, base) { return new URL(value, base); }, {
      createObjectURL(blob) { blobs.push(blob); return "blob:debug"; },
      revokeObjectURL() {},
    }),
    Blob,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options && options.detail; } },
    ZOIDIUM_RUNTIME: {},
    ZOIDIUM_RUNTIME_PROFILES: { layouts: { clipmaker: { editorGlobal: "CM", entryScript: "./clipmaker.js" } } },
    localStorage: { getItem: () => null },
    location: { href },
    navigator: { userAgent: "test", platform: "test" },
    console: { error() {} },
    dispatchEvent() {},
    setTimeout() {},
    document,
  };
  context.window = context;
  vm.runInNewContext(loaderSource, context);
  await new Promise(setImmediate);
  assert.ok(box, "the failure box is shown");
  const button = box.children[0].children[0];
  button.onclick();
  await new Promise(setImmediate);
  assert.equal(blobs.length, 1);
  return JSON.parse(await blobs[0].text());
}

test("the bootstrap debug log redacts secrets in the page address, error message and stack", async () => {
  const error = new Error("Could not fetch https://cdn.example/a.js?api_key=KEY1 for /Users/alice/project");
  error.stack = "Error: Authorization: Bearer TOKEN2\n    at /Users/alice/zoidium/runtime-loader.js:1:1";
  const log = await failedBootstrap(
    "https://zoidium.example/?token=TOKEN3&layout=cm#access_token=TOKEN4&state=ok",
    error,
  );
  const text = JSON.stringify(log);
  for (const secret of ["KEY1", "TOKEN2", "TOKEN3", "TOKEN4", "alice"]) {
    assert.equal(text.includes(secret), false, `${secret} is redacted`);
  }
  assert.equal(log.runtime.location,
    "https://zoidium.example/?token=[redacted]&layout=cm#access_token=[redacted]&state=ok");
  assert.match(log.error.message, /api_key=\[redacted\] for \/Users\/\[redacted\]\/project$/);
});

test("the bootstrap debug log redacts Linux paths, spaced user names, escaped Windows paths and JSON secrets", async () => {
  const error = new Error('{"password":"SECRET_PW"} at /Users/John Smith/app and C:\\\\Users\\\\Jane Doe\\\\app and /home/linus/app');
  const log = await failedBootstrap("https://zoidium.example/", error);
  const text = JSON.stringify(log);
  for (const secret of ["SECRET_PW", "John", "Smith", "Jane", "Doe", "linus"]) {
    assert.equal(text.includes(secret), false, `${secret} is redacted`);
  }
});
