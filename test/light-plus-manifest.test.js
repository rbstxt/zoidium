"use strict";

// Light+ is a manifest-only object pack: it replaces the native "Light" entry
// of the 3D object picker with one entry that offers each CM3 light kind. These
// checks need no CM3 resources, so they run where the native round-trip cannot.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const manifestPath = path.resolve(__dirname, "../plugins/light-plus/manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const entry = manifest.objectTypes && manifest.objectTypes[0];

test("Light+ is one object picker entry that replaces the native Light entry", () => {
  assert.equal(manifest.kind, "object");
  assert.equal(manifest.modules, undefined, "no runtime code to activate or dispose");
  assert.equal(manifest.objectTypes.length, 1);
  assert.equal(entry.target, "object3d");
  assert.equal(entry.type, 3);
  assert.deepEqual(entry.replace, { name: "Light", type: 3 });
  assert.equal(entry.hidelist, undefined, "the variant chooser always opens");
});

test("each CM3 light kind is offered once, in the native order", () => {
  assert.deepEqual(entry.list.map((item) => [item.name, item.type, item.data.objectType]), [
    ["Spot light", 3, 1],
    ["Point light", 3, 2],
    ["Directional light", 3, 3],
    ["Hemisphere light", 3, 4],
  ]);
});

test("positioned lights start at one finite, static position and the hemisphere light has none", () => {
  for (const item of entry.list) {
    const position = item.data.properties && item.data.properties.position;
    if (item.data.objectType === 4) {
      assert.equal(position, undefined, item.name);
      continue;
    }
    assert.equal(position.animated, false, item.name);
    assert.equal(position.keyframes.length, 1, item.name);
    const [key] = position.keyframes;
    assert.equal(key.frame, 0, item.name);
    assert.equal(key.value.length, 3, item.name);
    assert.ok(key.value.every(Number.isFinite), item.name);
  }
});

test("variant data survives a JSON round trip unchanged", () => {
  for (const item of entry.list) {
    assert.deepEqual(JSON.parse(JSON.stringify(item.data)), item.data, item.name);
  }
});

test("every variant passes the plugin manager's object entry checks", () => {
  // Mirrors validateManifest in zoidium/plugin-manager-assets.js.
  assert.ok(entry.name);
  assert.ok(Array.isArray(entry.list) && entry.list.length > 0);
  for (const item of entry.list) {
    assert.ok(item.name, "variant name");
    assert.equal(typeof item.type, "number", item.name);
    assert.ok(item.data && typeof item.data === "object", item.name);
  }
  assert.equal(typeof entry.replace.name, "string");
  assert.equal(typeof entry.replace.type, "number");
});
