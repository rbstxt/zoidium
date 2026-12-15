"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const { host, fixture, editorFor } = require("./helpers/editor-identity-host.cjs");

function setup() {
  const context = host(), { PZ } = context;
  vm.runInContext(fs.readFileSync("plugins/core/property-history.js", "utf8"), context);
  const { project, layer } = fixture(context), editor = editorFor(PZ, project);
  const group = layer.properties.position;
  for (const [i, property] of Array.from(group.objects).entries()) {
    property.animated = true;
    property.keyframes.push(new PZ.keyframe(10 + i, 24 + i, 1));
  }
  return { ...context, project, editor, group, ops: new PZ.ui.properties(editor) };
}
function roundTrip(s, work) {
  const before = JSON.stringify(s.project);
  s.editor.history.startOperation(); work(); s.editor.history.finishOperation();
  const after = JSON.stringify(s.project);
  assert.notEqual(after, before);
  assert.equal(s.editor.history.undoStack.length, 1);
  s.editor.history.undo(); assert.equal(JSON.stringify(s.project), before);
  s.editor.history.redo(); assert.equal(JSON.stringify(s.project), after);
}
for (const group of [false, true]) for (const expression of [false, true]) {
  test(`native value history restores stored ${group ? "group" : "scalar"} values with expression=${expression}`, () => {
    const s = setup(), p = group ? s.group : s.group.objects[0];
    if (expression) p.expression = new s.PZ.expression(group ? "[100,200,300]" : "100");
    roundTrip(s, () => s.ops.setValue({ property: p.getAddress(), frame: 12, value: group ? [20,30,40] : 20 }));
  });
}
test("live previews retain an independent stored value before the first write", () => {
  const s = setup(), p = s.group;
  const oldValue = s.PZ.ui.properties.getStoredValue(p, 12);
  roundTrip(s, () => {
    p.set([20,30,40], 12); p.set([30,40,50], 12);
    s.ops.setValue({ property: p.getAddress(), frame: 12, value: [40,50,60], oldValue });
  });
});
test("native startEdit still creates one undoable key between existing keys", () => {
  const s = setup(), p = s.group.objects[0];
  roundTrip(s, () => { s.ops.startEdit(p, 12); s.ops.setValue({ property: p.getAddress(), frame: 12, value: 20 }); });
  assert.equal(p.keyframes.length, 3);
});
test("a derived property undoes and redoes through the values its getter reports", () => {
  const s = setup(), source = s.group.objects[0], derived = s.group.objects[1];
  // The second property shows ten times the first one and stores nothing.
  derived.zoidiumDerived = true;
  derived.get = frame => source.get(frame) * 10;
  derived.set = (value, frame) => source.set(value / 10, frame);
  const edit = value => {
    s.editor.history.startOperation();
    const oldValue = derived.get(24);
    derived.set(value, 24);
    s.ops.setValue({ property: derived.getAddress(), frame: 24, oldValue });
    s.editor.history.finishOperation();
  };
  const before = source.get(24);
  edit(500);
  s.editor.history.undo(); assert.equal(source.get(24), before);
  s.editor.history.redo(); assert.equal(source.get(24), 50);
});
for (const animated of [false, true]) test(`resetting a clip's ${animated ? "animated " : ""}Time restores its keyframes on undo`, () => {
  const s = setup(), clip = s.project.sequence.videoTracks[0].clips[0], time = clip.properties.time;
  const rate = s.project.sequence.properties.rate.get();
  time.keyframes.push(new s.PZ.keyframe(0.6, 18, 1), new s.PZ.keyframe(2, 40, 1));
  if (animated) { time.animated = true; time.keyframes.push(new s.PZ.keyframe(3, 70, 2)); }
  roundTrip(s, () => s.ops.resetAll([time]));
  s.editor.history.undo();
  s.editor.history.redo();
  assert.equal(time.animated, false);
  assert.deepEqual(Array.from(time.keyframes, key => [key.frame, key.value]), [[0, 0], [100, 100 / rate]]);
});
test("resetting a name that has a computed default restores the old name on undo", () => {
  const s = setup(), effect = s.PZ.effect.create(1), list = s.project.sequence.videoTracks[0].clips[0].object.effects;
  list.push(effect); effect.properties.load();
  const name = s.PZ.property.create({ ...s.PZ.effect.propertyDefinitions.name }); effect.properties.add("label", name);
  name.set("My effect");
  roundTrip(s, () => s.ops.resetAll([name]));
  assert.equal(name.get(), s.PZ.effect.getName(effect));
});
test("a property with only an expression stays not animated after a reload or a restore", () => {
  const s = setup(), { PZ } = s, p = s.group.objects[0];
  p.keyframes.splice(1, 1); p.animated = false;
  roundTrip(s, () => s.ops.setExpression({ property: p.getAddress(), expression: "5" }));
  const data = JSON.parse(JSON.stringify(p));
  assert.equal(data.animated, false);
  for (const source of [data, p]) {
    const copy = PZ.property.create(p.definition); copy.load(source);
    copy.expression = null;
    assert.equal(copy.animated, false);
  }
  const old = PZ.property.create(p.definition); old.load({ ...data, animated: "5" });
  assert.equal(old._animated, true, "older projects keep their animated state");
});
test("undoing a reset of a property with only an expression keeps it not animated", () => {
  const s = setup(), p = s.group.objects[0];
  p.keyframes.splice(1, 1); p.keyframes[0].value = 3; p.animated = false; p.expression = new s.PZ.expression("5");
  roundTrip(s, () => s.ops.resetAll([p]));
  s.editor.history.undo();
  assert.equal(p._animated, false);
});
test("resetting the properties of a layer keeps its resolution and the hidden ones", () => {
  const s = setup(), layer = s.project.sequence.videoTracks[0].clips[0].object;
  layer.properties.resolution.set([320, 180]);
  layer.properties.opacity.keyframes[0].value = 0.5;
  roundTrip(s, () => s.ops.resetAll(layer.properties));
  assert.deepEqual(layer.properties.resolution.get(), [320, 180]);
  assert.equal(layer.properties.opacity.get(0), 1);
});
test("undoing a split of keyframe handles keeps the handles exact", () => {
  const s = setup(), p = s.group.objects[0], key = p.keyframes[1];
  key.controlPoints[0].splice(0, 2, -10, 0); key.controlPoints[1].splice(0, 2, 10, 0);
  roundTrip(s, () => s.ops.setContinuousTangent({ property: p.getAddress(), frame: key.frame, continuous: false }));
  key.controlPoints[1].splice(0, 2, 4, 3);
  s.editor.history.undoStack.clear();
  roundTrip(s, () => s.ops.setContinuousTangent({ property: p.getAddress(), frame: key.frame, continuous: true }));
});
