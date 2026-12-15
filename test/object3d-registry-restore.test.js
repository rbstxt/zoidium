"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

async function restoreProbe(edit) {
  class Object3d {
    constructor() {
      this.properties = { name: { set() {} }, add(name) { this[name] = { load() {} }; } };
    }
    load() {}
    unload() {}
  }
  Object3d.create = () => new Object3d();
  let fail;
  class Shape extends Object3d {
    load() { return new Promise((_resolve, reject) => { fail = reject; }); }
  }
  class List extends Array {
    push(object) { object.parent = this; return super.push(object); }
    splice(start, count, ...objects) {
      for (const object of objects) object.parent = this;
      return super.splice(start, count, ...objects);
    }
  }
  const context = vm.createContext({ console: { error() {} }, CM: { project: null },
    PZ: { zoidium: { define(name, api) { this[name] = api; } }, object3d: Object3d, property: { type: { TEXT: 10 } } },
    ZoidiumPluginApis: { props: { cloneJson: value => JSON.parse(JSON.stringify(value)) } },
  });
  vm.runInContext(fs.readFileSync(require.resolve("../plugins/core/object3d-registry.js"), "utf8"), context);
  const api = context.PZ.zoidium.object3d;
  const objects = new List();
  const before = new Object3d(), after = new Object3d();
  objects.push(before);
  const missing = context.PZ.object3d.create("zoidium:test/shape");
  objects.push(missing);
  missing.load({ type: "zoidium:test/shape", value: 7 });
  objects.push(after);
  api.registerClass({ type: "zoidium:test/shape", factory: () => new Shape() });
  const restoring = api.restoreMissing("test");
  for (let i = 0; i < 4 && !fail; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof fail, "function");
  edit(objects);
  fail(new Error("asset failed"));
  await restoring;
  return { api, objects, after };
}

test("a failed restore replaces its own object even after the list changed during loading", async () => {
  // The user deletes the object above while the replacement loads.
  const { objects, after } = await restoreProbe(objects => objects.splice(0, 1));
  assert.equal(objects.length, 2);
  assert.equal(objects[0]._zoidiumMissingObject, true);
  assert.deepEqual(objects[0].toJSON(), { type: "zoidium:test/shape", value: 7 });
  assert.equal(objects[1], after, "the object below the failed restore stays in place");
});

test("a failed restore of an object deleted during loading does not put it back", async () => {
  const { api, objects, after } = await restoreProbe(objects => objects.splice(1, 1));
  assert.equal(objects.length, 2);
  assert.equal(objects[1], after);
  assert.equal(api.getTrackedObjects().some(object => object._zoidiumMissingObject), false);
});
