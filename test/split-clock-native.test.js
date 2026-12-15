"use strict";
// Splits a clip with CM3's own timeline commands. The two halves must give the
// values of the whole clip, and undo must give the exact old data.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { host, fixture, editorFor } = require("./helpers/editor-identity-host.cjs");
const { installEngine } = require("../plugins/expressions-plus/engine.js");
const root = path.resolve(__dirname, "..");
const cache = process.env.ZOIDIUM_RESOURCE_DIR || path.join(root, ".zoidium-resources");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const START = 10, text = value => JSON.stringify(value);

function setup() {
  const c = host(), { PZ } = c;
  c.DOMAIN = "";
  c.fetch = () => new Promise(() => {}); // New layers ask for their shader files.
  vm.runInContext(read("plugins/core/clip-keyframe-shift.js"), c);
  vm.runInContext(read("plugins/trapcode-suite/trapcode-expressions.js"), c);
  const document = { body: { appendChild() {} }, createElement() {
    const realm = vm.createContext({});
    return { setAttribute() {}, remove() {}, contentWindow: { Function: vm.runInContext("Function", realm) } };
  } };
  installEngine({ PZ, document, wiggleMethods: PZ.trapcode.expressionMethods,
    patch(holder, key, make) { holder[key] = make(holder[key]); } });
  const f = fixture(c), editor = editorFor(PZ, f.project);
  f.clip.properties.load(); f.clip.start = START;
  f.clip.object.properties.resolution.set([1920, 1080]);
  f.project.sequence.length = START + 100;
  const tracks = Object.create(PZ.ui.timeline.tracks.prototype);
  tracks.timeline = { sequence: f.project.sequence, editor };
  Object.defineProperty(tracks, "sequence", { value: f.project.sequence });
  tracks.linkAfterCreation = () => {};
  const splitAt = frame => {
    const clips = f.track.clips, list = { children: [{}], parentElement: null };
    tracks.videoContainer = list;
    const row = list.children[0]; row.parentElement = list;
    row.children = Array.from(clips, clip => ({ pz_object: clip, parentElement: row }));
    editor.playback.currentFrame = frame;
    editor.history.startOperation();
    tracks.splitClips(row.children.filter(e => frame > e.pz_object.start && frame < e.pz_object.start + e.pz_object.length));
    editor.history.finishOperation();
  };
  return { ...f, c, PZ, editor, tracks, splitAt };
}
const opacity = clip => clip.object.properties.opacity;
const at = (track, frame) => {
  const clip = track.clips.find(c => frame >= c.start && frame < c.start + c.length);
  return opacity(clip).get(frame - clip.start);
};

const expressions = ["frame / 200", "time * 0.1", "value + wiggle(0.3, 0.2) - value", "wiggle(0.1, 0.4)",
  "thisProperty.valueAtTime(time - 0.5)", "thisProperty.key(2).time", "thisProperty.nearestKey(time).index",
  "seedRandom(4), random()"];
for (const source of expressions) {
  test(`a cut keeps the expression ${source}`, () => {
    const { PZ, track, clip, editor, splitAt } = setup();
    const property = opacity(clip);
    property.load({ animated: true, expression: source,
      keyframes: [{ frame: 0, value: 0, tween: 1 }, { frame: 80, value: 1, tween: 1 }] });
    while (property.keyframes.length > 2) property.keyframes.splice(0, 1);
    const frames = [10, 25, 39, 40, 41, 69, 70, 71, 109];
    const values = () => frames.map(f => Math.round(at(track, f) * 1e9) / 1e9);
    const expected = values(), before = text(track);
    assert.ok(new Set(expected).size > 1 || source.includes("key(2)"));
    splitAt(40);
    assert.deepEqual(values(), expected, "split");
    splitAt(70);
    assert.equal(track.clips.length, 3);
    assert.deepEqual(values(), expected, "second split");
    const reopened = new PZ.track.video(); reopened.parent = track.parent;
    const saved = JSON.parse(text(track));
    for (const data of saved.clips) {
      const copy = new PZ.clip.video(6); reopened.clips.push(copy); copy.load(data);
    }
    assert.equal(text(reopened.clips), text(track.clips), "save and reopen");
    const cut = text(track);
    editor.history.undo(); editor.history.undo();
    assert.equal(text(track), before, "undo");
    editor.history.redo(); editor.history.redo();
    assert.deepEqual(values(), expected, "redo");
    assert.equal(text(track), cut, "redo gives the same data");
  });
}

test("a start trim keeps an expression, and the way back gives the old data", () => {
  const { track, clip, tracks, editor } = setup();
  opacity(clip).load({ animated: false, expression: "frame / 200", keyframes: [] });
  const before = text(track), value = at(track, 60);
  const move = data => {
    editor.history.startOperation(); tracks.moveClip(data); editor.history.finishOperation();
  };
  const trim = { type: 0, oldTrackIdx: 0, oldIdx: 0, start: 30, length: 80, offset: -20 };
  move(trim);
  assert.equal(at(track, 60), value);
  move({ type: 0, oldTrackIdx: 0, oldIdx: 0, start: START, length: 100, offset: 20 });
  assert.equal(text(track), before);
  move({ type: 0, oldTrackIdx: 0, oldIdx: 0, start: 50 });
  assert.equal(text(track).includes("zoidium"), false, "a plain move saves nothing");
});

// CM3's effect scripts with a plain object instead of the shader pass.
function nativeEffect(c, layer, type, THREE) {
  const script = vm.runInContext(`(function () { ${fs.readFileSync(path.join(cache, `effect/${type}.js`), "utf8")}\n})`, c);
  c.PZ.effect.fnList[type] = Promise.resolve(function () {
    script.call(this);
    this.resize = () => {};
    this.load = async data => {
      this.pass = { quad: new THREE.Object3D(), camera: new THREE.Object3D(), material: { defines: {} },
        uniforms: Object.fromEntries(["size", "amount", "time"].map(key => [key, { value: 0 }])) };
      this.properties.load(data?.properties);
    };
  });
  const effect = c.PZ.effect.create(type);
  layer.effects.push(effect);
  return effect;
}

test("the native camera shake, Shake and Static keep their time after a cut", async () => {
  const { c, PZ, layer } = setup(), { THREE } = c;
  layer.composite = { group: new THREE.Object3D() }; layer.threeObj = new THREE.Object3D(); layer.pass = {};
  const pose = object => [...object.position.toArray(), ...object.rotation.toArray()].map(String);
  const camera = data => {
    const object = new PZ.object3d.camera(); object.parent = layer; object.load({ objectType: 1, properties: data });
    object.properties.shakeAmplitude.set(2);
    return frame => { object.update(frame); return pose(object.threeObj); };
  };
  const effect = async (type, data) => {
    const item = nativeEffect(c, layer, type, THREE);
    await item.load({ properties: data });
    return frame => { item.update(frame); return type === "static" ? item.pass.uniforms.time.value : pose(item.pass.camera); };
  };
  for (const make of [camera, data => effect("shake", data), data => effect("static", data)]) {
    const whole = await make(undefined), part = await make({ zoidiumClockOffset: 40 });
    assert.notDeepEqual(whole(7), whole(47));
    assert.deepEqual(part(7), whole(47));
    assert.deepEqual(whole(7), (await make(undefined))(7));
  }
});

test("an object that still loads from its own copy of the data moves with the clip", async () => {
  const { c, PZ, layer, tracks, editor } = setup();
  vm.runInContext(read("plugins/core/object-history.js"), c);
  let arrive;
  PZ.effect.fnList.late = new Promise(resolve => { arrive = resolve; });
  const effect = PZ.effect.create("late");
  layer.effects.push(effect);
  const keyframes = [{ frame: 0, value: 0, tween: 1 }, { frame: 80, value: 1, tween: 1 }];
  const loading = effect.load({ type: "late", properties: { amount: { animated: true, expression: "frame", keyframes } } });
  const move = data => {
    editor.history.startOperation(); tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 0, ...data }); editor.history.finishOperation();
  };
  const frames = () => JSON.parse(text(effect)).properties.amount.keyframes.map(key => key.frame);
  move({ start: START + 20, length: 80, offset: -20 });
  assert.deepEqual(frames(), [-20, 60]);
  editor.history.undo();
  assert.deepEqual(frames(), [0, 80]);
  editor.history.redo();
  arrive(function () {
    this.properties.addAll({ amount: { dynamic: true, name: "Amount", type: PZ.property.type.NUMBER, value: 0 } });
    this.load = async data => { this.properties.load(data.properties); };
    this.toJSON = () => ({ type: this.type, properties: this.properties });
    this.resize = () => {};
  });
  await loading;
  assert.ok(frames().includes(-20) && frames().includes(60));
  assert.equal(effect.properties.amount.zoidiumClockOffset, 20);
});
