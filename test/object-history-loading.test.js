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
  vm.runInContext(fs.readFileSync("plugins/core/object-history.js", "utf8"), context);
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
  return { PZ, project, layer, editor, edit, operation, script, shader, body, data, amount };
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
