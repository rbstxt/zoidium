"use strict";

// ZoidiumPluginApis.props.readVector and readColor: JSON saves a NaN
// component as null, so a project reopened after a broken value holds
// [1, null, 3]. Number(null) is 0, so that component read as 0 instead of
// falling back like the NaN it came from. Blank strings and booleans are
// missing values in the same way.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function loadProps() {
  const sandbox = {};
  vm.createContext(sandbox);
  const file = path.join(__dirname, "../zoidium/shared/props.js");
  vm.runInContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  return sandbox.ZoidiumSharedProps;
}

const prop = value => ({ get: () => value });
const plain = value => JSON.parse(JSON.stringify(value));

test("a null component falls back like the NaN JSON saved it from", () => {
  const Props = loadProps();
  const saved = JSON.parse(JSON.stringify([1, NaN, 3]));
  assert.deepEqual(saved, [1, null, 3]);
  assert.deepEqual(plain(Props.readVector(prop(saved), 0, [10, 20, 30])), [1, 20, 3]);
  assert.deepEqual(plain(Props.readColor(prop([0.5, null, 0.25]), 0, [0.1, 0.2, 0.3])), [0.5, 0.2, 0.25]);
});

test("blank strings and booleans are missing components", () => {
  const Props = loadProps();
  assert.deepEqual(plain(Props.readVector(prop(["", " ", true]), 0, [7, 8, 9])), [7, 8, 9]);
  assert.deepEqual(plain(Props.readColor(prop([false, "", null]), 0, [0.1, 0.2, 0.3])), [0.1, 0.2, 0.3]);
});

test("numbers, numeric strings and zero still read as before", () => {
  const Props = loadProps();
  assert.deepEqual(plain(Props.readVector(prop([0, "2.5", -4]), 0, [1, 1, 1])), [0, 2.5, -4]);
  assert.deepEqual(plain(Props.readColor(prop([0, 0, 0, 1]), 0, [1, 1, 1])), [0, 0, 0]);
  assert.deepEqual(plain(Props.readVector(prop([1, "abc", Infinity]), 0, [5, 6, 7])), [1, 6, 7]);
});
