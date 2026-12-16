"use strict";

// The same check as project-retention.test.js for the lists that plugins keep
// for their own cleanup. Every probe also turns the plugin off (or unloads the
// object) and checks that the open project is still cleaned up.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { collected, runProbes } = require("./project-retention-harness.js");

const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, String(name).replace(/^\.\//, "").split("?")[0]), "utf8");
const runAll = list => { for (const fn of list.reverse()) fn(); };

const probes = {
  async "easing-plus"() {
    const { createRequire, getAsset } = require("./easing-plus-bundle");
    const load = createRequire(getAsset, { root: "./plugins/easing-plus/" });
    function button(title) {
      const classes = new Set(["pz-tweens"]);
      return { title, dataset: {}, style: {}, children: [], attributes: {}, pz_set() {}, pz_update() {},
        classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
        getAttribute(name) { return this.attributes[name] ?? null; }, setAttribute(name, value) { this.attributes[name] = value; },
        removeAttribute(name) { delete this.attributes[name]; }, querySelector: () => null, querySelectorAll: () => [],
        addEventListener() {}, appendChild() {}, matches: () => false, closest: () => null };
    }
    const makeRow = project => {
      const interpolation = button("interpolation"), ease = button("easing");
      const row = { pz_object: { project }, pz_update() {}, interpolation, ease, dataset: {}, children: [interpolation, ease],
        querySelector: selector => /interpolation/.test(selector) ? interpolation : /easing/.test(selector) ? ease : null,
        querySelectorAll: selector => /interpolation/.test(selector) ? [interpolation] : /easing/.test(selector) ? [ease] : [interpolation, ease] };
      interpolation.parentNode = ease.parentNode = row;
      return row;
    };
    const controls = { createKeyframeControls: project => makeRow(project) };
    globalThis.window = { PZ: { ui: { controls } } };
    globalThis.document = { querySelectorAll: () => [], createElement: () => button("") };
    const state = {}, host = load("./easing-host.js")(state, { curves: load("./easing-curves.js") });
    host.installEaseButtonLabels();
    const make = () => { const project = {}; return { project, row: controls.createKeyframeControls(project) }; };
    const owned = make(), patched = owned.row.pz_update, set = owned.row.ease.pz_set;
    assert.ok(owned.row.__easingPlusPatchedRowUpdate, "the row is patched");
    assert.equal(await collected(() => make().project), 10);
    assert.equal(owned.row.pz_update, patched);
    host.uninstallEaseButtonLabels();
    assert.notEqual(owned.row.pz_update, patched, "turning the plugin off restores the rows of the open project");
    assert.notEqual(owned.row.ease.pz_set, set);
  },
};

runProbes(__filename, probes);
