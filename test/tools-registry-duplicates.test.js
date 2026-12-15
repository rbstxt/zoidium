"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { validateUniqueRegistryEntries } = require("../tools/validate-plugin-manifests");

const entry = (id, manifest) => ({ id, manifest, bundle: `./plugins/${id}/bundle.json`, integrity: "sha256-" + "A".repeat(43) + "=" });

test("distinct registry entries pass", () => {
  assert.doesNotThrow(() => validateUniqueRegistryEntries({
    plugins: [entry("alpha", "./plugins/alpha/manifest.json?v=1"), entry("beta", "./plugins/beta/manifest.json?v=3")],
  }));
});

test("two registry entries with one id are rejected", () => {
  assert.throws(() => validateUniqueRegistryEntries({
    plugins: [entry("alpha", "./plugins/alpha/manifest.json?v=1"), entry("alpha", "./plugins/alpha-copy/manifest.json?v=1")],
  }), /Duplicate registry plugin id: alpha/);
});

test("two registry entries for one manifest are rejected even with different queries", () => {
  assert.throws(() => validateUniqueRegistryEntries({
    plugins: [entry("alpha", "./plugins/alpha/manifest.json?v=1"), entry("beta", "plugins/alpha/manifest.json?v=2")],
  }), /Duplicate registry manifest: plugins[\\/]alpha[\\/]manifest\.json/);
});

test("the shipped registry has no duplicate entries", () => {
  const registry = require("../plugins/registry.json");
  assert.doesNotThrow(() => validateUniqueRegistryEntries(registry));
});
