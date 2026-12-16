"use strict";

// Geometry+ and Text+ objects on the real CM3 classes, without a project:
// repeated unload, reload after unload, and incomplete saved data.

require("./migrate-test-apis.js").ensureMainRealmApis();
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const skip = !fs.existsSync(path.join(
  process.env.ZOIDIUM_RESOURCE_DIR || path.join(__dirname, "../.zoidium-resources"), "three.r91.min.js",
)) && "the CM3 resource cache is not staged";
const plain = value => JSON.parse(JSON.stringify(value));

function withClasses(name, run) {
  const plugin = require(`../plugins/${name}/${name}.js`);
  const { PZ, THREE } = require("./helpers/editor-identity-host.cjs").host(), entries = [];
  plugin.activate({ PZ, window: { THREE }, object3d: {
    registerClass(entry) { entries.push(entry); return () => {}; } } });
  try {
    assert.ok(entries.length > 0);
    for (const entry of entries) run(entry, data => {
      const object = entry.factory();
      object.load(data);
      // The native material loads shader files, which Node cannot fetch.
      object.material?.loading?.catch(() => {});
      return object;
    });
  } finally { plugin.deactivate(); }
}

for (const name of ["geometry-plus", "text-plus"]) {
  test(`${name} objects save the same data after repeated unload and reload`, { skip }, () => {
    withClasses(name, (entry, create) => {
      const object = create(), saved = plain(object);
      object.update(0);
      assert.deepEqual(plain(object), saved, `${entry.name}: an update writes no saved data`);
      object.unload();
      assert.doesNotThrow(() => object.unload(), entry.name);
      assert.deepEqual(plain(object), saved, `${entry.name}: Undo reads the data after the unload`);
      const reloaded = create(saved);
      reloaded.update(0);
      assert.deepEqual(plain(reloaded), saved, entry.name);
      reloaded.unload();
    });
  });

  test(`${name} objects load incomplete saved data as defaults`, { skip }, () => {
    withClasses(name, (entry, create) => {
      const expected = plain(create());
      for (const data of [null, {}, { properties: {} }, { properties: null }, { unknown: 1 }]) {
        const object = create(data);
        assert.deepEqual(plain(object), expected, `${entry.name} ${JSON.stringify(data)}`);
        assert.doesNotThrow(() => object.update(0), entry.name);
        object.unload();
      }
    });
  });

  test(`${name} objects accept updates at unusual times without a project`, { skip }, () => {
    withClasses(name, (entry, create) => {
      const object = create(), saved = plain(object);
      for (const time of [-1, 1e9, 0.5, NaN, undefined, 0]) {
        assert.doesNotThrow(() => object.update(time), `${entry.name} at ${time}`);
        assert.ok(object.threeObj.position.toArray().every(Number.isFinite), `${entry.name} at ${time}`);
      }
      assert.deepEqual(plain(object), saved);
      object.unload();
    });
  });
}
