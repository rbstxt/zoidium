"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { sequenceScenes, outputFrame, sceneFrame } = require("../plugins/constraints/follow-scenes.js");
const { createWorldIndex } = require("../plugins/expressions-plus/world-index.js");

function followFixture() {
  class Node {
    constructor(parent = null) {
      this.parent = parent;
    }
    tryGetParentOfType(Type) {
      let current = this.parent;
      while (current) {
        if (current instanceof Type) return current;
        current = current.parent;
      }
      return null;
    }
  }
  class Sequence extends Node {
    constructor() {
      super();
      this.videoTracks = [];
    }
  }
  class Track extends Node {
    constructor(clips) {
      super();
      this.clips = clips;
      for (const clip of clips) clip.parent = this;
    }
  }
  class Clip extends Node {
    constructor(start, length, object) {
      super();
      this.start = start;
      this.length = length;
      this.object = object;
      object.parent = this;
    }
  }
  class Layer extends Node {
    constructor() {
      super();
      this.objects = [];
    }
  }
  class Scene extends Layer {}
  class Composite extends Layer {}
  class Object3D extends Node {}

  const sequence = new Sequence();
  const sceneA = new Scene();
  const clipA = new Clip(5, 20, sceneA);
  const trackA = new Track([clipA]);
  trackA.parent = sequence;

  const sceneB = new Scene();
  const composite = new Composite();
  composite.parent = clipA; // overridden below by clip B
  const clipB = new Clip(10, 60, composite);
  composite.parent = clipB;
  sceneB.parent = composite;
  composite.objects.push(sceneB);
  const trackB = new Track([clipB]);
  trackB.parent = sequence;

  const sceneC = new Scene();
  const clipC = new Clip(0, 30, sceneC);
  const trackC = new Track([clipC]);
  trackC.parent = sequence;
  const ignoredObject = new Object3D(clipC);

  sequence.videoTracks.push(trackA, trackB, trackC);
  sequence.videoTracks[2].clips = [clipC, { start: 0, length: 1, object: ignoredObject }];
  ignoredObject.parent = sequence.videoTracks[2].clips[1];

  const PZ = {
    sequence: Sequence,
    clip: Clip,
    object3d: Object3D,
    layer: { scene: Scene },
  };
  return { sequence, sceneA, sceneB, sceneC, clipA, clipB, clipC, trackA, trackB, trackC, PZ, Node };
}

test("sequenceScenes lists nested scene layers in track order with clip and track metadata", () => {
  const f = followFixture();
  const entries = sequenceScenes(f.sceneB, f.PZ);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.map(entry => entry.scene), [f.sceneA, f.sceneB, f.sceneC]);
  assert.deepEqual(entries.map(entry => entry.clip), [f.clipA, f.clipB, f.clipC]);
  assert.deepEqual(entries.map(entry => entry.track), [f.trackA, f.trackB, f.trackC]);
  assert.deepEqual(entries.map(entry => entry.path), ["V1", "V2", "V3"]);
});

test("sequenceScenes falls back to a single Scene entry for detached or unreadable parents", () => {
  const f = followFixture();
  const detachedScene = new (f.sceneA.constructor)();
  const detached = sequenceScenes(detachedScene, f.PZ);
  assert.equal(detached.length, 1);
  assert.equal(detached[0].scene, detachedScene);
  assert.equal(detached[0].clip, null);
  assert.equal(detached[0].path, "Scene");

  const broken = new (f.sceneA.constructor)();
  broken.tryGetParentOfType = () => { throw new Error("broken parent"); };
  const fallback = sequenceScenes(broken, f.PZ);
  assert.equal(fallback[0].scene, broken);
  assert.equal(fallback[0].clip, null);

  const unknown = sequenceScenes(f.sceneA, { ...f.PZ, sequence: null });
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].path, "Scene");
});

test("outputFrame uses the active rendering sequence context and otherwise the scene clip start", () => {
  const f = followFixture();
  f.PZ.zoidium = {
    temporal: {
      contexts: [{
        renderingSequence: true,
        outputFrame: 30,
        compositor: { _sequence: f.sequence },
      }],
    },
  };
  assert.equal(outputFrame(f.sceneA, 7, f.PZ), 30);
  assert.equal(outputFrame(f.sceneA, 7, f.PZ, 0.5), 30.5);
  assert.equal(outputFrame(f.detachedScene || new (f.sceneA.constructor)(), 7, f.PZ), 7);

  f.PZ.zoidium.temporal.contexts.push({
    renderingSequence: false,
    outputFrame: 40,
    compositor: { _sequence: f.sequence },
  });
  assert.equal(outputFrame(f.sceneA, 7, f.PZ), 12, "inactive or non-rendering contexts fall back");

  f.PZ.zoidium.temporal.contexts.push({
    renderingSequence: true,
    outputFrame: 40,
    compositor: { _sequence: {} },
  });
  assert.equal(outputFrame(f.sceneA, 7, f.PZ), 12, "another sequence's context does not apply");

  f.PZ.zoidium.temporal.contexts.push({
    renderingSequence: true,
    outputFrame: Number.NaN,
    compositor: { _sequence: f.sequence },
  });
  assert.equal(outputFrame(f.sceneA, 7, f.PZ), 12);
});

test("sceneFrame clamps an inactive clip, retains sub-frames, and remaps through temporal layers", () => {
  const f = followFixture();
  const mapped = [];
  f.PZ.zoidium = {
    temporal: {
      mapLayerFrame(scene, local) {
        mapped.push([scene, local]);
        if (local === 27) return { sourceFrame: 0 };
        if (local === 42.5) return { sourceFrame: 2.5 };
        if (local === 1) return {};
        return null;
      },
    },
  };
  const entry = { scene: f.sceneB, clip: f.clipB };
  assert.equal(sceneFrame(entry, 37, f.PZ), 0, "a zero sourceFrame must not fall back to the local frame");
  assert.equal(sceneFrame(entry, 52.5, f.PZ), 2.5);
  assert.equal(sceneFrame(entry, 11, f.PZ), 1, "missing sourceFrame falls back to the clamped local frame");
  assert.equal(sceneFrame(entry, 12, f.PZ), 2);
  assert.equal(sceneFrame(entry, 0, f.PZ), 0, "frames before the clip hold its first frame");
  assert.equal(sceneFrame(entry, 80, f.PZ), 59, "frames after the clip hold its last frame");
  assert.equal(sceneFrame(entry, 10.5, f.PZ), 0.5, "half-frame samples stay fractional");
  assert.deepEqual(mapped.slice(0, 2), [[f.sceneB, 27], [f.sceneB, 42.5]]);

  const offsetClip = { start: 10, length: 0 };
  assert.equal(sceneFrame({ scene: f.sceneB, clip: offsetClip }, 12, f.PZ), 0);
  assert.equal(sceneFrame({ scene: f.sceneB }, 4.5, f.PZ), 4.5, "entries without a clip pass the absolute frame");
});

class Observable {
  constructor(value) {
    this.value = value;
    this.calls = 0;
  }
  update(...args) {
    this.calls += 1;
    this.arguments = args;
    return this.value;
  }
}

class StaticProperty {
  constructor(value) {
    this.value = value;
    this.onChanged = new Observable();
  }
}

class DynamicProperty {
  constructor(value) {
    this.value = value;
    this.onChanged = new Observable();
  }
}

class PropertyList {
  constructor(properties = {}) {
    Object.assign(this, properties);
    this.onListChanged = new Observable();
  }
}

class ObjectList extends Array {
  constructor(items = []) {
    super(...items);
    this.onListChanged = new Observable();
  }
}

function host(idProperty, children = new ObjectList()) {
  const node = {
    parent: null,
    objects: children,
    properties: new PropertyList(idProperty ? { zoidiumId: idProperty } : {}),
    onParentChanged: new Observable(),
  };
  for (const child of children) child.parent = node;
  return node;
}

function worldFixture(options = {}) {
  const PZ = { observable: Observable, property: { static: StaticProperty } };
  const index = createWorldIndex({ PZ, patch: options.patch === undefined ? true : options.patch });
  const list = options.list || new ObjectList();
  const scene = { objects: list };
  return { PZ, index, scene, list };
}

test("world index without a patch re-collects every call and reports uncacheable", () => {
  const id = new StaticProperty("a");
  const child = host(id);
  const list = new ObjectList([child]);
  const scene = { objects: list };
  const index = createWorldIndex({ PZ: { observable: Observable, property: { static: StaticProperty } } });
  let reads = 0;
  const readId = () => { reads += 1; return "a"; };
  const first = index(scene, readId);
  const second = index(scene, readId);
  assert.notEqual(first, second);
  assert.equal(first.cacheable, false);
  assert.equal(reads, 0);
  assert.deepEqual(first.sampledIds, [child]);
});

test("world index caches structure and invalidates through per-instance observable wrappers", () => {
  const id = new StaticProperty("target");
  const childId = new StaticProperty("other");
  const nested = host(childId);
  const child = host(id, new ObjectList([nested]));
  const list = new ObjectList([child]);
  const { PZ, index, scene } = worldFixture({ list });
  let reads = 0;
  const readId = property => { reads += 1; return property.value; };
  const first = index(scene, readId);
  assert.equal(first.cacheable, true);
  assert.equal(first.revision, 0);
  assert.equal(first.ids.get("target"), child);
  assert.equal(first.ids.get("other"), nested);
  assert.equal(first.parents.get(child), null);
  assert.equal(first.parents.get(nested), child);
  assert.equal(first.order.get(child), 0);
  assert.equal(first.order.get(nested), 1);
  assert.equal(reads, 2);
  assert.equal(index(scene, readId), first, "unchanged revision returns the cached index");
  assert.equal(reads, 2);

  const nativeUpdate = Observable.prototype.update;
  assert.notEqual(list.onListChanged.update, nativeUpdate);
  assert.notEqual(child.objects.onListChanged.update, nativeUpdate);
  assert.notEqual(id.onChanged.update, nativeUpdate);
  assert.equal(new Observable().update, nativeUpdate, "unvisited observables keep the prototype method");
  assert.equal(list.onListChanged.calls, 0);
  list.onListChanged.update("argument");
  assert.equal(list.onListChanged.calls, 1);
  assert.deepEqual(list.onListChanged.arguments, ["argument"]);
  const second = index(scene, readId);
  assert.notEqual(second, first);
  assert.equal(second.revision, 1);
  assert.equal(reads, 4);
  assert.equal(index(scene, readId), second);

  id.value = "renamed";
  id.onChanged.update();
  const third = index(scene, readId);
  assert.equal(third.ids.get("renamed"), child);
  assert.equal(third.ids.has("target"), false);
  assert.equal(third.revision, 2);
});

test("world index samples dynamic ids and non-static properties without caching their values", () => {
  const dynamic = new DynamicProperty("a");
  const node = host(dynamic);
  const list = new ObjectList([node]);
  const { index, scene } = worldFixture({ list });
  let reads = 0;
  const readId = property => { reads += 1; return property.value; };
  const first = index(scene, readId);
  assert.equal(first.cacheable, true);
  assert.equal(first.ids.size, 0);
  assert.deepEqual(first.sampledIds, [node]);
  assert.equal(reads, 0);
  assert.equal(index(scene, readId), first);

  const unobservable = { value: "plain" };
  const plainNode = host(unobservable);
  const plainList = new ObjectList([plainNode]);
  const second = worldFixture({ list: plainList });
  const result = second.index({ objects: plainList }, property => property.value);
  assert.equal(result.cacheable, true);
  assert.equal(result.ids.size, 0);
  assert.deepEqual(result.sampledIds, [plainNode]);
});

test("world index treats non-observable structural events and plain arrays as uncacheable", () => {
  const list = new ObjectList();
  list.onListChanged = {
    calls: 0,
    update() { this.calls += 1; },
  };
  const { index, scene } = worldFixture({ list });
  const first = index(scene, () => "");
  assert.equal(first.cacheable, false, "a plain event cannot be trusted to invalidate the cache");
  assert.equal(list.onListChanged.update.zoidiumWorldIndexRoot, undefined);
  assert.notEqual(index(scene, () => ""), first);

  const plainArrayScene = { objects: [host(null)] };
  const plainResult = worldFixture().index(plainArrayScene, () => "");
  assert.equal(plainResult.cacheable, false);
});

test("world index duplicates resolve to the last authored object and re-activation adopts the native root", () => {
  const firstId = new StaticProperty("same");
  const secondId = new StaticProperty("same");
  const first = host(firstId);
  const second = host(secondId);
  const list = new ObjectList([first, second]);
  const { PZ, index, scene } = worldFixture({ list });
  const result = index(scene, property => property.value);
  assert.equal(result.ids.get("same"), second);
  assert.ok(result.order.get(second) > result.order.get(first));

  const aggregate = new Observable();
  const reList = new ObjectList();
  reList.onListChanged = aggregate;
  const reactiveScene = { objects: reList };
  const firstIndex = createWorldIndex({ PZ, patch: true });
  firstIndex(reactiveScene, () => "");
  const firstWrapper = aggregate.update;
  assert.equal(firstWrapper.zoidiumWorldIndexRoot, Observable.prototype.update);
  const secondIndex = createWorldIndex({ PZ, patch: true });
  secondIndex(reactiveScene, () => "");
  const secondWrapper = aggregate.update;
  assert.notEqual(secondWrapper, firstWrapper);
  assert.equal(secondWrapper.zoidiumWorldIndexRoot, Observable.prototype.update,
    "re-activation must not chain a wrapper around the previous provider");
  aggregate.update();
  assert.equal(aggregate.calls, 1);
  assert.equal(firstIndex(reactiveScene, () => "").revision, 0);
  assert.equal(secondIndex(reactiveScene, () => "").revision, 1);
});
