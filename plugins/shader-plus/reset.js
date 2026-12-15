"use strict";
const { T } = require("./kinds.js");
const copy = value => JSON.parse(JSON.stringify(value));
// Preset custom properties can omit type.value and store their initial
// values only in keyframes[0].value (dynamic) or value (static). Keep that
// first loaded value outside the saved property JSON so Reset can find it.
const initialDefaults = new WeakMap();
function isShaderCustomProperty(PZ, property) {
  let node = property?.parent;
  for (let depth = 0; node && depth < 16; depth += 1, node = node.parent) {
    if (node instanceof PZ.objectList && node.parent instanceof PZ.effect.shader && node.parent.customProperties === node) return true;
  }
  return false;
}
function captureDefault(PZ, property) {
  if (initialDefaults.has(property) || property?.objects) return;
  if (!isShaderCustomProperty(PZ, property)) return;
  const value = property.keyframes ? property.keyframes[0]?.value : property.value;
  if (value !== undefined) initialDefaults.set(property, copy(value));
}
function defaultFor(property, override) {
  const d = property.definition || {}, shaderDefault = d.zoidiumShader?.default;
  if (shaderDefault !== undefined && shaderDefault !== null) return shaderDefault;
  if (override !== undefined) return override;
  if (d.value !== undefined && d.value !== null) return d.value;
  if (Object.prototype.hasOwnProperty.call(d, "value")) return d.value;
  return initialDefaults.has(property) ? initialDefaults.get(property) : undefined;
}
function resetLeaf(ops, property, value) {
  const address = property.getAddress();
  if (property.expression) ops.setExpression({ property: address, expression: null });
  if (property.keyframes) {
    if (property.animated) {
      for (let index = property.keyframes.length - 1; index > 0; index--) ops.deleteKeyframe({ property: address, frame: property.keyframes[index].frame });
      ops.setAnimated({ property: address, animated: false });
    }
    if (property.keyframes.length) ops.moveKeyframe({ property: address, oldFrame: property.keyframes[0].frame, newFrame: 0 });
  }
  if (value !== undefined) ops.setValue({ property: address, frame: 0, value: property.definition.type === T.OPTION ? String(value) : copy(value) });
  else ops.setValue({ property: address, frame: 0, value });
}
function resetShaderProperty(ops, property, override, fallback) {
  const value = defaultFor(property, override);
  if (property.objects) {
    if (property.expression) ops.setExpression({ property: property.getAddress(), expression: null });
    property.objects.forEach((child, index) => resetShaderProperty(ops, child, Array.isArray(value) ? value[index] : undefined, fallback));
    return;
  }
  if (typeof value === "function" && fallback) return fallback.call(ops, property);
  resetLeaf(ops, property, value);
}
function resetProperty(ops, property, value) { resetShaderProperty(ops, property, value, null); }
function installReset({ context, patch }) {
  const { PZ, editor: CM } = context;
  for (const prototype of [PZ.property.dynamic.keyframes?.prototype, PZ.property.static?.prototype]) {
    if (prototype && typeof prototype.load === "function") patch(prototype, "load", original => function () {
      const result = original.apply(this, arguments);
      captureDefault(PZ, this);
      return result;
    });
  }
  patch(PZ.ui.properties.prototype, "reset", original => function (property) {
    if (!isShaderCustomProperty(PZ, property)) return original.apply(this, arguments);
    resetShaderProperty(this, property, undefined, original);
  });
  const shaderProperties = list => list instanceof PZ.propertyList && list.parent instanceof PZ.effect.shader && list.parent.properties === list;
  patch(PZ.ui.properties.prototype, "resetAll", original => function (list) {
    if (!shaderProperties(list)) return original.apply(this, arguments);
    for (const property of list) if (property !== list.fragShader) this.reset(property);
  });
  function resetCustom(effect, ops = new PZ.ui.properties(CM)) {
    if (CM.history.operation !== null) return false;
    CM.history.startOperation();
    try {
      for (const property of effect.customProperties) resetProperty(ops, property);
      CM.history.finishOperation();
    } catch (error) {
      for (const command of CM.history.operation.slice().reverse()) command.execute();
      CM.history.discardOperation(); throw error;
    }
    CM.project.ui?.onChanged?.update(); CM.mainViewport?.requestRender?.();
    return true;
  }
  patch(PZ.ui.edit.prototype, "generateItemCommands", original => function (row, list) {
    const result = original.apply(this, arguments);
    if (list instanceof PZ.objectList && list.parent instanceof PZ.effect.shader && list.parent.customProperties === list && !this.options.hideAllListItemButtons) {
      const button = this.generateButton("reset");
      button.title = "Reset custom properties to defaults"; button.setAttribute("aria-label", button.title);
      button.onclick = event => { event.stopPropagation(); resetCustom(list.parent, this.propertyOps); };
      row.children[1].prepend(button);
    }
    return result;
  });
  return { resetCustom };
}
module.exports = { installReset, resetProperty };
