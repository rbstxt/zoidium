"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

function open(storage = new Map(), layout = "clipmaker") {
  class Viewport {
    editChanged() { this.renderMode = this.edit; }
    _render() { return "native"; }
  }
  const window = {
    PZ: { ui: { viewport: Viewport }, material: class {} },
    THREE: { ShaderMaterial: class { constructor(options) { Object.assign(this, options); } }, Color: class { setHex() {} } },
    document: {
      querySelector: () => ({ after() {} }),
      createElement: () => ({ style: {}, setAttribute() {}, add(option) { this.value ||= option.text; }, blur() {} }),
    },
    Option: class { constructor(text) { this.text = text; } },
    ZOIDIUM_LAYOUT: layout,
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  };
  vm.runInNewContext(fs.readFileSync("plugins/core/viewport-shading.js", "utf8"), { window });
  const v = new Viewport();
  v.edit = true;
  v.editChanged();
  v.editor = { playback: { currentFrame: 8 } };
  const material = new window.PZ.material();
  Object.assign(material, { properties: {}, threeObj: { addEventListener() {} }, update: assert.fail });
  v.layer = { parent: { start: 3 }, motionBlur: { update: assert.fail }, effects: [{ update: assert.fail }],
    objects: [{ material }], update(frame) {
      assert.equal(frame, 5);
      material.update();
      this.motionBlur.update();
      this.effects[0].update();
    } };
  return v;
}

test("shading persists per editor and leaves composite preview alone", () => {
  const storage = new Map(), v = open(storage);
  assert.equal(v._render(), "native");
  v.shadingSelect.value = "Solid";
  v.shadingSelect.onchange();
  assert.equal(open(storage).shadingSelect.value, "Solid");
  assert.equal(open(storage, "videoeditor").shadingSelect.value, "Rendered");
  v.edit = false;
  v.editChanged();
  assert.equal(v.shadingSelect.hidden, true);
  assert.equal(v._render(), "native");
});

test("a failed edit draw restores updates, shadow passes and the original draw method", () => {
  const v = open(), source = v.layer.objects[0].material.threeObj;
  v.shadingSelect.value = "Wireframe";
  v.camera = {};
  const direct = (eye, fog, geometry, material) => material;
  const shadows = () => "shadow pass";
  v.renderer = { renderBufferDirect: direct, shadowMap: { render: shadows }, getRenderTarget: () => null,
    render() {
      assert.equal(this.shadowMap.render([], v.scene, v.camera), undefined);
      assert.equal(this.shadowMap.render([], {}, {}), "shadow pass");
      const draw = () => this.renderBufferDirect(v.camera, null, {}, source, { layers: { mask: 1 }, isMesh: true });
      assert.equal(draw().wireframe, true);
      this.getRenderTarget = () => ({});
      assert.equal(draw(), source);
      throw Error("draw failed");
    } };
  assert.throws(() => v._render(), /draw failed/);
  assert.equal(v.renderer.renderBufferDirect, direct);
  assert.equal(v.renderer.shadowMap.render, shadows);
  v.layer.update = () => { throw Error("update failed"); };
  assert.throws(() => v._render(), /update failed/);
  for (const object of [v.layer.motionBlur, v.layer.effects[0], v.layer.objects[0].material]) assert.equal(object.update, assert.fail);
});
