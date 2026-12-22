"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const create = require("../plugins/layer-input/layer-input-render.js");
const createHost = require("../plugins/layer-input/layer-input-host.js");
test("selected rendering skips bypassed children and groups", () => {
  class Group { constructor(objects) { this.objects = objects; this.enabled = true; } }
  const PZ = { effect: { group: Group }, zoidium: { effectBypass: { bypassed: e => e.zoidiumBypassed } } };
  const render = create({ PZ }, {}); let draws = 0;
  const effect = off => ({ zoidiumBypassed: off, pass: { enabled: true, render() { draws++; } } });
  render.renderSelectedEffects({}, [new Group([effect(true), effect(false)]), Object.assign(new Group([effect(false)]), { zoidiumBypassed: true })], 1, 1, "effects");
  assert.equal(draws, 1);
});

test("disabled or bypassed custom shaders skip Layer Input source capture", () => {
  let resolved = 0;
  const state = { PZ: { zoidium: { effectBypass: { bypassed: s => s.bypassed } } } };
  const host = createHost(state, {
    resolveShaderSource() { resolved += 1; return { texture: {} }; },
  });
  const prop = { definition: { name: "LayerTex", _zoidiumShaderLayerSource: true }, properties: { name: { get: () => "LayerTex" } } };
  const shader = { customProperties: [prop], pass: { enabled: false, uniforms: { LayerTex: { type: "t", value: null } } }, bypassed: false };
  host.updateShaderInputUniforms(shader, 5);
  assert.equal(resolved, 0, "disabled pass does not capture source track");
  shader.pass.enabled = true;
  shader.bypassed = true;
  host.updateShaderInputUniforms(shader, 5);
  assert.equal(resolved, 0, "bypassed shader does not capture source track");
  shader.bypassed = false;
  host.updateShaderInputUniforms(shader, 5);
  assert.equal(resolved, 1, "enabled active shader resolves source track");
});

test("Layer Input Displacement Map records local frame on update for temporal sampling", () => {
  const src = fs.readFileSync(require.resolve("../plugins/layer-input/layer-input-displacement-effect.js"), "utf8");
  const effect = {
    properties: {
      addAll(defs) {
        for (const [k, d] of Object.entries(defs)) {
          const val = d.group ? d.objects.map(o => o.value) : d.value;
          this[k] = { get: () => val, value: val };
        }
      },
    },
    pass: {
      enabled: true,
      uniforms: {
        uvTransform: { value: { set() {} } },
        uDisplacement: { value: { set() {} } },
        vDisplacement: { value: { set() {} } },
        offset: { value: { set() {} } },
        amount: { value: 0.1 },
        wrapMode: { value: 2 },
      },
    },
  };
  const PZ = { property: { type: { OPTION: 0, LIST: 1, ASSET: 2, NUMBER: 3, VECTOR2: 4, VECTOR3: 5 } }, asset: { type: { IMAGE: 1 } } };
  new Function("PZ", src).call(effect, PZ);
  effect.update(42);
  assert.equal(effect._zoidiumLocalFrame, 42);
});
