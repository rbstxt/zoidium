"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const { host } = require("./helpers/editor-identity-host.cjs");
const patch = fs.readFileSync(require.resolve("../plugins/core/timeline-repaint.js"), "utf8");

// Counts the text writes, whichever property makes them.
function element(extra) {
  let text = "";
  const set = value => { text = String(value); el.writes++; };
  const el = { style: {}, writes: 0, ...extra };
  el.firstChild = { get data() { return text; }, set data(value) { set(value); } };
  for (const name of ["innerText", "textContent"]) Object.defineProperty(el, name, { get: () => text, set });
  return el;
}
function timelineFor(prototype) {
  return Object.assign(Object.create(prototype), { zoom: .3, timeFormat: 2, selectionStart: 12, scrolled: [],
    editor: { playback: { currentFrame: 40, speed: 0, frameRate: 30, get currentTime() { return this.currentFrame / 30; } } },
    scrollBar: { scrollLeft: 0, clientWidth: 900 }, timestamp: element(), cursor: element(), selectionShadow: element(),
    timelabels: Array.from({ length: 5 }, () => element()),
    markers: [element({ pz_marker: { frame: 60, value: "intro" } })], keyframes: { update() {} }, tracks: { update() {} } });
}
const read = view => JSON.stringify([view.timestamp, view.cursor, view.selectionShadow, ...view.timelabels, ...view.markers]
  .map(el => [el.innerText, parseFloat(el.style.left).toFixed(4), parseFloat(el.style.width).toFixed(4)]));

test("the ruler shows what CM3 shows and rewrites labels only when the view changes", () => {
  const context = host();
  context.requestAnimationFrame = () => 0;
  const { timeline } = context.PZ.ui, native = timelineFor({ ...timeline.prototype });
  vm.runInContext(patch, context);
  const view = timelineFor(timeline.prototype), both = change => { for (const one of [native, view]) { change(one); one.update(); } };
  for (const zoom of [.01, .3, 1, 7]) for (const scrollLeft of [0, 333, 5000]) for (const timeFormat of [0, 1, 2]) {
    both(one => { Object.assign(one, { zoom, timeFormat }); one.scrollBar.scrollLeft = scrollLeft; });
    assert.equal(read(view), read(native), [zoom, scrollLeft, timeFormat].join());
  }
  const writes = () => [...view.timelabels, ...view.markers].reduce((sum, el) => sum + el.writes, 0), before = writes();
  both(one => { one.editor.playback.currentFrame = 41; });
  assert.equal(writes(), before, "a moved playhead leaves labels and markers alone");
  assert.equal(read(view), read(native));
  const counted = view.timestamp.writes;
  both(() => {});
  assert.equal(view.timestamp.writes, counted, "a playhead at rest leaves the frame counter alone");
  both(one => { one.markers[0].pz_marker.value = "outro"; });
  assert.equal(read(view), read(native), "a renamed marker is shown");
  both(one => { one.timelabels.push(element()); });
  assert.equal(read(view), read(native), "a label added by a wider panel is filled");
});

test("the audio meter rests in silence and wakes for playback", () => {
  const context = host();
  context.requestAnimationFrame = () => 0;
  vm.runInContext(patch, context);
  let reads = 0, level = 255;
  const playback = { speed: 1 };
  const meter = Object.assign(Object.create(context.PZ.ui.audioMeter.prototype), { peak: 0, audioData: new Uint8Array(4),
    analyzer: { getByteTimeDomainData(data) { reads++; data.fill(level); } }, ampEl: { style: {} }, peakEl: { style: {} }, editor: { playback } });
  meter.update();
  assert.ok(meter.peak > .9);
  playback.speed = 0; level = 128;
  for (let i = 0; i < 300; i++) meter.update();
  assert.equal(meter.peak, 0);
  assert.equal(meter.peakEl.style.bottom, "0%");
  const settled = reads;
  meter.update();
  assert.equal(reads, settled);
  playback.speed = 1; meter.update();
  assert.equal(reads, settled + 1);
});

test("a click that changes the selection rebuilds the panels once", () => {
  const context = host(), { PZ } = context;
  PZ.ui.timeline.tracks.prototype.clipDragStart = function () {
    this.ctx.selection.splice(0, 1);
    this.ctx.selection.splice(0, 0, "second");
  };
  vm.runInContext(patch, context);
  const selection = new PZ.objectList(null, PZ.clip), seen = [];
  selection.push("first");
  selection.onListChanged.watch(() => seen.push([...selection].join()));
  PZ.ui.timeline.tracks.prototype.clipDragStart.call({ ctx: { selection } });
  assert.deepEqual(seen, ["second"]);
  selection.push("third");
  assert.equal(seen.length, 2, "later changes are reported as usual");
});

test("timeline scroll sync skips unchanged scrollLeft writes and audioMeter reorders once while idle", () => {
  const context = host(), { PZ } = context;
  let rafs = 0, timers = [];
  context.requestAnimationFrame = () => ++rafs;
  context.setTimeout = fn => { timers.push(fn); return timers.length; };
  vm.runInContext(patch, context);
  const trackScroll = () => {
    let value = 0, writes = 0;
    return {
      get scrollLeft() { return value; },
      set scrollLeft(v) { value = v; writes++; },
      get writes() { return writes; },
    };
  };
  const timeline = { scrollBar: { scrollLeft: 120 } };
  const kf = { timeline, container: trackScroll() };
  PZ.ui.timeline.keyframes.prototype.update.call(kf);
  PZ.ui.timeline.keyframes.prototype.update.call(kf);
  assert.equal(kf.container.writes, 1);

  let waveformDraws = 0;
  const tr = { timeline, videoContainer: trackScroll(), audioContainer: trackScroll(), waveform: { render() { waveformDraws++; } } };
  PZ.ui.timeline.tracks.prototype.update.call(tr);
  PZ.ui.timeline.tracks.prototype.update.call(tr);
  assert.equal(tr.videoContainer.writes, 1);
  assert.equal(tr.audioContainer.writes, 1);
  assert.equal(waveformDraws, 2);

  const meter = Object.assign(Object.create(PZ.ui.audioMeter.prototype), {
    peak: 0, _updateFn() {}, editor: { enabled: true, playback: { speed: 0 } },
  });
  meter.update();
  assert.equal(timers.length, 1, "first idle tick defers audioMeter to the end of the rAF queue");
  assert.equal(rafs, 0);
  timers.shift()();
  assert.equal(rafs, 1);
  meter.update();
  assert.equal(timers.length, 0, "subsequent idle ticks reschedule directly");
  assert.equal(rafs, 2);
});
