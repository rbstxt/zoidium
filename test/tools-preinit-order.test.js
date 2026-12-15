"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { orderPreInitScripts } = require("../tools/build-plugin-bundles");

function config(lines) {
  return [
    "window.zoidiumConfig = {",
    "  assetVersion: 7,",
    "    preInitScripts: [",
    ...lines,
    "    ],",
    "};",
    "",
  ].join("\n");
}

test("an ordered pre-init list is returned unchanged", () => {
  const source = config(['      "./zoidium/debug-log.js",', '      "./plugins/core/a.js",', '      "./plugins/core/b.js"']);
  assert.equal(orderPreInitScripts(source, ["./plugins/core/a.js", "./plugins/core/b.js"]), source);
});

test("a missing core script is inserted in manifest order and bumps the asset version", () => {
  const source = config(['      "./zoidium/debug-log.js",', '      "./plugins/core/b.js"']);
  const next = orderPreInitScripts(source, ["./plugins/core/a.js", "./plugins/core/b.js"]);
  assert.match(next, /"\.\/zoidium\/debug-log\.js",\n {6}"\.\/plugins\/core\/a\.js",\n {6}"\.\/plugins\/core\/b\.js"\n {4}\],/);
  assert.match(next, /assetVersion: 8,/);
});

test("text quoted in a comment line never becomes a pre-init script", () => {
  const source = config([
    '      // keep "./plugins/core/old.js" out until the next release',
    '      "./plugins/core/b.js"',
  ]);
  const next = orderPreInitScripts(source, ["./plugins/core/a.js", "./plugins/core/b.js"]);
  assert.doesNotMatch(next, /^\s*"\.\/plugins\/core\/old\.js"/m);
  assert.match(next, /"\.\/plugins\/core\/a\.js",\n {6}\/\/ keep "\.\/plugins\/core\/old\.js" out until the next release\n {6}"\.\/plugins\/core\/b\.js"/);
});

test("a quoted path in a trailing comment does not count as a second entry", () => {
  const source = config(['      "./plugins/core/a.js", // replaces "./plugins/core/legacy.js"', '      "./plugins/core/c.js"']);
  const next = orderPreInitScripts(source, ["./plugins/core/a.js", "./plugins/core/b.js", "./plugins/core/c.js"]);
  assert.doesNotMatch(next, /^\s*"\.\/plugins\/core\/legacy\.js"/m);
  assert.match(next, /"\.\/plugins\/core\/a\.js",\n {6}"\.\/plugins\/core\/b\.js",\n {6}"\.\/plugins\/core\/c\.js"\n/);
});

test("comment lines above an entry move with it", () => {
  const source = config([
    '      "./plugins/core/b.js",',
    "      // a must run before the editor boots",
    '      "./plugins/core/a.js"',
  ]);
  const next = orderPreInitScripts(source, ["./plugins/core/a.js", "./plugins/core/b.js"]);
  assert.match(next, /\/\/ a must run before the editor boots\n {6}"\.\/plugins\/core\/a\.js",\n {6}"\.\/plugins\/core\/b\.js"/);
});

test("a script path containing a dollar sign is written literally", () => {
  const source = config(['      "./plugins/core/b.js"']);
  const next = orderPreInitScripts(source, ["./plugins/core/$&.js", "./plugins/core/b.js"]);
  assert.match(next, /"\.\/plugins\/core\/\$&\.js",/);
});
