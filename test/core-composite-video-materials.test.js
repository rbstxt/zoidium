"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  collectVideoMaterials,
  compositeVideoMaterials,
  install,
  installVideoMaterial,
} = require("../plugins/core/composite-video-materials");

function createPZ() {
  class Composite {}
  class Scene {}
  return { PZ: { layer: { composite: Composite, scene: Scene } }, Composite, Scene };
}

function videoMaterial(name, startOffset = 0) {
  return { name, properties: { startOffset: { value: startOffset } } };
}

test("composite aggregates video materials from nested scenes and composites", () => {
  const { PZ, Composite, Scene } = createPZ();
  const innerScene = new Scene();
  const innerMaterial = videoMaterial("a");
  innerScene.videoMaterials = [innerMaterial];

  const nestedScene = new Scene();
  const nestedMaterial = videoMaterial("b");
  nestedScene.videoMaterials = [nestedMaterial];

  const nestedComposite = new Composite();
  nestedComposite.objects = [nestedScene];

  const composite = new Composite();
  composite.objects = [innerScene, nestedComposite];

  assert.deepEqual(compositeVideoMaterials(composite, PZ), [innerMaterial, nestedMaterial]);
});

test("install exposes aggregated video materials on the composite prototype", () => {
  const { PZ, Composite, Scene } = createPZ();
  assert.equal(install(PZ), true);
  assert.equal(install(PZ), false, "install is idempotent");

  const scene = new Scene();
  const material = videoMaterial("clip");
  scene.videoMaterials = [material];

  const composite = new Composite();
  composite.objects = [scene];

  assert.deepEqual(composite.videoMaterials, [material]);
  assert.equal(scene.videoMaterials.length, 1, "scene array is untouched");
});

test("the aggregate feeds the existing CM3 schedule walk", () => {
  const { PZ, Composite, Scene } = createPZ();
  install(PZ);

  const scene = new Scene();
  const material = videoMaterial("delayed", 12);
  scene.videoMaterials = [material];

  const composite = new Composite();
  composite.objects = [scene];

  // Mirrors PZ.schedule.scheduleVideoMaterials reading clip.object.videoMaterials.
  const clip = { object: composite, start: 100, length: 50 };
  assert.ok(clip.object.videoMaterials, "composite reports video materials");
  assert.deepEqual(clip.object.videoMaterials, [material]);

  const items = clip.object.videoMaterials.map((entry) => ({
    start: clip.start + entry.properties.startOffset.value,
    media: entry.media || null,
  }));
  assert.equal(items[0].start, 112);
});

test("collectVideoMaterials stops at the depth limit", () => {
  const { PZ, Composite } = createPZ();
  let current = new Composite();
  const guard = { seen: current };
  for (let index = 0; index < 80; index += 1) {
    const next = new Composite();
    current.objects = [next];
    current = next;
  }

  assert.doesNotThrow(() => collectVideoMaterials(guard.seen, PZ, [], 0));
});

test("install declines when the composite class is unavailable", () => {
  assert.equal(install(null), false);
  assert.equal(install({ layer: {} }), false);
});

test("a Video material can be replaced, deleted and restored", () => {
  // The same parent chain as CM3: material > list > object > list > layer > project.
  class Node {
    constructor(parent = null) { this.parent = parent; }
    get parentObject() { return this.parent instanceof Node ? this.parent : this.parent.parentObject; }
    tryGetParentOfType(type) {
      if (!this.parent) return null;
      return this.parentObject instanceof type ? this.parentObject : this.parentObject.tryGetParentOfType(type);
    }
  }
  class Project extends Node { constructor() { super(); this.sequence = {}; } }
  class Layer extends Node { constructor(parent) { super(parent); this.videoMaterials = []; } }
  class Material extends Node {
    load() {
      // What the material file does: its own handler would read previous.parentLayer.
      this.videoParentChanged = previous => previous.parentLayer.videoMaterials;
      this.changed = this.videoParentChanged.bind(this);
    }
    move(list) { const previous = this.parent; this.parent = list; this.changed(previous); }
  }
  const analyzed = [];
  const PZ = { object: Node, project: Project, layer: Layer, material: Material,
    schedule: { analyzeSequence: sequence => analyzed.push(sequence) } };
  assert.equal(installVideoMaterial(PZ), true);
  assert.equal(installVideoMaterial(PZ), false, "installs once");
  assert.equal(installVideoMaterial({}), false);

  const list = owner => ({ get parentObject() { return owner; } });
  const project = new Project(), layer = new Layer(project), other = new Layer(project);
  const object = new Node(list(layer)), materials = list(object);
  const material = new Material(materials);
  material.load();
  material.changed(undefined);
  material.changed(undefined);
  assert.deepEqual(layer.videoMaterials, [material], "registered once");
  material.move(null);
  assert.deepEqual(layer.videoMaterials, []);
  material.move(materials);
  assert.deepEqual(layer.videoMaterials, [material]);
  material.move(list(new Node(list(other))));
  assert.deepEqual([layer.videoMaterials.length, other.videoMaterials.length], [0, 1]);
  material.move(materials);

  // Deleting the object detaches the object only. The next material clears it.
  object.parent = null;
  const restored = new Material(list(new Node(list(layer))));
  restored.load();
  restored.changed(undefined);
  assert.deepEqual(layer.videoMaterials, [restored]);
  assert.ok(analyzed.length >= 6 && analyzed.every(sequence => sequence === project.sequence));
});
