"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const LayerInput = require("../plugins/layer-input/layer-input");
const { state: shared } = require("../plugins/layer-input/layer-input-state");

function makeContext({ material, ui = {}, compositor } = {}) {
  const styles = [];
  const document = {
    activeElement: null,
    createElement() {
      const style = { id: "", textContent: "", removed: false, remove() { this.removed = true; } };
      styles.push(style);
      return style;
    },
    getElementById: () => null,
    head: { appendChild() {} },
  };
  const PZ = {
    property: { type: { LIST: 10, ASSET: 30, NUMBER: 0 } },
    asset: { type: { IMAGE: 1 } },
    ui,
  };
  if (material) PZ.material = material;
  if (compositor) PZ.compositor = compositor;
  return {
    styles,
    context: {
      editor: { project: {} },
      PZ,
      document,
      window: { setTimeout, clearTimeout },
    },
  };
}

test("a failed Layer Input activation cleans up and can be retried", () => {
  const { context, styles } = makeContext();
  assert.throws(() => LayerInput.activate(context), TypeError);
  assert.equal(shared.active, false);
  assert.equal(context.PZ.layerInput, undefined);
  assert.equal(shared.style, null);
  assert.equal(shared.installation.active, false);
  assert.equal(styles.length, 1);
  assert.equal(styles[0].removed, true);

  context.PZ.ui.objectTypes = { get: () => [] };
  const api = LayerInput.activate(context);
  assert.ok(api);
  assert.equal(shared.active, true);
  assert.equal(context.PZ.layerInput, api);
  assert.equal(shared.style, styles[1]);
  LayerInput.deactivate();
  assert.equal(shared.active, false);
  assert.equal(context.PZ.layerInput, undefined);
  assert.equal(styles[1].removed, true);
});

test("Layer Input restores the material factory registration when disabled", () => {
  const previous = function PreviousLayerSource() {};
  const withPrevious = makeContext({ material: { fnList: { layersource: previous } }, ui: { objectTypes: { get: () => [] } } });
  LayerInput.activate(withPrevious.context);
  assert.notEqual(withPrevious.context.PZ.material.fnList.layersource, previous);
  LayerInput.deactivate();
  assert.equal(withPrevious.context.PZ.material.fnList.layersource, previous);

  const withoutPrevious = makeContext({ material: { fnList: {} }, ui: { objectTypes: { get: () => [] } } });
  LayerInput.activate(withoutPrevious.context);
  assert.equal(Object.prototype.hasOwnProperty.call(withoutPrevious.context.PZ.material.fnList, "layersource"), true);
  LayerInput.deactivate();
  assert.equal(Object.prototype.hasOwnProperty.call(withoutPrevious.context.PZ.material.fnList, "layersource"), false);
});

test("Layer Input restores host patches when a runtime capture fails to unload", () => {
  class Compositor {
    renderSequence() {}
    renderEffects() {}
    unload() {}
  }
  const { context, styles } = makeContext({
    ui: { objectTypes: { get: () => [] } },
    compositor: Compositor,
  });
  LayerInput.activate(context);
  const renderSequence = Compositor.prototype.renderSequence;
  const root = {};
  root.__zoidiumLayerInputRuntime = {
    root,
    cache: new Map(),
    inProgress: new Set(),
    targetPool: new Map(),
    captures: [{}],
    copyPass: null,
  };
  shared.runtimes.add(root);
  shared.originalUnload = () => { throw new Error("unload failed"); };
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.doesNotThrow(() => LayerInput.deactivate());
  } finally {
    console.error = originalError;
  }
  assert.equal(shared.active, false);
  assert.equal(shared.originalUnload, null);
  assert.equal(shared.runtimes.has(root), false);
  assert.notEqual(Compositor.prototype.renderSequence, renderSequence);
  assert.equal(Compositor.prototype.renderSequence.name, "renderSequence");
  assert.equal(styles[0].removed, true);
});
