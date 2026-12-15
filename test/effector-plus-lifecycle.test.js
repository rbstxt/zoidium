"use strict";

// Edge cases of the Effector+ compatibility layer that the plugin manager can
// reach: odd type values from saved projects, other plugins sharing the legacy
// type table or wrapping the factory, and the host's deactivate/dispose order.

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const runtimePath = path.resolve(__dirname, "../plugins/effector-plus/effector-runtime.js");

function loadRuntime() {
  delete require.cache[require.resolve(runtimePath)];
  return require(runtimePath);
}

function createPZ() {
  const calls = [];
  const original = function create(type) {
    calls.push({ self: this, args: Array.from(arguments) });
    return { created: type };
  };
  return { object3d: { create: original }, original, calls };
}

function lifecycle() {
  const callbacks = [];
  return {
    onDispose(fn) { callbacks.push(fn); },
    dispose() { for (const fn of callbacks.splice(0)) fn(); },
    get size() { return callbacks.length; },
  };
}

test("a mapped type is created with the receiver the host used", () => {
  const PZ = createPZ();
  const runtime = loadRuntime();
  runtime.activate({ PZ });
  PZ.object3d.create(8);
  assert.equal(PZ.calls[0].self, PZ.object3d);
  assert.deepEqual(PZ.calls[0].args, ["zoidium:repeater/warp"]);
  runtime.deactivate();
});

test("values that are not the numbers 7, 8 or 9 reach the host factory unchanged", () => {
  const PZ = createPZ();
  const runtime = loadRuntime();
  runtime.activate({ PZ });
  for (const type of ["7", "8", 7.5, 6, 10, -7, NaN, Infinity, null, undefined, "toString", "constructor"]) {
    PZ.calls.length = 0;
    PZ.object3d.create(type);
    assert.equal(PZ.calls.length, 1, String(type));
    assert.ok(Object.is(PZ.calls[0].args[0], type), String(type));
  }
  runtime.deactivate();
});

test("claims of other plugins in the shared table are kept on activation and release", () => {
  const PZ = createPZ();
  PZ.zoidium = { legacyObject3dTypes: new Map([[10, "trapcode-suite"], [13, "optical-flares"]]) };
  const runtime = loadRuntime();
  runtime.activate({ PZ });
  assert.deepEqual(Array.from(PZ.zoidium.legacyObject3dTypes),
    [[10, "trapcode-suite"], [13, "optical-flares"], [7, "effector-plus"], [8, "effector-plus"], [9, "effector-plus"]]);
  runtime.deactivate();
  assert.deepEqual(Array.from(PZ.zoidium.legacyObject3dTypes), [[10, "trapcode-suite"], [13, "optical-flares"]]);
});

test("a conflicting claim leaves the shared table as it was", () => {
  const PZ = createPZ();
  PZ.zoidium = { legacyObject3dTypes: new Map([[9, "another-pack"]]) };
  const runtime = loadRuntime();
  assert.throws(() => runtime.activate({ PZ }), /9 \(another-pack\)/);
  assert.deepEqual(Array.from(PZ.zoidium.legacyObject3dTypes), [[9, "another-pack"]]);
  assert.equal(PZ.object3d.create, PZ.original);
  runtime.deactivate();
  assert.deepEqual(Array.from(PZ.zoidium.legacyObject3dTypes), [[9, "another-pack"]]);
});

test("activation succeeds once the conflicting claim is released", () => {
  const PZ = createPZ();
  PZ.zoidium = { legacyObject3dTypes: new Map([[7, "another-pack"]]) };
  const runtime = loadRuntime();
  assert.throws(() => runtime.activate({ PZ }));
  PZ.zoidium.legacyObject3dTypes.delete(7);
  runtime.activate({ PZ });
  assert.deepEqual(PZ.object3d.create(7), { created: "zoidium:repeater/twist" });
  runtime.deactivate();
  assert.equal(PZ.object3d.create, PZ.original);
});

test("a wrapper installed later by another plugin is kept on deactivation and mapping stops", () => {
  const PZ = createPZ();
  const runtime = loadRuntime();
  runtime.activate({ PZ });
  const below = PZ.object3d.create;
  const above = function (type) { return below.call(this, type); };
  PZ.object3d.create = above;
  runtime.deactivate();
  assert.equal(PZ.object3d.create, above, "the other plugin's wrapper stays in place");
  assert.deepEqual(PZ.object3d.create(7), { created: 7 }, "the inactive mapping passes through");
  assert.equal(PZ.zoidium.legacyObject3dTypes.size, 0);
  runtime.activate({ PZ });
  assert.deepEqual(PZ.object3d.create(7), { created: "zoidium:repeater/twist" });
  runtime.deactivate();
  assert.equal(PZ.object3d.create, above);
});

test("a host without the CM3 factory is reported and left untouched", () => {
  for (const context of [undefined, null, {}, { PZ: {} }, { PZ: { object3d: {} } }, { PZ: { object3d: { create: 3 } } }]) {
    const host = lifecycle();
    const runtime = loadRuntime();
    const withLifecycle = context ? Object.assign({ lifecycle: host }, context) : context;
    assert.throws(() => runtime.activate(withLifecycle), /needs PZ\.object3d\.create/);
    assert.equal(context?.PZ?.zoidium, undefined, "no claim table is created");
    runtime.deactivate();
  }
});

test("the host's deactivate and lifecycle dispose can run in either order", () => {
  for (const order of [["deactivate", "dispose"], ["dispose", "deactivate"]]) {
    const PZ = createPZ();
    const host = lifecycle();
    const runtime = loadRuntime();
    runtime.activate({ PZ, lifecycle: host });
    assert.equal(host.size, 1);
    for (const step of order) step === "deactivate" ? runtime.deactivate() : host.dispose();
    assert.equal(PZ.object3d.create, PZ.original, order.join(" then "));
    assert.equal(PZ.zoidium.legacyObject3dTypes.size, 0);
    runtime.activate({ PZ, lifecycle: lifecycle() });
    assert.deepEqual(PZ.object3d.create(9), { created: "zoidium:repeater/voronoi-fracture" });
    runtime.deactivate();
  }
});

test("a second activation while active neither wraps twice nor claims twice", () => {
  const PZ = createPZ();
  const runtime = loadRuntime();
  runtime.activate({ PZ });
  const first = PZ.object3d.create;
  runtime.activate({ PZ });
  assert.equal(PZ.object3d.create, first);
  runtime.deactivate();
  assert.equal(PZ.object3d.create, PZ.original);
});
