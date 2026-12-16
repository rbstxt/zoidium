"use strict";

// CM3 never unloads a project that another one replaces. Plugins that list live
// objects for their own cleanup must not keep the replaced project in memory.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { core } = require("./expressions-plus-harness.js");

async function collected(make, count = 10) {
  const projects = [];
  for (let index = 0; index < count; index += 1) projects.push(new WeakRef(await make()));
  for (let index = 0; index < 8; index += 1) {
    await new Promise(resolve => setImmediate(resolve));
    global.gc();
  }
  return projects.filter(reference => !reference.deref()).length;
}

const probes = {
  async "expresstext-plus"() {
    const render = require("../plugins/expresstext-plus/expresstext-render.js");
    const { state } = require("../plugins/expresstext-plus/expresstext-constants.js");
    const make = () => {
      const project = {}, text = { project };
      render.getSplitState(text);
      return { project, text };
    };
    const owned = make();
    assert.equal(await collected(() => make().project), 10);
    assert.equal(state.splitTexts.size, 1, "the open project's text stays listed");
    render.restoreExpressRendering(owned.text);
    assert.equal(state.splitTexts.size, 0);
  },
  async "layer-input"() {
    const LayerInput = require("../plugins/layer-input/layer-input.js");
    const observable = () => {
      const watchers = new Set();
      return { watchers, watch: callback => watchers.add(callback), unwatch: callback => watchers.delete(callback) };
    };
    class Shader { async load() {} update() {} updateFragmentShader() {} unload() {} }
    class VideoTrack {}
    LayerInput.activate({
      editor: {},
      PZ: { track: { video: VideoTrack }, effect: { shader: Shader }, property: { type: { LIST: 10 } }, ui: { objectTypes: { get: () => [] } } },
      document: { createElement: () => ({ remove() {} }), getElementById: () => null, head: { appendChild() {} } },
      window: { clearTimeout, setTimeout },
    });
    const make = async sources => {
      const project = { sequence: { videoTracks: [] } }, shader = new Shader();
      shader.type = 1;
      shader.parentProject = project;
      shader.customProperties = Object.assign(sources, { onObjectAdded: observable(), onObjectRemoved: observable() });
      await shader.load({});
      return { project, shader };
    };
    const source = () => ({ definition: { _zoidiumLayerSource: true, _zoidiumShaderLayerSource: true }, get: () => "" });
    const owned = await make([]);
    assert.equal(owned.shader.customProperties.onObjectAdded.watchers.size, 1);
    assert.equal(await collected(async () => (await make([])).project), 10, "a shader without a Layer Input");
    assert.equal(await collected(async () => (await make([source()])).project), 10, "a shader that reads a layer");
    LayerInput.deactivate();
    assert.equal(owned.shader.customProperties.onObjectAdded.watchers.size, 0, "turning the plugin off still releases the open project");
  },
  async "shader-plus"() {
    const { nativeHost } = require("./expressions-plus-harness.js");
    const { KINDS } = require("../plugins/shader-plus/kinds.js");
    const { installRuntime } = require("../plugins/shader-plus/runtime.js");
    const { forHost } = require("../plugins/core/shader-pipeline.js");
    const { PZ, THREE, patch } = nativeHost(), dispose = [];
    PZ.zoidium = {};
    const runtime = installRuntime({ PZ, THREE, patch, pipeline: forHost(PZ, patch), onDispose: fn => dispose.push(fn),
      curves: require("../plugins/material-plus/graph-curves.js"), doc: {}, editor: () => null, presetFont: () => null });
    const make = async kinds => {
      const project = { sequence: { properties: { rate: { get: () => 30 } } } }, effect = new PZ.effect.shader();
      Object.defineProperty(effect, "parentProject", { value: project });
      Object.defineProperty(effect, "parentLayer", { value: { project, properties: { resolution: { get: () => [320, 180] } } } });
      await effect.load({ type: 1, properties: { fragShader: "void main(){ gl_FragColor = vec4(1.0); }" },
        customProperties: kinds.map((kind, index) => ({ type: KINDS[kind].create(), properties: { name: "Value" + index } })) });
      effect.update(0);
      return { project, effect };
    };
    const owned = await make(["timeSample"]), { render } = owned.effect.pass;
    for (const kind of ["timeSample", "feedback", "curve", "palette", "path"]) {
      assert.equal(await collected(async () => (await make([kind])).project), 10, kind);
    }
    runtime.disposeAll();
    for (const fn of dispose.reverse()) fn();
    assert.notEqual(owned.effect.pass.render, render, "turning the plugin off still releases the open project");
    assert.equal(owned.effect._zoidiumFrameSampler, undefined);
  },
};

const requested = process.argv.indexOf("--retention-probe");
if (requested !== -1) {
  probes[process.argv[requested + 1]]().catch(error => { console.error(error); process.exitCode = 1; });
} else {
  for (const name of Object.keys(probes)) {
    test(name + " does not keep a replaced project in memory", { skip: name === "shader-plus" && !fs.existsSync(core) }, () => {
      const result = spawnSync(process.execPath, ["--expose-gc", path.resolve(__filename), "--retention-probe", name], { encoding: "utf8", timeout: 60000 });
      assert.equal(result.status, 0, result.stderr || result.stdout);
    });
  }
}
