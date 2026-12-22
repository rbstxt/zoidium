"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { install } = require("../plugins/core/timeline-keyframe-rows");

function observable() {
  const watchers = [];
  return {
    watchers,
    watch(fn, immediate) { watchers.push(fn); if (immediate) fn(); },
    unwatch(fn) { const i = watchers.indexOf(fn); if (i >= 0) watchers.splice(i, 1); },
    update(...args) { for (const fn of watchers.slice()) fn(...args); },
  };
}

function classList(initial = []) {
  const set = new Set(initial);
  return {
    contains: name => set.has(name),
    add: (...names) => names.forEach(n => set.add(n)),
    remove: (...names) => names.forEach(n => set.delete(n)),
  };
}

function makeFixture() {
  class Clip { constructor(start) { this.start = start; } tryGetParentOfType() { return null; } }
  class KeyframesProp {
    constructor(name, address, clip) {
      this.definition = { name };
      this._address = address;
      this._clip = clip;
    }
    getAddress() { return this._address.slice(); }
    get frameOffset() { return this._clip ? this._clip.start : 0; }
  }
  class Package {
    constructor(data, baseType) { this.data = data; this.baseType = baseType; }
    toJSON() { return { baseType: this.baseType, assets: [], data: this.data }; }
  }
  class KeyframesPanel {
    objectsChanged() {
      // Simulate native: ignores PZ.clip roots because tryGetParentOfType skips self.
      for (const node of this.container.children) {
        if (!node.classList.contains("kftrack")) continue;
        const parentClip = node.pz_object.tryGetParentOfType(Clip);
        if (parentClip) {
          node.pz_offset = parentClip.start;
          node.pz_offsetChanged = this.objectOffsetChanged.bind(this, node, parentClip);
          this.timeline.sequence.ui.onClipMoved.watch(node.pz_offsetChanged);
        }
      }
    }
    objectOffsetChanged() {}
    createKeyframeTrack(parent, object) {
      const label = { innerText: "", title: "" };
      const track = { pz_label: label, pz_object: object };
      const updateName = oldVal => {
        label.innerText = oldVal || object.properties.name.get();
        label.title = label.innerText;
      };
      if (object.properties?.name) {
        label.pz_nameChanged = updateName;
        object.properties.name.onChanged.watch(label.pz_nameChanged, true);
      }
      return track;
    }
    unloadKeyframeTrack() {}
    keydown() {}
    zoom() { this.zoomCalls = (this.zoomCalls || 0) + 1; }
  }

  let clipboard = "";
  const host = {
    navigator: {
      clipboard: {
        writeText(text) { clipboard = text; },
        async readText() { return clipboard; },
      },
    },
  };
  const PZ = {
    clip: Clip,
    package: Package,
    property: { dynamic: { keyframes: KeyframesProp } },
    ui: { timeline: { keyframes: KeyframesPanel } },
  };
  assert.equal(install(PZ, host), true);
  return { PZ, Clip, KeyframesProp, KeyframesPanel, readClipboard: () => clipboard, writeClipboard: t => { clipboard = t; } };
}

test("keyframe paste targets the originating duplicate-named row and falls back by name on a different target", async () => {
  const { KeyframesProp, KeyframesPanel } = makeFixture();
  const clip = { start: 0 };
  const propA = new KeyframesProp("X", [0, 1, 0, 0], clip);
  const propB = new KeyframesProp("X", [0, 1, 0, 1], clip);
  const propC = new KeyframesProp("X", [0, 1, 0, 2], clip);
  const row = (prop, selectedFrames) => ({
    pz_object: prop,
    style: { display: "" },
    getElementsByClassName: () => selectedFrames.map(([frame, value]) => ({ pz_object: { frame, value } })),
  });
  let rows = [row(propA, []), row(propB, [[10, 77]])];
  const pasted = [];
  const panel = new KeyframesPanel();
  panel.container = { getElementsByClassName: () => rows };
  panel.timeline = { editor: { playback: { currentFrame: 50 }, history: { startOperation() {}, finishOperation() {} } } };
  panel.propertyOps = { pasteKeyframes(prop, keys, offset) { pasted.push({ prop, keys, offset }); } };

  // Copy from second X row, paste with both rows visible -> hits propB only.
  await panel.keydown({ ctrlKey: true, key: "c", stopPropagation() {} });
  await panel.keydown({ ctrlKey: true, key: "v", stopPropagation() {} });
  assert.equal(pasted.length, 1);
  assert.equal(pasted[0].prop, propB);
  assert.equal(pasted[0].offset, 40);

  // Copy from BOTH X rows -> both receive their own keys.
  pasted.length = 0;
  rows = [row(propA, [[10, 11]]), row(propB, [[10, 77]])];
  await panel.keydown({ ctrlKey: true, key: "c", stopPropagation() {} });
  await panel.keydown({ ctrlKey: true, key: "v", stopPropagation() {} });
  assert.deepEqual(pasted.map(p => [p.prop, p.keys[0].value]), [[propA, 11], [propB, 77]]);

  // Copy from propB, select only propC (a single different destination) -> name fallback pastes onto propC.
  pasted.length = 0;
  rows = [row(propB, [[10, 77]])];
  await panel.keydown({ ctrlKey: true, key: "c", stopPropagation() {} });
  rows = [row(propC, [])];
  await panel.keydown({ ctrlKey: true, key: "v", stopPropagation() {} });
  assert.equal(pasted.length, 1);
  assert.equal(pasted[0].prop, propC);
  assert.equal(pasted[0].keys[0].value, 77);
});

test("clip moves update clip-root keyframes once and do not double-shift after trims", () => {
  const { Clip, KeyframesPanel } = makeFixture();
  const clip = new Clip(0);
  const onClipMoved = observable();
  const key1 = { frame: 30, get absoluteFrame() { return this.frame + clip.start; } };
  const key2 = { frame: 20, get absoluteFrame() { return this.frame + clip.start; } };
  const diamond1 = { classList: classList(["keyframe", "kfobject"]), pz_object: key1, pz_frame: 30, getElementsByClassName: () => [] };
  const diamond2 = { classList: classList(["keyframe", "kfobject"]), pz_object: key2, pz_frame: 20, getElementsByClassName: () => [] };
  const summary1 = { classList: classList(["keyframe"]), pz_children: [diamond1], pz_frame: 30, getElementsByClassName: () => [] };
  const childList1 = { classList: classList([]), nextElementSibling: null, getElementsByClassName: () => [diamond1] };
  const rootClip = { classList: classList(["kftrack"]), pz_object: clip, nextElementSibling: childList1, getElementsByClassName: () => [summary1] };
  const childList2 = { classList: classList([]), nextElementSibling: null, getElementsByClassName: () => [diamond2] };
  const objRoot = { classList: classList(["kftrack"]), pz_object: { tryGetParentOfType: () => clip }, nextElementSibling: childList2, getElementsByClassName: () => [] };
  childList1.nextElementSibling = objRoot;

  const panel = new KeyframesPanel();
  panel.container = { children: [rootClip, childList1, objRoot, childList2] };
  panel.timeline = { sequence: { ui: { onClipMoved } } };
  panel.objectsChanged();

  // Pure move +10 frames: both roots watch onClipMoved, each diamond moves +10 once.
  clip.start = 10;
  onClipMoved.update();
  assert.equal(diamond1.pz_frame, 40);
  assert.equal(summary1.pz_frame, 40);
  assert.equal(diamond2.pz_frame, 30);

  // Left trim +5 frames: moveClip shifts local frames by -5 and updates start to 15.
  key1.frame -= 5;
  key2.frame -= 5;
  clip.start = 15;
  onClipMoved.update();
  assert.equal(diamond1.pz_frame, 40, "absolute frame stays 40 after left trim");
  assert.equal(diamond2.pz_frame, 30, "absolute frame stays 30 after left trim");
});

test("renamed keyframe rows display the new name immediately and unwatch on unload", () => {
  const { KeyframesPanel } = makeFixture();
  const onChanged = observable();
  let name = "Alpha";
  const obj = {
    properties: {
      name: {
        onChanged,
        get: () => name,
        set(next) { const prev = name; name = next; onChanged.update(prev); },
      },
    },
  };
  const panel = new KeyframesPanel();
  const track = panel.createKeyframeTrack(null, obj);
  assert.equal(track.pz_label.innerText, "Alpha");
  assert.equal(onChanged.watchers.length, 1);

  obj.properties.name.set("Beta");
  assert.equal(track.pz_label.innerText, "Beta", "shows new name instead of old emitted value");

  panel.unloadKeyframeTrack(track);
  assert.equal(onChanged.watchers.length, 0, "watcher removed on unload");
  obj.properties.name.set("Gamma");
  assert.equal(track.pz_label.innerText, "Beta", "detached label no longer updates");
});
