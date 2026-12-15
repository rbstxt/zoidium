"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const { host, fixture, editorFor, deferred } = require("./helpers/editor-identity-host.cjs");

const plain = value => JSON.parse(JSON.stringify(value));
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

// An effect as CM3 ships it: a script that arrives late and assigns the
// functions, then shaders that arrive later still, and only then the settings.
function setup() {
  const context = host(), { PZ } = context;
  for (const file of ["clip-keyframe-shift.js", "object-history.js"]) {
    vm.runInContext(fs.readFileSync("plugins/core/" + file, "utf8"), context);
  }
  const { project, layer } = fixture(context), editor = editorFor(PZ, project);
  const edit = Object.create(PZ.ui.edit.prototype); edit.editor = editor;
  const script = deferred(), shader = deferred();
  PZ.effect.fnList.slow = script.promise;
  const body = function () {
    this.properties.addAll({ amount: { dynamic: true, name: "Amount", type: PZ.property.type.NUMBER, value: 1 } });
    this.load = async function (data) { await shader.promise; this.pass = {}; this.properties.load(data && data.properties); };
    this.toJSON = function () { return { type: this.type, properties: this.properties }; };
    this.unload = function () {};
  };
  const operation = work => { editor.history.startOperation(); work(); editor.history.finishOperation(); };
  const data = { type: "slow", properties: { name: "My glow", amount: { animated: true, keyframes: [
    { value: 4, frame: 3, tween: 1 }, { value: 9, frame: 18, tween: 1 }] } } };
  const amount = effect => plain(effect).properties.amount.keyframes.map(key => [key.frame, key.value]);
  return { context, PZ, project, layer, editor, edit, operation, script, shader, body, data, amount };
}

for (const stage of ["script", "shader"]) {
  test(`deleting an effect while its ${stage} loads keeps its settings for undo and redo`, async () => {
    const s = setup(), list = s.layer.effects, address = list.getAddress();
    s.operation(() => s.edit.createObject({ newParentAddress: address, baseType: list.type, subType: "slow", data: s.data }));
    if (stage === "shader") { s.script.resolve(s.body); await settle(); }
    assert.deepEqual(plain(s.project).sequence.videoTracks[0].clips[0].object.effects, [s.data], "a project saved now keeps them");
    s.operation(() => s.edit.deleteObject({ oldParentAddress: address, oldIdx: 0 }));
    s.editor.history.undo();
    s.script.resolve(s.body); s.shader.resolve(); await settle();
    assert.equal(list[0].properties.name.get(), "My glow");
    assert.deepEqual(s.amount(list[0]), [[3, 4], [18, 9]]);
    assert.deepEqual(Object.keys(list[0].properties), ["name", "amount"]);
    s.editor.history.redo(); assert.equal(list.length, 0);
    s.editor.history.undo(); await settle();
    assert.deepEqual(s.amount(list[0]), [[3, 4], [18, 9]]);
  });
}

test("an effect inside a deleted group keeps the settings that it has not read", async () => {
  const s = setup(), list = s.layer.effects, address = list.getAddress();
  s.operation(() => s.edit.createObject({ newParentAddress: address, baseType: list.type, subType: 0,
    data: { type: 0, properties: {}, customProperties: [], objects: [s.data] } }));
  s.operation(() => s.edit.deleteObject({ oldParentAddress: address, oldIdx: 0 }));
  s.editor.history.undo();
  s.script.resolve(s.body); s.shader.resolve(); await settle();
  assert.deepEqual(s.amount(list[0].objects[0]), [[3, 4], [18, 9]]);
});

test("a loaded effect is saved from its own properties, and a failed one from its data", async () => {
  const s = setup(), list = s.layer.effects;
  const add = () => { const effect = s.PZ.effect.create("slow"); list.push(effect); effect.loading = effect.load(s.data); return effect; };
  const first = add(); s.script.resolve(s.body); s.shader.resolve(); await first.loading;
  first.properties.amount.keyframes[0].value = 5;
  assert.deepEqual(s.amount(first), [[3, 5], [18, 9]]);
  s.PZ.effect.fnList.slow = Promise.reject(new Error("offline"));
  const second = add(); await assert.rejects(second.loading, /offline/);
  assert.deepEqual(plain(second), s.data);
});

test("a new effect without data is stored with its defaults while it loads", async () => {
  const s = setup(), list = s.layer.effects, address = list.getAddress();
  s.operation(() => s.edit.createObject({ newParentAddress: address, baseType: list.type, subType: "slow" }));
  assert.deepEqual(plain(list[0]), { type: "slow", properties: {} });
  s.editor.history.undo(); s.editor.history.redo();
  s.script.resolve(s.body); s.shader.resolve(); await settle();
  assert.equal(list[0].properties.name.get(), "Effect");
  assert.deepEqual(s.amount(list[0]), [[0, 1]]);
});

test("replacing a material restores the settings that its unload() resets", async () => {
  const s = setup(), { PZ } = s;
  PZ.material.fnList.shiny = Promise.resolve(function () {
    this.properties.addAll({ reflection: { name: "Reflection", type: PZ.property.type.OPTION, value: 0, items: "off;on" } });
    this.load = function (data) { this.properties.load(data && data.properties); };
    this.toJSON = function () { return { type: this.type, properties: this.properties }; };
    this.unload = function () { this.properties.reflection.set(0); };
  });
  const list = new PZ.objectSingleton(s.project, PZ.material); s.project.children.push(list);
  const address = list.getAddress();
  const data = { type: "shiny", properties: { name: "Mirror", reflection: 1 } };
  const material = PZ.material.create("shiny"); list.push(material); material.load(data);
  assert.deepEqual(plain(material), data, "a project saved now keeps the material");
  await settle(); assert.deepEqual(plain(material), data);
  s.operation(() => s.edit.deleteObject({ oldParentAddress: address, oldIdx: 0 }));
  s.editor.history.undo(); await settle();
  assert.deepEqual(plain(list[0]), data);
});

for (const stage of ["script", "shader"]) {
  test(`an effect removed while its ${stage} loads ends its loading without an error`, async () => {
    const s = setup(), list = s.layer.effects, address = list.getAddress();
    const body = function () {
      s.body.call(this);
      this.defaultName = this.parentProject ? "Slow" : "";
      const { load } = this;
      this.load = async function (data) { await load.call(this, data); this.files = this.parentProject.assets; };
    };
    s.operation(() => s.edit.createObject({ newParentAddress: address, baseType: list.type, subType: "slow", data: s.data }));
    const effect = list[0];
    if (stage === "shader") { s.script.resolve(body); await settle(); }
    s.editor.history.undo();
    s.script.resolve(body); s.shader.resolve();
    assert.equal(await effect.loading, undefined);
    // An effect that is still in use reports its error.
    s.PZ.effect.fnList.slow = Promise.resolve(function () { throw new Error("broken file"); });
    s.operation(() => s.edit.createObject({ newParentAddress: address, baseType: list.type, subType: "slow" }));
    await assert.rejects(list[0].loading, /broken file/);
  });
}

test("stretching and trimming a clip moves the keyframes that an effect has not read", async () => {
  const s = setup(), { PZ, project, layer, editor } = s, list = layer.effects;
  const tracks = Object.create(PZ.ui.timeline.tracks.prototype);
  tracks.timeline = { sequence: project.sequence, editor }; tracks.sequence = project.sequence;
  const clip = project.sequence.videoTracks[0].clips[0]; clip.properties.load();
  const preset = plain(s.data);
  s.operation(() => s.edit.createObject({ newParentAddress: list.getAddress(), baseType: list.type, subType: "slow", data: preset }));
  const move = change => s.operation(() => tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 0, ...change }));
  move({ start: 0, length: 70, offset: 0, scale: 0.7 });
  const frames = () => s.amount(list[0]).map(([frame]) => frame);
  assert.deepEqual(frames(), [3 * 0.7, 18 * 0.7]);
  editor.history.undo(); assert.deepEqual(frames(), [3, 18]);
  move({ start: 2, length: 98, offset: -2 });
  assert.deepEqual(frames(), [1, 16]);
  assert.deepEqual(preset, s.data, "the caller's data stays as it was");
  s.script.resolve(s.body); s.shader.resolve(); await settle();
  assert.deepEqual(frames(), [1, 16], "the effect reads the moved keyframes");
  editor.history.undo(); assert.deepEqual(frames(), [3, 18]);
});

for (const target of ["effect", "clip", "track"]) {
  test(`deleting the ${target} while an effect loads, which then returns early, keeps its settings`, async () => {
    const s = setup(), { PZ, project } = s, { videoTracks } = project.sequence;
    s.context.DOMAIN = "";
    s.context.fetch = async () => ({ ok: true, status: 200, text: async () => "" }); // the layer's shaders
    const clip = new PZ.clip.video(1); clip.start = 0; clip.length = 100;
    videoTracks[0].clips.splice(0, 1, clip); clip.load({ properties: {}, object: { type: 1, properties: {}, effects: [] } });
    const list = clip.object.effects;
    // This effect notices that it was removed, and returns.
    const body = function () {
      s.body.call(this);
      const { load } = this;
      this.load = async function (data) {
        await s.shader.promise;
        try { if (!this.parentProject) return; } catch { return; }
        await load.call(this, data);
      };
    };
    s.operation(() => s.edit.createObject({ newParentAddress: list.getAddress(), baseType: list.type, subType: "slow", data: s.data }));
    const effect = list[0], tracks = Object.create(PZ.ui.timeline.tracks.prototype);
    tracks.timeline = { sequence: project.sequence, editor: s.editor }; tracks.sequence = project.sequence;
    s.script.resolve(body); await settle();
    s.operation(() => {
      if (target === "effect") s.edit.deleteObject({ oldParentAddress: list.getAddress(), oldIdx: 0 });
      if (target === "clip") tracks.deleteClip({ type: 0, oldTrackIdx: 0, oldIdx: 0 });
      if (target === "track") tracks.deleteTrack({ type: 0, oldTrackIdx: 0 });
    });
    s.shader.resolve(); await effect.loading; await settle();
    assert.deepEqual(plain(effect), s.data, "the removed effect still holds them");
    s.editor.history.undo(); await settle();
    const restored = videoTracks[0].clips[0].object.effects[0];
    assert.deepEqual(s.amount(restored), [[3, 4], [18, 9]]);
    assert.equal(restored.properties.name.get(), "My glow");
  });
}

test("holding Undo and Redo while an effect loads keeps the edits of the effect", async () => {
  const s = setup(), list = s.layer.effects, { history } = s.editor, { console } = s.context;
  vm.runInContext(fs.readFileSync("plugins/core/property-history.js", "utf8"), s.context);
  s.context.console = { ...console, error() {} }; // each refused step is reported
  const ops = new s.PZ.ui.properties(s.editor);
  s.script.resolve(s.body); s.shader.resolve();
  s.operation(() => s.edit.createObject({ newParentAddress: list.getAddress(), baseType: list.type, subType: "slow", data: s.data }));
  await settle();
  s.operation(() => ops.setValue({ property: list[0].properties.amount.getAddress(), frame: 3, value: 7 }));
  const repeat = step => { for (let i = 0; i < 5; i++) history[step](); };
  repeat("undo"); assert.equal(list.length, 0);
  repeat("redo"); await settle();
  assert.deepEqual(s.amount(list[0]), [[3, 4], [18, 9]]);
  assert.equal(history.redoStack.length, 1, "the edit waits for the effect");
  repeat("redo"); assert.deepEqual(s.amount(list[0]), [[3, 7], [18, 9]]);
  // A step that fails for another reason is tried twice, and then makes room.
  s.operation(() => history.pushCommand(() => { throw new Error("broken step"); }));
  history.undo(); history.undo(); history.undo();
  assert.deepEqual(s.amount(list[0]), [[3, 4], [18, 9]]);
});
