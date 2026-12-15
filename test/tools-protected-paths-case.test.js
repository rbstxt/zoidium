"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  assertFetchedResourcePath,
  isProtectedResourcePath,
} = require("../tools/runtime-resources-paths");
const { discoverHtmlReferences } = require("../tools/runtime-resources-discovery");

test("protected stage paths match regardless of letter case", () => {
  for (const value of ["Plugins/core/manifest.json", "INDEX.HTML", "Zoidium/runtime-config.js", "_Headers", "Package.json", "Fonts/a.woff2"]) {
    assert.equal(isProtectedResourcePath(value), true, value);
    assert.throws(() => assertFetchedResourcePath(value), /collides/, value);
  }
});

test("CM3 paths that only share a prefix with a protected name stay allowed", () => {
  for (const value of ["fonts.png", "Fonts.png", "assets/plugins/a.png", "pluginsx/a.js", "core-1.0.102.js"]) {
    assert.equal(isProtectedResourcePath(value), false, value);
  }
});

test("a CM3 page cannot reference a case variant of a Zoidium-owned file", () => {
  const html = '<script src="ZOIDIUM/runtime-loader.js"></script>';
  assert.throws(
    () => discoverHtmlReferences(html, "https://panzoid.com/legacy/gen3/clipmaker.html"),
    /collides with a Zoidium-owned path/
  );
});
