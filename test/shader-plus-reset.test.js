"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm");
const { nativeHost, cache } = require("./expressions-plus-harness");
const { KINDS, ORDER } = require("../plugins/shader-plus/kinds");
const { installReset } = require("../plugins/shader-plus/reset");
const copy = value => JSON.parse(JSON.stringify(value));
function host() {
  const native = nativeHost(), { PZ, context } = native;
  try { vm.runInContext(fs.readFileSync(cache + "/ui-1.0.72.js", "utf8"), context); }
  catch (error) { if (error.message !== "Image is not defined") throw error; }
  const root = new PZ.object(), effect = Object.create(PZ.effect.shader.prototype);
  root.children = [effect]; effect.parent = root;
  effect.customProperties = new PZ.objectList(effect, PZ.property); effect.children = [effect.customProperties];
  const editor = { project: { addressLookup: address => address.reduce((node, key) => node.children ? node.children[key] : node[key], root), ui: { onChanged: { update() {} } } }, onProjectChanged: new PZ.observable() };
  editor.history = new PZ.ui.history(editor); editor.history.projectChanged();
  const api = installReset({ context: { PZ, editor }, patch: native.patch });
  return { PZ, effect, editor, api };
}
for (const kind of ORDER) test(kind + " resets defaults and clears animation and expressions in one reversible operation", () => {
  const { PZ, effect, editor, api } = host(), definition = KINDS[kind].create();
  const p = PZ.property.create(definition); effect.customProperties.push(p); p.load();
  function change(q) {
    if (q.objects) return q.objects.forEach(change);
    if (q.keyframes) {
      q.animated = true; q.keyframes[0].value = 9; q.keyframes[0].frame = 3;
      q.addKeyframe(new PZ.keyframe(13, 12)); q.expression = new PZ.expression("17");
    } else q.set("changed");
  }
  change(p);
  const expected = p.objects ? Array.from(p.objects, q => q.definition.value) : definition.value;
  const before = JSON.stringify(p);
  assert.equal(api.resetCustom(effect), true);
  assert.equal(editor.history.undoStack.length, 1);
  assert.deepEqual(copy(p.get(23)), copy(kind === "staticDropdown" ? String(expected) : expected));
  function cleared(q) { assert.equal(!!q.expression, false); if (q.objects) q.objects.forEach(cleared); else if (q.keyframes) { assert.equal(q.animated, false); assert.equal(q.keyframes.length, 1); assert.equal(q.keyframes[0].frame, 0); } }
  cleared(p);
  const after = JSON.stringify(p);
  editor.history.undo(); assert.equal(JSON.stringify(p), before);
  editor.history.redo(); assert.equal(JSON.stringify(p), after);
  const saved = copy(p), reopened = PZ.property.create(saved.type); reopened.load(saved);
  assert.equal(JSON.stringify(reopened), after);
  const duplicate = PZ.property.create(saved.type); duplicate.load(saved); assert.equal(JSON.stringify(duplicate), after);
});
test("an explicit Shader+ Default overrides the definition value, including zero and vectors", () => {
  const { PZ, effect, editor, api } = host();
  for (const kind of ["slider", "checkbox", "point", "color4", "gradient", "text", "staticDropdown"]) {
    const definition = KINDS[kind].create();
    definition.zoidiumShader.default = definition.group ? [0, 0, 0, 0].slice(0, definition.objects.length) : definition.type === 7 ? "saved default" : 0;
    const p = PZ.property.create(definition); effect.customProperties.push(p); p.load();
  }
  const before = JSON.stringify(effect.customProperties);
  api.resetCustom(effect);
  for (const p of effect.customProperties) assert.deepEqual(copy(p.get(30)), copy(p.definition.type === 6 ? String(p.definition.zoidiumShader.default) : p.definition.zoidiumShader.default));
  editor.history.undo(); assert.equal(JSON.stringify(effect.customProperties), before);
});
test("only the Shader Properties list excludes fragment source from native resetAll", () => {
  const { PZ, editor } = host();
  const shader = Object.create(PZ.effect.shader.prototype);
  shader.properties = new PZ.propertyList({ name: { type: 7, value: "Shader" }, fragShader: { type: 11, value: "default" }, enabled: { type: 0, value: 1 } }, shader);
  shader.properties.load();
  const ops = new PZ.ui.properties(editor), reset = []; ops.reset = p => reset.push(p);
  ops.resetAll(shader.properties);
  assert.deepEqual(reset, [shader.properties.name, shader.properties.enabled]);
  reset.length = 0;
  const other = new PZ.propertyList({ fragShader: { type: 11, value: "other" } }, new PZ.object()); other.load();
  ops.resetAll(other); assert.deepEqual(reset, [other.fragShader]);
});
function loadPresetProperty(PZ, effect, data) {
  const property = PZ.property.create(copy(data.type));
  effect.customProperties.push(property);
  property.load(copy(data));
  return property;
}
function constantExpression(PZ, source, result) {
  const expression = new PZ.expression(source);
  expression.evaluate = () => result;
  return expression;
}
function changeNumber(PZ, property) {
  property.animated = true; property.keyframes[0].value = 9; property.keyframes[0].frame = 3;
  property.addKeyframe(new PZ.keyframe(13, 12)); property.expression = constantExpression(PZ, "17", 17);
}
function resetOne(PZ, editor, property) {
  editor.history.startOperation();
  new PZ.ui.properties(editor).reset(property);
  editor.history.finishOperation();
}
test("preset number properties without a type default reset from their loaded keyframe value in one step", () => {
  const { PZ, effect, editor } = host();
  const property = loadPresetProperty(PZ, effect, {
    type: { custom: true, dynamic: true, type: 0 }, properties: { name: "Type" }, animated: false,
    keyframes: [{ value: 4, frame: 0, tween: 1, controlPoints: [[-10, 0], [10, 0]] }],
  });
  assert.equal(property.definition.value, undefined);
  changeNumber(PZ, property);
  const before = JSON.stringify(property);
  resetOne(PZ, editor, property);
  assert.equal(!!property.expression, false); assert.equal(property.get(23), 4);
  assert.equal(property.animated, false); assert.equal(property.keyframes.length, 1);
  assert.equal(property.keyframes[0].frame, 0); assert.equal(property.keyframes[0].value, 4);
  assert.equal(Object.prototype.hasOwnProperty.call(property.definition, "value"), false);
  assert.equal(editor.history.undoStack.length, 1);
  const after = JSON.stringify(property);
  editor.history.undo(); assert.equal(JSON.stringify(property), before);
  editor.history.redo(); assert.equal(JSON.stringify(property), after);
});
test("preset static option and toggle properties reset from value and keyframes defaults", () => {
  const optionHost = host();
  const option = loadPresetProperty(optionHost.PZ, optionHost.effect, {
    type: { custom: true, type: 6, items: "Off;On" }, properties: { name: "Mode" }, value: "1",
  });
  option.set("0");
  resetOne(optionHost.PZ, optionHost.editor, option);
  assert.equal(option.get(0), "1");
  assert.equal(optionHost.editor.history.undoStack.length, 1);
  optionHost.editor.history.undo(); assert.equal(option.get(0), "0");
  optionHost.editor.history.redo(); assert.equal(option.get(0), "1");
  const toggleHost = host();
  const toggle = loadPresetProperty(toggleHost.PZ, toggleHost.effect, {
    type: { custom: true, dynamic: true, type: 0 }, properties: { name: "Enabled" }, animated: false,
    keyframes: [{ value: 1, frame: 0, tween: 0 }],
  });
  toggle.animated = true; toggle.keyframes[0].value = 0;
  resetOne(toggleHost.PZ, toggleHost.editor, toggle);
  assert.equal(toggle.get(0), 1); assert.equal(toggle.animated, false);
  assert.equal(toggle.keyframes.length, 1); assert.equal(toggle.keyframes[0].frame, 0);
  assert.equal(toggleHost.editor.history.undoStack.length, 1);
  toggleHost.editor.history.undo(); assert.equal(toggle.keyframes[0].value, 0);
  toggleHost.editor.history.redo(); assert.equal(toggle.keyframes[0].value, 1);
});
test("preset vector and color properties reset every component and clear group expressions", () => {
  const { PZ, effect, editor } = host();
  const vector = loadPresetProperty(PZ, effect, {
    type: { custom: true, group: true, dynamic: true, type: 1, objects: [
      { dynamic: true, name: "X", type: 0 }, { dynamic: true, name: "Y", type: 0 },
    ] },
    properties: { name: "Offset" },
    objects: [
      { animated: false, keyframes: [{ value: 2, frame: 0, tween: 1 }] },
      { animated: false, keyframes: [{ value: 3, frame: 0, tween: 1 }] },
    ],
  });
  const color = loadPresetProperty(PZ, effect, {
    type: { custom: true, group: true, dynamic: true, type: 4, objects: [
      { dynamic: true, name: "R", type: 0, value: .1 }, { dynamic: true, name: "G", type: 0, value: .2 }, { dynamic: true, name: "B", type: 0, value: .3 },
    ] },
    properties: { name: "Tint" },
    objects: [.1, .2, .3].map(value => ({ animated: false, keyframes: [{ value, frame: 0, tween: 1 }] })),
  });
  vector.expression = constantExpression(PZ, "[9, 9]", [9, 9]);
  for (const [index, child] of [...vector.objects].entries()) { child.animated = true; child.addKeyframe(new PZ.keyframe(index + 5, 12)); child.expression = constantExpression(PZ, String(index + 5), index + 5); }
  for (const child of color.objects) { child.animated = true; child.keyframes[0].value = .9; child.addKeyframe(new PZ.keyframe(.8, 12)); child.expression = constantExpression(PZ, ".9", .9); }
  resetOne(PZ, editor, vector);
  assert.equal(!!vector.expression, false); assert.deepEqual(copy(vector.get(0)), [2, 3]);
  for (const child of vector.objects) { assert.equal(!!child.expression, false); assert.equal(child.animated, false); assert.equal(child.keyframes.length, 1); assert.equal(child.keyframes[0].frame, 0); }
  resetOne(PZ, editor, color);
  assert.deepEqual(copy(color.get(0)), [.1, .2, .3]);
  for (const child of color.objects) { assert.equal(!!child.expression, false); assert.equal(child.animated, false); assert.equal(child.keyframes.length, 1); }
});
test("Reset custom properties restores loaded preset values for all kinds with one undo and no JSON changes", () => {
  const { PZ, effect, editor, api } = host();
  const properties = [
    loadPresetProperty(PZ, effect, {
      type: { custom: true, dynamic: true, type: 0 }, properties: { name: "Amount" }, animated: false,
      keyframes: [{ value: 100, frame: 0, tween: 1 }],
    }),
    loadPresetProperty(PZ, effect, {
      type: { custom: true, type: 6, items: "Off;On" }, properties: { name: "Mode" }, value: "1",
    }),
    loadPresetProperty(PZ, effect, {
      type: { custom: true, group: true, dynamic: true, type: 1, objects: [
        { dynamic: true, name: "X", type: 0 }, { dynamic: true, name: "Y", type: 0 },
      ] },
      properties: { name: "Position" },
      objects: [
        { animated: false, keyframes: [{ value: 4, frame: 0, tween: 1 }] },
        { animated: false, keyframes: [{ value: 5, frame: 0, tween: 1 }] },
      ],
    }),
  ];
  const saved = JSON.stringify(effect.customProperties);
  const reopened = host(), copies = JSON.parse(saved).map(data => loadPresetProperty(reopened.PZ, reopened.effect, data));
  assert.equal(JSON.stringify(reopened.effect.customProperties), saved);
  assert.equal(copies.length, properties.length);
  properties[0].animated = true; properties[0].keyframes[0].value = 1; properties[0].addKeyframe(new PZ.keyframe(7, 12)); properties[0].expression = constantExpression(PZ, "3", 3);
  properties[1].set("0");
  properties[2].objects[0].keyframes[0].value = 7; properties[2].objects[1].animated = true; properties[2].objects[1].expression = constantExpression(PZ, "8", 8);
  const before = JSON.stringify(effect.customProperties);
  assert.equal(api.resetCustom(effect), true);
  assert.equal(editor.history.undoStack.length, 1);
  assert.equal(!!properties[0].expression, false);
  assert.equal(properties[2].objects[1].expression, null);
  assert.deepEqual(copy(properties[2].get(0)), [4, 5]);
  assert.equal(properties[1].get(0), "1");
  assert.equal(properties[0].get(23), 100);
  assert.equal(JSON.stringify(effect.customProperties), saved);
  editor.history.undo(); assert.equal(JSON.stringify(effect.customProperties), before);
  editor.history.redo(); assert.equal(JSON.stringify(effect.customProperties), saved);
});
test("vector-level expressions and component animations restore together on Undo", () => {
  const { PZ, effect, editor, api } = host(), definition = KINDS.color4.create();
  definition.zoidiumShader.default = [.1, .2, .3, .4];
  const p = PZ.property.create(definition); effect.customProperties.push(p); p.load();
  for (const child of p.objects) { child.animated = true; child.addKeyframe(new PZ.keyframe(.8, 12)); }
  p.expression = new PZ.expression("[.9,.8,.7,.6]");
  const before = JSON.stringify(p); api.resetCustom(effect);
  assert.equal(!!p.expression, false); assert.deepEqual(copy(p.get(15)), definition.zoidiumShader.default);
  editor.history.undo(); assert.equal(JSON.stringify(p), before);
  editor.history.redo(); assert.deepEqual(copy(p.get(15)), definition.zoidiumShader.default);
});
