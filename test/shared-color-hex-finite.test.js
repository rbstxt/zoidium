"use strict";

// ZoidiumPluginApis.color.rgbToHex with a channel that is not a number (a
// broken color expression) must still return a valid "#rrggbb" string; it
// returned text such as "#NaN0000", which a color input rejects.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function loadColor() {
  const sandbox = {};
  vm.createContext(sandbox);
  const file = path.join(__dirname, "../zoidium/shared/color.js");
  vm.runInContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  return sandbox.ZoidiumSharedColor;
}

test("a channel that is not a number writes 00", () => {
  const Color = loadColor();
  assert.equal(Color.rgbToHex([NaN, 0, 1]), "#0000ff");
  assert.equal(Color.rgbToHex([1, undefined, "x"]), "#ff0000");
  assert.equal(Color.rgbToHex([{}, 1, 1]), "#00ffff");
});

test("every result is a valid hex color", () => {
  const Color = loadColor();
  for (const rgb of [[NaN, NaN, NaN], [Infinity, -Infinity, 0.5], [null, 0.2, 0.4], [1, 0, 0]]) {
    assert.match(Color.rgbToHex(rgb), /^#[0-9a-f]{6}$/, JSON.stringify(rgb));
  }
  assert.equal(Color.rgbToHex([Infinity, -Infinity, 0.5]), "#ff0080");
});
