"use strict";
// Mask paths in the Graph Editor: they have an address, edits reach the saved
// mask with undo, and the open graph follows a mask that is rebuilt.
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture, mask, vertex } = require("./helpers/path-editor-fixture.cjs");
const { liveProperty } = require("../plugins/graph-plus/selection.js");
const settle = () => new Promise(resolve => setImmediate(resolve));

function setup(t, flags = {}, count = 1) {
  const masks = Array.from({ length: count }, (_, i) =>
    mask("m" + (i + 1), [vertex([30, 40]), vertex([90, 40])], { animated: true, ...flags }));
  const h = fixture(t, { phase3: true, masks });
  const contents = () => h.maskOverlay.sessionFor(h.layer).host.contents();
  const channel = (index = 0, item = 0) => contents()[item].properties.path.objects[index];
  const ops = new h.PZ.ui.properties(h.editor);
  const edit = work => {
    h.editor.history.startOperation();
    work();
    h.editor.history.finishOperation();
  };
  const saved = (index = 0) => {
    const { path } = h.snapshot()[0].properties;
    return path.objects ? path.objects[index].keyframes : path.keyframes.map(key => ({ ...key, value: key.value[index] }));
  };
  return { ...h, contents, channel, ops, edit, saved };
}

test("each path channel has an address in the project", t => {
  const h = setup(t, {}, 2);
  for (const property of [h.channel(3, 1), h.contents()[1].properties.path, h.contents()[0]]) {
    assert.equal(h.project.addressLookup(property.getAddress()), property);
  }
  assert.equal(h.channel().tryGetParentOfType(h.PZ.clip), h.clip);
  assert.equal(h.project.addressLookup(h.layer.properties.name.getAddress()), h.layer.properties.name);
});

test("a graph edit is stored in the mask, keeps the live path and can be undone", async t => {
  const h = setup(t), before = h.snapshot(), property = h.channel(), address = property.getAddress();
  h.edit(() => {
    h.ops.setValue({ property: address, frame: 40, value: 75 });
    h.ops.setTween({ property: address, frame: 40, tween: 257 });
    h.ops.setControlPoints({ property: address, frame: 40, controlPoints: [[-7, 3], [7, -3]] });
  });
  await settle();
  const key = h.saved()[1];
  assert.deepEqual([key.value, key.tween, key.controlPoints], [75, 257, [[-7, 3], [7, -3]]]);
  assert.equal(h.channel(), property);
  assert.equal(h.saved(1)[1].value, 80);
  h.editor.history.undo();
  await settle();
  assert.deepEqual([h.saved()[1].value, h.saved()[1].tween], [60, before[0].properties.path.keyframes[1].tween]);
  h.editor.history.redo();
  await settle();
  assert.equal(h.saved()[1].value, 75);
});

test("adding, moving and deleting keys on one channel is stored", async t => {
  const h = setup(t), property = h.channel().getAddress();
  h.edit(() => h.ops.createKeyframe({ property, data: new h.PZ.keyframe(5, 12, 1) }));
  await settle();
  assert.deepEqual(h.saved().map(key => [key.frame, key.value]), [[0, 30], [12, 5], [40, 60]]);
  h.edit(() => h.ops.moveKeyframe({ property, oldFrame: 12, newFrame: 50 }));
  await settle();
  assert.deepEqual(h.saved().map(key => key.frame), [0, 40, 50]);
  h.edit(() => h.ops.deleteKeyframe({ property, frame: 40 }));
  await settle();
  assert.deepEqual(h.saved().map(key => key.frame), [0, 50]);
  assert.equal(h.saved(1).length, 2);
  for (let i = 0; i < 3; i++) h.editor.history.undo();
  await settle();
  assert.deepEqual(h.saved().map(key => [key.frame, key.value]), [[0, 30], [40, 60]]);
});

test("the preview follows a drag, and waits while two keys share a frame", async t => {
  const h = setup(t), property = h.channel(), item = h.contents()[0], [first, last] = property.keyframes;
  last.frame = 0;
  item.zoidiumPropertyEdited(property);
  await settle();
  assert.deepEqual(h.saved().map(key => key.frame), [0, 40]);
  last.frame = -10;
  item.zoidiumPropertyEdited(property);
  await settle();
  assert.deepEqual(h.saved().map(key => [key.frame, key.value]), [[-10, 60], [0, 30]]);
  assert.deepEqual(Array.from(property.keyframes), [first, last]);
});

test("an open graph finds the path again after the mask is rebuilt or restored", async t => {
  const h = setup(t), old = h.channel(), session = h.maskOverlay.sessionFor(h.layer);
  assert.equal(liveProperty(h.project, old), old);
  session.s.mutate(() => {
    const masks = session.host.readLive();
    masks[0].feather = 9;
    session.host.write(masks);
  });
  const current = h.channel();
  assert.notEqual(current, old);
  assert.equal(liveProperty(h.project, old), current);
  // An event of the replaced path must not overwrite the current one.
  old.keyframes[0].value = 999;
  old.parentObject.parentObject.zoidiumPropertyEdited(old);
  await settle();
  assert.equal(h.saved()[0].value, 30);
  session.s.mutate(() => session.host.write([]));
  assert.equal(liveProperty(h.project, current), null);
  h.editor.history.undo();
  assert.equal(liveProperty(h.project, current), h.channel());
});

for (const locked of [true, false]) test(`curves are ${locked ? "locked" : "editable"} when the mask is`, t => {
  assert.equal(setup(t, { locked }).contents()[0].zoidiumLocked, locked);
});

test("the property list of the graph shows one path row per mask and no controls", t => {
  const h = setup(t, {}, 2), { Element, PZ } = h;
  const list = new Element("ul"), unloaded = [];
  const picker = Object.assign(Object.create(PZ.ui.edit.prototype), { options: { showPropertyControls: false }, selection: new PZ.objectList() });
  h.body.append(list);
  const layerRow = picker.generateListItem(list, h.layer);
  // The fixture's native rows have no lists; add one and refresh as CM3 does.
  assert.equal(layerRow.querySelector(".zoidium-masks"), null);
  const children = new Element("ul");
  list.append(children);
  picker.generateListItem = function (container, object) {
    const entry = Object.getPrototypeOf(this).generateListItem.call(this, container, object);
    if (!entry.querySelector("span")) entry.firstElementChild.append(new Element("span"));
    return entry;
  };
  picker.unloadListItem = entry => { unloaded.push(entry); entry.remove(); };
  h.project.ui.onChanged.update();
  assert.deepEqual(children.children.map(entry => entry.querySelector("span").textContent), ["Mask m1 path", "Mask m2 path"]);
  assert.deepEqual(children.children.map(entry => entry.pz_object), h.contents().map(item => item.properties.path));
  h.project.ui.onChanged.update();
  assert.equal(unloaded.length, 0, "unchanged masks keep their rows");
  const session = h.maskOverlay.sessionFor(h.layer);
  session.s.mutate(() => session.host.write(session.host.readLive().slice(1)));
  h.project.ui.onChanged.update();
  assert.equal(children.children.length, 1);
});

test("the Path row of the Masks section is a property row", t => {
  const h = setup(t), row = h.editRow(h.layer).querySelector(".zoidium-property-row");
  assert.equal(row.pz_object, h.contents()[0].properties.path);
});
