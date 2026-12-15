"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const effectSource = fs.readFileSync(
  path.join(__dirname, "../plugins/smart-motion-blur-lite/effect.js"),
  "utf8",
);

// A deleted ZSMB keeps receiving prepare calls from layers that still hold it.
// Its parentProject getter throws, so the sequence fallback must not follow it.
function loadEffect({ parentProject, tryGetParentOfType } = {}) {
  const calls = [];
  class Vector2 { constructor(x = 1, y = 1) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; return this; } }
  class ProjectType {}
  const sandbox = {
    console,
    THREE: { Vector2, ShaderMaterial: class { dispose() {} }, ShaderPass: class {}, NoBlending: 0 },
    properties: { load() {} },
    _zoidiumGetAsset: () => "",
    PZ: { property: { type: { NUMBER: 0, OPTION: 10 } }, project: ProjectType },
    ZoidiumPluginApis: { defineFrameSampler() {} },
    prepare(frame, context) { calls.push({ frame, context }); return "prepared"; },
    load() { return "loaded"; },
    unload() { return "unloaded"; },
  };
  if (typeof parentProject === "function") Object.defineProperty(sandbox, "parentProject", { get: parentProject });
  else sandbox.parentProject = parentProject;
  if (tryGetParentOfType) sandbox.tryGetParentOfType = tryGetParentOfType;
  vm.createContext(sandbox);
  new vm.Script(effectSource, { filename: "smart-motion-blur-lite/effect.js" }).runInContext(sandbox);
  return { effect: sandbox, calls, ProjectType };
}

test("a deleted ZSMB skips prepare instead of following its throwing parentProject", () => {
  const { effect, calls } = loadEffect({ parentProject() { throw new TypeError("Cannot read properties of null"); } });
  assert.doesNotThrow(() => effect.prepare(4, {}));
  assert.doesNotThrow(() => effect.prepare(4, undefined));
  assert.equal(calls.length, 0);
});

test("a detached ZSMB without a project skips prepare", () => {
  for (const parentProject of [null, undefined, {}]) {
    const { effect, calls } = loadEffect({ parentProject });
    assert.equal(effect.prepare(2, {}), undefined);
    assert.equal(calls.length, 0);
  }
});

test("ZSMB keeps the sequence the host already provided", () => {
  const { effect, calls } = loadEffect({ parentProject() { throw new TypeError("deleted"); } });
  const context = { sequence: { id: "host" } };
  assert.equal(effect.prepare(3, context), "prepared");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].context, context);
});

test("ZSMB restores the omitted sequence from its project", () => {
  const sequence = { id: "project" };
  const { effect, calls } = loadEffect({ parentProject: { sequence } });
  assert.equal(effect.prepare(5, { compositor: 1 }), "prepared");
  assert.equal(calls[0].frame, 5);
  assert.equal(calls[0].context.sequence, sequence);
  assert.equal(calls[0].context.compositor, 1);
});

test("ZSMB looks up its project by type when the host offers it", () => {
  const sequence = { id: "typed" };
  let asked = null;
  const { effect, calls, ProjectType } = loadEffect({
    parentProject() { throw new Error("must not be read"); },
    tryGetParentOfType(type) { asked = type; return { sequence }; },
  });
  effect.prepare(1, {});
  assert.equal(asked, ProjectType);
  assert.equal(calls[0].context.sequence, sequence);
});

test("an unloaded ZSMB is not prepared until it loads again", () => {
  const sequence = { id: "project" };
  const { effect, calls } = loadEffect({ parentProject: { sequence } });
  assert.equal(effect.unload(), "unloaded");
  assert.equal(effect.prepare(0, { sequence }), undefined);
  assert.equal(effect.prepare(0, {}), undefined);
  assert.equal(calls.length, 0);
  assert.equal(effect.load(), "loaded");
  effect.prepare(0, {});
  assert.equal(calls.length, 1);
});
