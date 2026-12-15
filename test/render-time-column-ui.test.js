"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const test = require("node:test");
const { install, fakeGpu } = require("./helpers/render-time-harness");

test("the timeline toggle restores the gutter and displays native layer and effect rows while enabled", () => {
  const { api, window, editor, sequence, makeLayer, makeEffect, draw } = install();
  const document = { createElement: () => new Element(), head: null };
  class Element {
    constructor() {
      this.ownerDocument = document;
      this.children = [];
      this.dataset = {};
      this.attributes = new Map();
      const classes = new Set();
      this.classList = { add: value => classes.add(value), remove: value => classes.delete(value),
        contains: value => classes.has(value) };
      this.style = { width: "200px", left: "200px", gridTemplateColumns: "1fr auto",
        setProperty: () => {}, removeProperty: () => {} };
    }
    get lastElementChild() { return this.children.at(-1); }
    setAttribute(name, value) { this.attributes.set(name, value); }
    addEventListener() {}
    querySelector() { return null; }
    appendChild(node) { node.parentNode = this; this.children.push(node); }
    insertBefore(node, before) {
      node.parentNode = this;
      this.children.splice(this.children.indexOf(before), 0, node);
    }
    remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); }
  }
  document.head = new Element();
  window.document = document;
  class Timeline {
    create() {
      this.timestamp = new Element();
      new Element().appendChild(this.timestamp);
      this.timerule = new Element();
      this.scrollBar = new Element();
      this.markermask = new Element();
    }
  }
  Timeline.tracks = class {
    create() {
      for (const key of ["labels", "videoLabels", "audioLabels", "container"]) this[key] = new Element();
    }
    createTrackLabel() {
      const label = new Element();
      label.appendChild(new Element());
      label.appendChild(new Element());
      return label;
    }
  };
  Timeline.keyframes = class {
    createKeyframeTrack() {
      const lane = new Element();
      lane.pz_label = new Element();
      return lane;
    }
  };
  window.PZ.ui = { timeline: Timeline };
  const source = readFileSync(join(__dirname, "../plugins/core/render-time-column.js"), "utf8");
  runInNewContext(source, { window, WeakRef });
  const timeline = new Timeline();
  timeline.editor = editor;
  timeline.create();
  timeline.tracks = new Timeline.tracks();
  timeline.tracks.timeline = timeline;
  timeline.keyframes = new Timeline.keyframes();
  timeline.keyframes.timeline = timeline;
  timeline.keyframes.labels = new Element();
  timeline.keyframes.container = new Element();
  timeline.tracks.create();
  const effect = makeEffect(23);
  const layer = makeLayer({ cost: 4, effects: [effect] });
  const track = { getCurrentClip: () => ({ object: layer }) };
  sequence.videoTracks = [track];
  const trackRow = timeline.tracks.createTrackLabel(track, 0);
  const effectLane = timeline.keyframes.createKeyframeTrack(null, effect);
  effectLane.pz_label.textContent = "Effect";
  const header = timeline.timestamp.parentNode;
  const toggle = header.lastElementChild;
  assert.equal(toggle.attributes.get("aria-pressed"), "false");
  assert.equal(trackRow.children.length, 2);
  toggle.onclick({ stopPropagation() {} });
  assert.equal(api.enabled, true);
  assert.equal(toggle.attributes.get("aria-pressed"), "true");
  assert.equal(header.style.width, "calc(200px + 116px)");
  draw(layer);
  const cell = trackRow.children[1];
  assert.equal(cell.textContent, "CPU 27.0 ms · GPU —");
  assert.equal(cell.dataset.load, "heavy");
  assert.match(cell.title, /CPU 27\.0 ms draw submission/);
  assert.match(cell.title, /GPU not measured/);
  assert.equal(effectLane.pz_label.dataset.renderTime, "CPU 23.0 ms · GPU —");
  assert.equal(effectLane.pz_label.classList.contains("zoidium-render-time-keyframe"), true);
  toggle.onclick({ stopPropagation() {} });
  assert.equal(trackRow.children.length, 2);
  assert.equal(header.style.width, "200px");
  assert.equal(effectLane.pz_label.dataset.renderTime, undefined);
  assert.equal(effectLane.pz_label.classList.contains("zoidium-render-time-keyframe"), false);
  // A width the timeline rewrites while the column is shown survives hiding it.
  toggle.onclick({ stopPropagation() {} });
  timeline.tracks.labels.style.width = "260px";
  toggle.onclick({ stopPropagation() {} });
  assert.equal(timeline.tracks.labels.style.width, "260px");
  assert.equal(header.style.width, "200px");
});

// Chrome re-serializes calc() when it is written, so plain strings cannot stand in for style values.
function serializeLikeChrome(value) {
  const widened = /^calc\((.*) \+ (\d+)px\)$/.exec(value);
  if (!widened) return value;
  let inner = widened[1].trim();
  const extra = Number(widened[2]);
  const nested = /^calc\((.*)\)$/.exec(inner);
  if (nested) inner = nested[1].trim();
  if (!inner) return null;
  const pixels = /^(\d+(?:\.\d+)?)px$/.exec(inner);
  if (pixels) return `calc(${Number(pixels[1]) + extra}px)`;
  const shifted = /^(.*) - (\d+(?:\.\d+)?)px$/.exec(inner);
  if (shifted) return `calc(${shifted[1]} + ${extra - Number(shifted[2])}px)`;
  return `calc(${inner} + ${extra}px)`;
}

test("repeated toggles restore gutter values that the style engine re-serializes", () => {
  const { api, window, editor } = install();
  const document = { createElement: () => new Element(), head: null };
  class Element {
    constructor() {
      this.ownerDocument = document;
      this.children = [];
      this.dataset = {};
      this.attributes = new Map();
      const classes = new Set();
      this.classList = { add: value => classes.add(value), remove: value => classes.delete(value),
        contains: value => classes.has(value) };
      const values = { width: "200px", left: "200px", gridTemplateColumns: "1fr auto" };
      this.style = {
        get width() { return values.width; },
        set width(value) {
          const stored = serializeLikeChrome(value);
          if (stored !== null) values.width = stored;
        },
        get left() { return values.left; },
        set left(value) {
          const stored = serializeLikeChrome(value);
          if (stored !== null) values.left = stored;
        },
        gridTemplateColumns: values.gridTemplateColumns,
        setProperty: (name, value) => { values[name] = value; },
        removeProperty: name => { delete values[name]; },
      };
    }
    get lastElementChild() { return this.children.at(-1); }
    setAttribute(name, value) { this.attributes.set(name, value); }
    addEventListener() {}
    querySelector() { return null; }
    appendChild(node) { node.parentNode = this; this.children.push(node); }
    insertBefore(node, before) {
      node.parentNode = this;
      this.children.splice(this.children.indexOf(before), 0, node);
    }
    remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); }
  }
  document.head = new Element();
  window.document = document;
  class Timeline {
    create() {
      this.timestamp = new Element();
      new Element().appendChild(this.timestamp);
      this.timerule = new Element();
      this.scrollBar = new Element();
      this.markermask = new Element();
    }
  }
  Timeline.tracks = class {
    create() {
      for (const key of ["labels", "videoLabels", "audioLabels", "container"]) this[key] = new Element();
    }
    createTrackLabel() { return new Element(); }
  };
  Timeline.keyframes = class {
    createKeyframeTrack() { return new Element(); }
  };
  window.PZ.ui = { timeline: Timeline };
  runInNewContext(readFileSync(join(__dirname, "../plugins/core/render-time-column.js"), "utf8"),
    { window, WeakRef });
  const timeline = new Timeline();
  timeline.editor = editor;
  timeline.create();
  timeline.tracks = new Timeline.tracks();
  timeline.tracks.timeline = timeline;
  timeline.keyframes = new Timeline.keyframes();
  timeline.keyframes.timeline = timeline;
  timeline.keyframes.labels = new Element();
  timeline.keyframes.container = new Element();
  timeline.tracks.create();
  const header = timeline.timestamp.parentNode;
  // The real header keeps a calc() width, and this track label keeps no inline width at all.
  header.style.width = "calc(100% - 84px)";
  timeline.tracks.audioLabels.style.width = "";
  const widths = [header, timeline.keyframes.labels, timeline.tracks.labels,
    timeline.tracks.videoLabels, timeline.tracks.audioLabels];
  const lefts = [timeline.timerule, timeline.scrollBar, timeline.markermask,
    timeline.keyframes.container, timeline.tracks.container];
  const snapshot = () => [...widths.map(el => el.style.width), ...lefts.map(el => el.style.left)];
  const before = snapshot();
  assert.deepEqual(before, ["calc(100% - 84px)", "200px", "200px", "200px", "",
    "200px", "200px", "200px", "200px", "200px"]);
  const toggle = header.lastElementChild;
  for (let cycle = 1; cycle <= 4; cycle++) {
    toggle.onclick({ stopPropagation() {} });
    assert.equal(api.enabled, true);
    assert.equal(header.style.width, "calc(100% + 32px)");
    assert.equal(timeline.tracks.labels.style.width, "calc(316px)");
    assert.equal(timeline.timerule.style.left, "calc(316px)");
    assert.equal(timeline.tracks.audioLabels.style.width, "");
    toggle.onclick({ stopPropagation() {} });
    assert.equal(api.enabled, false);
    assert.deepEqual(snapshot(), before, `cycle ${cycle} restores the exact gutter`);
  }
  // A width the timeline rewrites while the column is shown survives hiding it.
  toggle.onclick({ stopPropagation() {} });
  timeline.tracks.videoLabels.style.width = "260px";
  toggle.onclick({ stopPropagation() {} });
  assert.equal(timeline.tracks.videoLabels.style.width, "260px");
  assert.equal(header.style.width, "calc(100% - 84px)");
  // The rewritten width becomes the new baseline for the next cycle.
  toggle.onclick({ stopPropagation() {} });
  assert.equal(timeline.tracks.videoLabels.style.width, "calc(376px)");
  toggle.onclick({ stopPropagation() {} });
  assert.equal(timeline.tracks.videoLabels.style.width, "260px");
});

test("cells show both metrics, frame age and cached output", () => {
  const gpu = fakeGpu();
  const h = install(gpu);
  const document = { createElement: () => new Element(), head: null };
  class Element {
    constructor() {
      this.ownerDocument = document;
      this.children = [];
      this.dataset = {};
      this.attributes = new Map();
      this.style = { width: "200px", left: "200px", setProperty: () => {}, removeProperty: () => {} };
    }
    get lastElementChild() { return this.children.at(-1); }
    setAttribute(name, value) { this.attributes.set(name, value); }
    addEventListener() {}
    querySelector() { return null; }
    appendChild(node) { node.parentNode = this; this.children.push(node); }
    insertBefore(node, before) {
      node.parentNode = this;
      this.children.splice(this.children.indexOf(before), 0, node);
    }
    remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); }
  }
  document.head = new Element();
  h.window.document = document;
  class Timeline {
    create() {
      this.timestamp = new Element();
      new Element().appendChild(this.timestamp);
      this.timerule = new Element();
      this.scrollBar = new Element();
      this.markermask = new Element();
    }
  }
  Timeline.tracks = class {
    create() {
      for (const key of ["labels", "videoLabels", "audioLabels", "container"]) this[key] = new Element();
    }
    createTrackLabel() {
      const label = new Element();
      label.appendChild(new Element());
      label.appendChild(new Element());
      return label;
    }
  };
  Timeline.keyframes = class {
    createKeyframeTrack() { return new Element(); }
  };
  h.window.PZ.ui = { timeline: Timeline };
  runInNewContext(readFileSync(join(__dirname, "../plugins/core/render-time-column.js"), "utf8"),
    { window: h.window, WeakRef });
  const timeline = new Timeline();
  timeline.editor = h.editor;
  timeline.create();
  timeline.tracks = new Timeline.tracks();
  timeline.tracks.timeline = timeline;
  timeline.keyframes = new Timeline.keyframes();
  timeline.keyframes.timeline = timeline;
  timeline.keyframes.labels = new Element();
  timeline.keyframes.container = new Element();
  timeline.tracks.create();
  const layer = h.makeLayer({ cost: 7 });
  const track = { getCurrentClip: () => ({ object: layer }) };
  h.sequence.videoTracks = [track];
  const row = timeline.tracks.createTrackLabel(track, 0);
  timeline.timestamp.parentNode.lastElementChild.onclick({ stopPropagation() {} });
  h.draw(layer, 0);
  const cell = row.children[1];
  assert.equal(cell.textContent, "CPU 7.00 ms · GPU —");
  gpu.resolve();
  assert.equal(cell.textContent, "CPU 7.00 · GPU 2.00 ms");
  assert.match(cell.title, /GPU 2\.00 ms timer query/);
  assert.match(cell.title, /GPU frame is current/);
  h.draw(layer, 1);
  assert.equal(cell.textContent, "CPU 7.00 · GPU 2.00 ms");
  assert.match(cell.title, /GPU frame is 1 behind/);
  h.api.cached(h.viewport, 1);
  assert.equal(cell.textContent, "Cached");
});

// The base track label sizes one name column and one auto column per child
// (plugins/core/timeline-track-swipe.js). A timing cell that is removed must
// use the live child count, because a plugin track button can appear or
// disappear while the cell is visible.
function labelHarness() {
  const h = install();
  const document = { createElement: () => new Element(), head: null };
  class Element {
    constructor() {
      this.ownerDocument = document;
      this.children = [];
      this.dataset = {};
      this.attributes = new Map();
      const classes = new Set();
      this.classList = { add: value => classes.add(value), remove: value => classes.delete(value),
        contains: value => classes.has(value) };
      this.style = { width: "200px", left: "200px", gridTemplateColumns: "1fr auto",
        setProperty: () => {}, removeProperty: () => {} };
    }
    get lastElementChild() { return this.children.at(-1); }
    setAttribute(name, value) { this.attributes.set(name, value); }
    addEventListener() {}
    querySelector() { return null; }
    appendChild(node) { node.parentNode = this; this.children.push(node); }
    insertBefore(node, before) {
      node.parentNode = this;
      this.children.splice(this.children.indexOf(before), 0, node);
    }
    remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); }
  }
  document.head = new Element();
  h.window.document = document;
  const baseColumns = row => ["1fr", ...Array(row.children.length - 1).fill("auto")].join(" ");
  class Timeline {
    create() {
      this.timestamp = new Element();
      new Element().appendChild(this.timestamp);
      this.timerule = new Element();
      this.scrollBar = new Element();
      this.markermask = new Element();
    }
  }
  Timeline.tracks = class {
    create() {
      for (const key of ["labels", "videoLabels", "audioLabels", "container"]) this[key] = new Element();
    }
    // The real base label adds its own child count columns; the buttons here
    // stand in for the name, eye, solo, lock and delete controls.
    createTrackLabel() {
      const label = new Element();
      for (let index = 0; index < this.childCount; index++) label.appendChild(new Element());
      label.style.gridTemplateColumns = baseColumns(label);
      return label;
    }
  };
  Timeline.keyframes = class {
    createKeyframeTrack() { return new Element(); }
  };
  h.window.PZ.ui = { timeline: Timeline };
  runInNewContext(readFileSync(join(__dirname, "../plugins/core/render-time-column.js"), "utf8"),
    { window: h.window, WeakRef });
  const timeline = new Timeline();
  timeline.editor = h.editor;
  timeline.create();
  timeline.tracks = new Timeline.tracks();
  timeline.tracks.childCount = 5;
  timeline.tracks.timeline = timeline;
  timeline.keyframes = new Timeline.keyframes();
  timeline.keyframes.timeline = timeline;
  timeline.keyframes.labels = new Element();
  timeline.keyframes.container = new Element();
  timeline.tracks.create();
  const toggle = timeline.timestamp.parentNode.lastElementChild;
  const columns = row => row.style.gridTemplateColumns.trim().replace(/minmax\([^)]*\)/g, "1fr")
    .split(/\s+/).filter(Boolean);
  const track = { getCurrentClip: () => null };
  const label = timeline.tracks.createTrackLabel(track, 0);
  timeline.tracks.childCount = 3;
  const audio = timeline.tracks.createTrackLabel({ getCurrentClip: () => null }, 1);
  return { h, timeline, toggle, columns, label, audio, Element, baseColumns };
}

test("hiding a timing cell sizes the grid from the live children, not a saved template", () => {
  const { h, toggle, columns, label, audio, Element, baseColumns } = labelHarness();
  assert.deepEqual(columns(label), ["1fr", "auto", "auto", "auto", "auto"]);

  toggle.onclick({ stopPropagation() {} });
  assert.equal(h.api.enabled, true);
  assert.equal(label.children.length, 6, "the timing cell joins the five controls");
  assert.equal(columns(label).length, 6);

  // A plugin track button appears while the timing cell is visible. The plugin
  // API resizes the grid from the live children when it decorates the label.
  label.insertBefore(new Element(), label.children[1]);
  label.style.gridTemplateColumns = baseColumns(label);
  assert.equal(label.children.length, 7);
  assert.equal(columns(label).length, 7);

  // Turning Render Time off removes the cell and must keep six columns.
  // Restoring the template saved before the cell appeared leaves five.
  toggle.onclick({ stopPropagation() {} });
  assert.equal(h.api.enabled, false);
  assert.equal(label.children.length, 6);
  assert.equal(columns(label).length, 6, "six children keep six columns after the cell is removed");

  // The same rule when a button disappears while the timing cell is visible.
  toggle.onclick({ stopPropagation() {} });
  assert.equal(label.children.length, 7);
  label.children[1].remove();
  label.style.gridTemplateColumns = baseColumns(label);
  assert.equal(label.children.length, 6);
  toggle.onclick({ stopPropagation() {} });
  assert.equal(label.children.length, 5);
  assert.equal(columns(label).length, 5);

  // An audio row has no timing cell and no dynamic buttons, so it must not change.
  assert.deepEqual(columns(audio), ["1fr", "auto", "auto"]);
});
