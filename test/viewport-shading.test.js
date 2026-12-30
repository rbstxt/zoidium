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
    THREE: {
      ShaderMaterial: class { constructor(options) { Object.assign(this, options); } },
      Color: class { setHex() {} },
      RenderPass: class {
        constructor(scene, camera) {
          this.scene = scene;
          this.camera = camera;
        }
        render(renderer, target) {
          this.envMap?.render(renderer);
          this.motionBlur?.render(renderer);
          return renderer.drawPass(this, target);
        }
      },
    },
    document: {
      querySelector: () => ({ after() {} }),
      createElement: () => ({ style: {}, hidden: false, setAttribute() {}, add(option) { this.value ||= option.text; }, blur() {} }),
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
  v.window = window;
  return v;
}

test("shading persists per editor and stays available outside edit mode", () => {
  const storage = new Map(), v = open(storage);
  assert.equal(v._render(), "native");
  v.shadingSelect.value = "Solid";
  v.shadingSelect.onchange();
  assert.equal(open(storage).shadingSelect.value, "Solid");
  assert.equal(open(storage, "videoeditor").shadingSelect.value, "Rendered");
  v.edit = false;
  v.editChanged();
  assert.equal(v.shadingSelect.hidden, false);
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

test("composite scene passes use the project camera and preview materials only on the viewport renderer", () => {
  const v = open(), source = v.layer.objects[0].material.threeObj;
  v.shadingSelect.value = "Solid";
  const camera = { projectCamera: true }, scene = { scene: true }, target = { target: true };
  function makeRenderer() {
    const renderer = {
      target,
      renderBufferDirect(eye, fog, geometry, material) { return { eye, material }; },
      shadowMap: { render() { return "shadow pass"; } },
      getRenderTarget() { return this.target; },
      drawPass(pass) {
        if (this.__zoidiumViewportShading) assert.equal(this.shadowMap.render([], pass.scene, pass.camera), undefined);
        return this.renderBufferDirect(pass.camera, null, {}, source, { layers: { mask: 1 }, isMesh: true });
      },
    };
    return renderer;
  }
  const renderer = makeRenderer();
  v.renderer = renderer;
  v.editChanged();
  const pass = new v.window.THREE.RenderPass(scene, camera);
  let envMapDraws = 0, velocityDraws = 0;
  pass.envMap = { render() { envMapDraws += 1; } };
  pass.motionBlur = { render() { velocityDraws += 1; } };
  const shaded = pass.render(renderer, target);
  assert.equal(envMapDraws, 0, "reflection capture is scene post work");
  assert.equal(velocityDraws, 0, "velocity generation is scene post work");
  pass.envMap.render();
  pass.motionBlur.render();
  assert.equal(envMapDraws + velocityDraws, 2, "the original passes are restored");
  assert.equal(shaded.eye, camera, "the pass camera is the project camera");
  assert.notEqual(shaded.material, source);
  assert.equal(shaded.material.wireframe, false);

  v.shadingSelect.value = "Wireframe";
  assert.equal(pass.render(renderer, target).material.wireframe, true);

  renderer.target = { other: true };
  assert.equal(pass.render(renderer, target).material, source, "nested offscreen targets keep original materials");

  const exportRenderer = makeRenderer();
  assert.equal(pass.render(exportRenderer, target).material, source, "renderers without viewport shading stay rendered");
});
