"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "zoidium/plugin-manager-projects.js"), "utf8");

test("the user is told when a plugin that a project needs cannot be loaded", async () => {
  for (const [approved, loads, told] of [[true, false, 1], [true, true, 0], [false, false, 0]]) {
    const notes = [], state = { plugin: { id: "glow", name: "Glow", version: "1" }, enabled: false };
    const manager = { pluginStates: new Map([["glow", state]]), registryReady: Promise.resolve(),
      pluginIsEnabled: entry => entry.enabled, enablePlugin: async entry => { entry.enabled = loads; } };
    const context = { ZoidiumPluginManagerInternals: manager, PZ: {},
      ZoidiumUI: { confirm: async () => approved, notify: note => notes.push(note) } };
    context.window = context;
    vm.runInNewContext(source, context);
    const project = { _zoidiumPluginActivationPending: true };
    await manager.activateProjectPlugins(project, [{ id: "glow", name: "Glow", version: "1" }]);
    assert.equal(notes.length, told);
    if (told) assert.match(notes[0].message, /"Glow" could not be loaded/);
    assert.equal(project._zoidiumPluginActivationPending, null);
  }
});
