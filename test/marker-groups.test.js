"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { markerHost, skip } = require("./helpers/marker-timeline-host.cjs");
const plain = value => JSON.parse(JSON.stringify(value));
const names = (project, frames) => frames.map(frame => project.at(frame)?.zoidiumMarkerGroup?.name ?? null);

function setup() {
  const host = markerHost(), project = host.open();
  project.add(0, 30, 60, 90);
  const { api } = host, { editor, markers, at } = project;
  return { ...host, ...project, project,
    assign: (frames, name, color) => api.assign(editor, markers, frames.map(at), name, color),
    update: (name, values) => api.update(editor, markers, name, values),
    remove: name => api.remove(editor, markers, name) };
}

test("markers without groups serialise exactly as CM3 writes them", { skip }, () => {
  const build = groups => { const project = markerHost({ groups }).open(); project.add(0, 30); return project.json(); };
  assert.equal(build(true), build(false));
  const t = setup(), before = t.json();
  t.assign([30], "Beats"); t.remove("Beats");
  assert.equal(t.json(), before);
});

test("assign, rename, recolor, hide and delete are one undo step each", { skip }, () => {
  const t = setup(), states = [t.json()];
  const step = result => { assert.equal(result, true); states.push(t.json()); };
  step(t.assign([30, 60], "Beats", "#112233"));
  assert.deepEqual(names(t, [0, 30, 60, 90]), [null, "Beats", "Beats", null]);
  step(t.update("Beats", { name: "Drums" }));
  step(t.update("Drums", { color: "#445566" }));
  step(t.update("Drums", { hidden: true }));
  assert.deepEqual(plain(t.api.groups(t.markers)), [{ name: "Drums", color: "#445566", hidden: true }]);
  assert.deepEqual(Array.from(t.api.visible(t.markers), marker => marker.frame), [0, 90]);
  step(t.remove("Drums"));
  assert.equal(t.markers.keyframes.length, 4);
  for (let i = states.length - 2; i >= 0; i--) { t.editor.history.undo(); assert.equal(t.json(), states[i]); }
  for (let i = 1; i < states.length; i++) { t.editor.history.redo(); assert.equal(t.json(), states[i]); }
});

test("edits that change nothing or repeat a name add no undo step", { skip }, () => {
  const t = setup();
  t.assign([0], "A"); t.assign([30], "B");
  const steps = t.editor.history.undoStack.length;
  assert.equal(t.update("A", { name: "B" }), false);
  assert.equal(t.update("A", { name: "  " }), false);
  assert.equal(t.update("A", { hidden: false }), false);
  assert.equal(t.remove("Missing"), false);
  t.editor.history.startOperation();
  assert.equal(t.update("A", { hidden: true }), false);
  t.editor.history.finishOperation();
  assert.equal(t.editor.history.undoStack.length, steps);
});

test("groups survive save and reopen, and CM3 without Zoidium opens the project", { skip }, () => {
  const t = setup();
  t.assign([30, 60], "Beats", "#112233"); t.update("Beats", { hidden: true });
  const saved = JSON.parse(t.json());
  assert.deepEqual(saved.markers.keyframes[1].zoidiumMarkerGroup, { name: "Beats", color: "#112233", hidden: true });
  assert.equal("zoidiumMarkerGroup" in saved.markers.keyframes[0], false);
  const again = markerHost().open({ properties: saved });
  assert.equal(again.json(), t.json());
  const native = markerHost({ groups: false }).open({ properties: saved });
  assert.deepEqual(Array.from(native.markers.keyframes, marker => [marker.frame, marker.value]), [[0, 1], [30, 2], [60, 3], [90, 4]]);
  assert.deepEqual(native.timeline().labels(), [0, 30, 60, 90]);
});

test("malformed saved groups are ignored", { skip }, () => {
  const t = setup(), saved = JSON.parse(t.json());
  saved.markers.keyframes[0].zoidiumMarkerGroup = { name: 5 };
  saved.markers.keyframes[1].zoidiumMarkerGroup = { name: " Beats ", color: "url(x)", hidden: "yes" };
  const again = markerHost().open({ properties: saved });
  assert.deepEqual(names(again, [0, 30]), [null, "Beats"]);
  assert.match(again.at(30).zoidiumMarkerGroup.color, /^#[0-9a-f]{6}$/);
  assert.equal(again.at(30).zoidiumMarkerGroup.hidden, undefined);
});

test("a deleted or moved marker keeps its group through undo, and a pasted one joins the current group", { skip }, () => {
  const t = setup();
  t.assign([30, 60], "Beats", "#112233");
  const copied = plain(t.at(30));
  t.run(() => t.ops.deleteKeyframe({ property: t.markers.getAddress(), frame: 30 }));
  t.editor.history.undo();
  assert.deepEqual(names(t, [30]), ["Beats"]);
  t.run(() => t.ops.moveKeyframe({ property: t.markers.getAddress(), oldFrame: 30, newFrame: 40 }));
  assert.deepEqual(names(t, [40]), ["Beats"]);
  t.update("Beats", { color: "#445566" });
  t.run(() => t.ops.pasteKeyframes(t.markers, [copied], 170));
  assert.deepEqual(plain(t.at(200).zoidiumMarkerGroup), { name: "Beats", color: "#445566" });
});

test("hidden markers leave the ruler and the keyframe row, and undo brings them back", { skip }, () => {
  const t = setup(), { view, labels, row, track } = t.timeline();
  t.assign([30, 60], "Beats", "#112233");
  assert.equal(view.markers[1].style.color, "#112233");
  assert.equal(track().children[1].style.backgroundColor, "#112233");
  t.update("Beats", { hidden: true });
  assert.deepEqual([labels(), row()], [[0, 90], [0, 90]]);
  // Deleting a hidden marker must not disturb the visible elements.
  t.run(() => t.ops.deleteKeyframe({ property: t.markers.getAddress(), frame: 60 }));
  assert.deepEqual(row(), [0, 90]);
  t.editor.history.undo(); t.editor.history.undo();
  assert.deepEqual([labels(), row()], [[0, 30, 60, 90], [0, 30, 60, 90]]);
  t.editor.history.redo();
  assert.deepEqual([labels(), row()], [[0, 90], [0, 90]]);
});

test("clips and keyframes do not snap to hidden markers", { skip }, () => {
  const t = setup(), { view } = t.timeline();
  const near = view.frameToPx(60) + 8;
  t.assign([60], "Beats");
  assert.equal(view.tracks.snap(near, true), 60);
  assert.equal(view.keyframes.snap(near, true), 60);
  const all = t.markers.keyframes;
  t.update("Beats", { hidden: true });
  assert.notEqual(view.tracks.snap(near, true), 60);
  assert.notEqual(view.keyframes.snap(near, true), 60);
  assert.equal(t.markers.keyframes, all);
});

test("marker commands skip hidden markers", { skip }, () => {
  const t = setup(), { PZ, editor } = t;
  const calls = [];
  const buttons = ["previous marker", "next marker", "graph"].map(title => ({ title, fn() { calls.push(title); } }));
  const bar = new PZ.ui.toolbar(editor, buttons);
  const press = index => { buttons[index].fn.call(bar); return editor.playback.currentFrame; };
  press(0); press(1);
  assert.deepEqual(calls, ["previous marker", "next marker"], "CM3 handles a project without hidden markers");
  t.assign([0, 30, 60], "Beats"); t.add(120); t.update("Beats", { hidden: true });
  editor.playback.currentFrame = 10;
  assert.equal(press(1), 90); assert.equal(press(1), 120); assert.equal(press(1), 120);
  assert.equal(press(0), 90); assert.equal(press(0), 90);
  assert.equal(t.markers.getNextKeyframe(10).frame, 90);
  assert.equal(t.markers.getPreviousKeyframe(100).frame, 90);
  t.assign([90, 120], "Beats");
  assert.equal(press(0), 90, "no visible marker leaves the playhead");
  assert.equal(t.markers.getNextKeyframe(10), null);
});

test("the marker toggle keeps a hidden marker and says why", { skip }, () => {
  const t = setup();
  t.assign([30], "Beats"); t.update("Beats", { hidden: true });
  const steps = t.editor.history.undoStack.length;
  t.add(30);
  assert.ok(t.at(30)); assert.equal(t.notices.length, 1); assert.match(t.notices[0].message, /"Beats"/);
  assert.equal(t.editor.history.undoStack.length, steps);
  t.update("Beats", { hidden: false }); t.add(30);
  assert.equal(t.at(30), undefined);
});

test("the ruler and row menus assign the marker or the selected markers", { skip }, () => {
  const t = setup(), { view, track } = t.timeline();
  const right = (target, frame) => { view.update(); target.dispatch("contextmenu", { clientX: view.frameToPx(frame) + 3, target: track() }); return t.menus.pop(); };
  const choose = (items, label) => items.find(item => item.label === label).action();
  assert.equal(right(view.timerule, 45), undefined, "nothing to offer away from a marker");
  choose(right(view.timerule, 30), "New group");
  assert.deepEqual(names(t, [0, 30, 60]), [null, "Group 1", null]);
  for (const index of [0, 2]) view.keyframes.selectKeyframe(track().children[index]);
  // The native key drag opens its history operation on the right press.
  t.editor.history.startOperation();
  const menu = right(view.keyframes.container, 60);
  t.editor.history.finishOperation();
  assert.equal(menu[0].title, "2 markers");
  choose(menu, "Group 1");
  assert.deepEqual(names(t, [0, 30, 60, 90]), ["Group 1", "Group 1", "Group 1", null]);
  const visibility = right(view.timerule, 45);
  assert.deepEqual(visibility.filter(item => item.label).map(item => [item.label, item.checked]), [["Group 1", true]]);
  choose(visibility, "Group 1");
  assert.equal(t.api.isHidden(t.at(30)), true);
  choose(right(view.timerule, 90), "Group 1");
  assert.equal(t.api.isHidden(t.at(90)), true, "a marker added to a hidden group is hidden");
});

test("the Markers property row lists the groups and stops watching when it unloads", { skip }, () => {
  const t = setup(), { PZ, doc, editor } = t;
  const panel = { editor, options: { showPropertyControls: true, childFilter: () => true }, item_drag: { addElts() {} },
    generateItemCommands() {}, selection: [], __proto__: PZ.ui.edit.prototype };
  const parent = doc.createElement("ul"); parent.pz_paddingLevel = 0;
  const watching = t.markers.onKeyframeCreated.watchers.length;
  const row = panel.generateListItem(parent, t.markers), list = row.querySelector(".zmg-list");
  assert.equal(list.children[0].className, "zmg-hint");
  t.assign([30], "Beats", "#112233"); t.assign([60], "Scenes");
  assert.equal(list.children.length, 2);
  const [color, name, toggle, remove] = list.children[0].children;
  assert.deepEqual([color.value, name.value], ["#112233", "Beats"]);
  name.value = "Scenes"; name.onchange();
  assert.equal(name.value, "Beats"); assert.equal(t.notices.length, 1);
  name.value = "Drums"; name.onchange();
  assert.deepEqual(names(t, [30]), ["Drums"]);
  assert.ok(toggle && remove);
  list.children[0].children[2].onclick(); assert.equal(t.api.isHidden(t.at(30)), true);
  assert.equal(list.children[0].dataset.hidden, "true");
  list.children[0].children[3].onclick(); assert.deepEqual(names(t, [30, 60]), [null, "Scenes"]);
  t.run(() => t.ops.deleteKeyframe({ property: t.markers.getAddress(), frame: 60 }));
  assert.equal(list.children[0].className, "zmg-hint", "a group ends with its last marker");
  panel.unloadListItem(row);
  assert.equal(t.markers.onKeyframeCreated.watchers.length, watching);
});

test("Graph Editor 2 keys do not snap to hidden markers", () => {
  const graph = function () {};
  const PZ = { ui: { graph }, zoidium: { markerGroups: { isHidden: marker => marker.zoidiumMarkerGroup?.hidden === true } } };
  require("../plugins/graph-plus/interaction.js")({ PZ, currentFrame: () => 0 });
  const marker = { frame: 60 };
  const view = { options: { snap: true }, zoomX: 1, editor: {}, propGroups: () => [{ _keys: { children: [{ pz_object: marker }] } }] };
  const snap = () => graph.prototype.snapFrame.call(view, 56);
  assert.equal(snap(), 60);
  marker.zoidiumMarkerGroup = { name: "Beats", color: "#112233", hidden: true };
  assert.equal(snap(), 56);
});

test("the keyboard context menu uses the marker at the playhead or the selected markers", { skip }, () => {
  const t = setup(), { view, track } = t.timeline();
  const key = (pointerType = "") => { view.el.dispatch("contextmenu", { pointerType }); return t.menus.pop(); };
  t.editor.playback.currentFrame = 45;
  assert.equal(key(), undefined);
  t.editor.playback.currentFrame = 30;
  assert.equal(key("mouse"), undefined, "a mouse click beside the ruler keeps the native behavior");
  key().find(item => item.label === "New group").action();
  assert.deepEqual(names(t, [0, 30]), [null, "Group 1"]);
  t.editor.playback.currentFrame = 45;
  view.keyframes.selectKeyframe(track().children[2]); view.keyframes.selectKeyframe(track().children[3]);
  key().find(item => item.label === "Group 1").action();
  assert.deepEqual(names(t, [60, 90]), ["Group 1", "Group 1"]);
});

test("the group list keeps the keyboard focus on the control that was used", { skip }, () => {
  const t = setup(), { PZ, doc, editor } = t;
  const panel = { editor, options: { showPropertyControls: true, childFilter: () => true }, item_drag: { addElts() {} },
    generateItemCommands() {}, selection: [], __proto__: PZ.ui.edit.prototype };
  const parent = doc.createElement("ul"); parent.pz_paddingLevel = 0;
  t.assign([30], "Beats"); t.assign([60], "Scenes");
  const list = panel.generateListItem(parent, t.markers).querySelector(".zmg-list");
  const focused = () => Array.from(list.children, line => line.children.indexOf(doc.activeElement));
  list.children[1].children[2].focus(); list.children[1].children[2].onclick();
  assert.deepEqual(focused(), [-1, 2]);
  list.children[1].children[3].focus(); list.children[1].children[3].onclick();
  assert.deepEqual(focused(), [3], "the last line takes the focus of a deleted line");
});

test("a composition switch shows the markers and groups of the open timeline", { skip }, () => {
  const t = setup(), { PZ, editor } = t, { view, labels, row } = t.timeline();
  t.project.project.sequence.clipLinks = new PZ.clipLinks(t.project.project.sequence);
  editor.windows = []; editor.panel = view;
  const engine = require("./precomp-fixtures.js").loadEngine(PZ); engine.install();
  t.assign([30, 60], "Beats", "#112233"); t.update("Beats", { hidden: true });
  const main = t.json();
  let refreshed = 0; t.api.changed(t.markers).watch(() => refreshed++);
  const comp = engine.newEmptyComp(editor, "Nested");
  assert.equal(comp.ok, true, comp.message);
  engine.openComp(editor, null);
  const open = id => assert.equal(engine.openComp(editor, id).ok, true);
  // Precomp+ starts a composition with a copy of the open sequence properties.
  open(comp.id);
  assert.deepEqual([labels(), row()], [[0, 90], [0, 90]]);
  assert.ok(view.markers.every(label => t.markers.keyframes.includes(label.pz_marker)), "the ruler follows the open keys");
  assert.ok(refreshed > 0, "the group list in the properties panel refreshes too");
  t.add(15); t.update("Beats", { hidden: false }); t.assign([15], "Nested beats");
  assert.deepEqual([labels(), row()], [[0, 15, 30, 60, 90], [0, 15, 30, 60, 90]]);
  open(null);
  assert.equal(t.json(), main);
  assert.deepEqual([labels(), row()], [[0, 90], [0, 90]]);
  editor.history.undo();
  assert.deepEqual([labels(), row()], [[0, 15, 30, 60, 90], [0, 15, 30, 60, 90]]);
  assert.deepEqual(Array.from(t.api.groups(t.markers), group => group.name), ["Nested beats", "Beats"]);
  editor.history.redo();
  assert.deepEqual([labels(), row()], [[0, 90], [0, 90]]);
  assert.equal(t.json(), main);
});
