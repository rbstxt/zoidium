"use strict";

// Camera+ focus tools: Set Once measures the distance from the camera to the
// target. When either position is not a number there is no distance, so no
// focus key or expression change is written and the user is told why.

const assert = require("node:assert/strict");
const test = require("node:test");

const harness = require("./camera-plus-harness.js");

const TYPE = "zoidium:camera-plus/camera";
const CONTROL_ID = "camera-plus/focus-tools";

function setup() {
  const ctx = harness.createContext();
  const notes = [];
  ctx.context.ui.notify = detail => notes.push(detail);
  const runtime = harness.loadRuntime();
  runtime.activate(ctx.context);
  const scene = new ctx.PZ.layer.scene();
  const cameraPlus = scene.push(ctx.registry.instantiate(TYPE));
  const sphere = new ctx.PZ.object3d();
  sphere.threeObj = new ctx.THREE.Object3D();
  sphere.properties.name.set("Sphere");
  scene.push(sphere);
  for (const object of [cameraPlus, sphere]) ctx.project.register(object.getAddress(), object);
  cameraPlus.threeObj.position.set(0, 0, 80);
  sphere.threeObj.position.set(0, 0, 0);
  globalThis.CM = ctx.editor;
  ctx.lastFocusProperty = cameraPlus.properties.depthOfField.focusTools;
  const spec = ctx.apis.propertyControls.registered.get(CONTROL_ID);
  spec.create(ctx.lastFocusProperty, { document: { createElement: () => ({ className: "", appendChild() {} }) } });
  const row = ctx.zoidiumUI.rows[ctx.zoidiumUI.rows.length - 1];
  row.buttons.find(button => button.title === "Focus Tools...").onClick();
  const win = ctx.zoidiumUI.windows[ctx.zoidiumUI.windows.length - 1];
  win.options.mount({ children: [], appendChild(child) { this.children.push(child); return child; } });
  const picker = ctx.zoidiumUI.lists[ctx.zoidiumUI.lists.length - 1];
  picker.options.onSelect(picker.options.items.find(item => item.title === "Sphere").id);
  return {
    ctx, notes, sphere, cameraPlus, win,
    done() { runtime.deactivate(); delete globalThis.CM; },
  };
}

test("Set Once writes nothing when the target position is not a number", () => {
  for (const value of [NaN, Infinity]) {
    const h = setup();
    try {
      h.sphere.threeObj.position.set(value, 0, 0);
      h.ctx.editor.log.length = 0;
      h.win.options.footer[1].onClick();
      assert.deepEqual(h.ctx.editor.log, [], "no history operation, key or expression change for " + value);
      assert.equal(h.notes.length, 1);
      assert.match(h.notes[0].message, /not a number/);
    } finally {
      h.done();
    }
  }
});

test("Set Once writes nothing when the camera position is not a number", () => {
  const h = setup();
  try {
    h.cameraPlus.threeObj.position.set(0, NaN, 80);
    h.ctx.editor.log.length = 0;
    h.win.options.footer[1].onClick();
    assert.deepEqual(h.ctx.editor.log, []);
  } finally {
    h.done();
  }
});

test("Set Once still writes a finite distance", () => {
  const h = setup();
  try {
    h.ctx.editor.log.length = 0;
    h.win.options.footer[1].onClick();
    const value = h.ctx.editor.log.find(entry => entry[0] === "setValue");
    assert.ok(value, "value written");
    assert.equal(value[3], 80);
    assert.deepEqual(h.notes, []);
  } finally {
    h.done();
  }
});
