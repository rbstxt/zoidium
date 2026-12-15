"use strict";

// ZoidiumPluginApis.json.parseJsonClean promises a fallback instead of a
// throw. Deeply nested JSON that JSON.parse accepts overflowed the call
// stack in the recursive key cleaner, and a failed parse cleaned (mutated)
// the caller's own fallback object.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function loadJson() {
  const sandbox = {};
  vm.createContext(sandbox);
  const file = path.join(__dirname, "../zoidium/shared/json.js");
  vm.runInContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  return sandbox.ZoidiumSharedJson;
}

function nested(depth, inner) {
  return "[".repeat(depth) + inner + "]".repeat(depth);
}

test("deeply nested JSON is cleaned without overflowing the stack", () => {
  const Json = loadJson();
  const depth = 20000;
  const text = nested(depth, '{"__proto__":{"polluted":true},"keep":1}');
  let parsed;
  assert.doesNotThrow(() => { parsed = Json.parseJsonClean(text); });
  let inner = parsed;
  for (let level = 0; level < depth; level += 1) inner = inner[0];
  assert.deepEqual(Object.keys(inner), ["keep"]);
  assert.equal(({}).polluted, undefined);
});

test("cleanParsed walks deep values in place", () => {
  const Json = loadJson();
  const value = JSON.parse(nested(8000, '{"constructor":1,"a":{"prototype":2,"b":3}}'));
  assert.equal(Json.cleanParsed(value), value);
  let inner = value;
  for (let level = 0; level < 8000; level += 1) inner = inner[0];
  assert.deepEqual(JSON.parse(JSON.stringify(inner)), { a: { b: 3 } });
});

test("a failed parse returns the fallback untouched", () => {
  const Json = loadJson();
  const fallback = JSON.parse('{"constructor":"kept","x":2}');
  assert.equal(Json.parseJsonClean("{bad", fallback), fallback);
  assert.deepEqual(Object.keys(fallback), ["constructor", "x"]);
  assert.equal(Json.parseJsonClean(""), null);
  assert.equal(Json.parseJsonClean("{bad"), null);
});

test("shallow payloads are cleaned as before", () => {
  const Json = loadJson();
  const parsed = Json.parseJsonClean('{"__proto__":{"x":1},"items":[{"constructor":1,"ok":true}],"n":5}');
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)), { items: [{ ok: true }], n: 5 });
  assert.equal(Json.parseJsonClean("7"), 7);
  assert.equal(Json.parseJsonClean("null", "fallback"), null);
});
