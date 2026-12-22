"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

function loadCoreScript(name, PZ) {
  const source = fs.readFileSync(path.join(__dirname, "../plugins/core", name), "utf8");
  new Function("PZ", source)(PZ);
}

function preciseTimeFixture(original) {
  const calls = [];
  const controls = {};
  if (original !== undefined) {
    controls.getTimeString = function (seconds) {
      calls.push(seconds);
      return original.call(this, seconds);
    };
  }
  const PZ = { ui: { controls } };
  loadCoreScript("precise-time-left.js", PZ);
  return { PZ, controls, calls, get: seconds => PZ.ui.controls.getTimeString(seconds) };
}

test("precise remaining time formats zero, negative, fractional and long durations exactly", () => {
  const f = preciseTimeFixture(seconds => "native:" + String(seconds));
  const cases = [
    [0, "0 seconds"],
    [0.001, "1 second"],
    [0.5, "1 second"],
    [1, "1 second"],
    [2, "2 seconds"],
    [59.1, "1 minute"],
    [60, "1 minute"],
    [61, "1 minute 1 second"],
    [119.2, "2 minutes"],
    [3599, "59 minutes 59 seconds"],
    [3600, "1 hour"],
    [3601, "1 hour 1 second"],
    [3661, "1 hour 1 minute 1 second"],
    [7200.1, "2 hours 1 second"],
    [-5, "0 seconds"],
    [-0.25, "0 seconds"],
  ];
  for (const [seconds, expected] of cases) assert.equal(f.get(seconds), expected, String(seconds));
  assert.equal(f.calls.length, 0);
});

test("precise remaining time delegates unknown values and handles a missing native formatter", () => {
  const f = preciseTimeFixture(seconds => "native:" + String(seconds));
  assert.equal(f.get(undefined), "native:undefined");
  assert.equal(f.get(NaN), "native:NaN");
  assert.equal(f.get(Infinity), "native:Infinity");
  assert.deepEqual(f.calls, [undefined, NaN, Infinity]);

  const bare = preciseTimeFixture();
  assert.equal(bare.get(undefined), "calculating...");
  assert.equal(bare.get(Number.NaN), "calculating...");
  assert.equal(bare.get(Infinity), "calculating...");
  assert.equal(bare.get(12), "12 seconds");
  assert.equal(bare.controls.__zoidiumPreciseTimeLeft, true);

  const first = bare.controls.getTimeString;
  loadCoreScript("precise-time-left.js", bare.PZ);
  assert.equal(bare.controls.getTimeString, first, "loading twice does not wrap the formatter again");
  assert.equal(bare.get(12), "12 seconds");
});

function mediaFixture({ rate = 30, rateThrows = false, editorSequence = true, globalSequence = null } = {}) {
  class Media {
    async loadVideo(asset) {
      this.videoCalls = (this.videoCalls || 0) + 1;
      this.loadedVideo = asset;
      return asset ? { type: 0, length: 999, asset } : null;
    }
    async loadAudio(asset) {
      this.audioCalls = (this.audioCalls || 0) + 1;
      this.loadedAudio = asset;
      return asset ? { type: 1, length: 999, asset } : null;
    }
  }
  const sequence = { properties: { rate: { get() { if (rateThrows) throw new Error("rate unavailable"); return rate; } } } };
  const PZ = { ui: { media: Media } };
  const previousCM = globalThis.CM;
  if (!editorSequence) globalThis.CM = globalSequence ? { sequence: globalSequence } : undefined;
  loadCoreScript("project-media-fps.js", PZ);
  const panel = new Media();
  if (editorSequence) panel.editor = { sequence };
  return { PZ, Media, panel, sequence, restore() {
    if (previousCM === undefined) delete globalThis.CM;
    else globalThis.CM = previousCM;
  } };
}

test("media clips use the project frame rate and floor fractional durations", async () => {
  const f = mediaFixture({ rate: 24 });
  try {
    const clip = await f.panel.loadVideo({ length: 2.1 });
    assert.equal(clip.length, 50);
    const audio = await f.panel.loadAudio({ length: 1.05 });
    assert.equal(audio.length, 25);
    assert.equal(f.panel.videoCalls, 1);
    assert.equal(f.panel.audioCalls, 1);
  } finally { f.restore(); }

  const fractional = mediaFixture({ rate: 23.976 });
  try {
    const clip = await fractional.panel.loadVideo({ length: 2 });
    assert.equal(clip.length, 47);
  } finally { fractional.restore(); }
});

test("media frame rate falls back to 30 fps for missing, zero, negative and invalid rates", async () => {
  for (const rate of [undefined, 0, -24, Number.NaN, Infinity]) {
    const f = mediaFixture({ rate });
    try {
      const clip = await f.panel.loadVideo({ length: 1.5 });
      assert.equal(clip.length, 45, String(rate));
    } finally { f.restore(); }
  }
  const noRate = mediaFixture();
  try {
    noRate.sequence.properties = {};
    assert.equal((await noRate.panel.loadVideo({ length: 2 })).length, 60);
  } finally { noRate.restore(); }

  const globalSequence = { properties: { rate: { get: () => 60 } } };
  const fallback = mediaFixture({ editorSequence: false, globalSequence });
  try {
    assert.equal((await fallback.panel.loadAudio({ length: 0.5 })).length, 30);
  } finally { fallback.restore(); }

  const noSequence = mediaFixture({ editorSequence: false, globalSequence: null });
  try {
    assert.equal((await noSequence.panel.loadVideo({ length: 1 })).length, 30);
  } finally { noSequence.restore(); }
});

test("media frame rate keeps zero and invalid durations safe and rounds fractional ones", async () => {
  const f = mediaFixture({ rate: 30 });
  try {
    assert.equal((await f.panel.loadVideo({ length: 0 })).length, 0);
    assert.equal((await f.panel.loadVideo({ length: 0.1 })).length, 3);
    assert.equal((await f.panel.loadAudio({ length: 1.999 })).length, 59);
    assert.equal((await f.panel.loadVideo({ length: -2 })).length, 0, "a negative duration never produces a negative clip length");
    assert.equal((await f.panel.loadVideo({ length: Number.NaN })).length, 999);
    assert.equal((await f.panel.loadAudio({ length: Infinity })).length, 999);
    assert.equal(await f.panel.loadVideo(null), null);
    assert.equal(await f.panel.loadVideo(undefined), null);
    const video = f.Media.prototype.loadVideo;
    const audio = f.Media.prototype.loadAudio;
    loadCoreScript("project-media-fps.js", f.PZ);
    assert.equal(f.Media.prototype.loadVideo, video, "loading twice keeps the same wrappers");
    assert.equal(f.Media.prototype.loadAudio, audio, "loading twice keeps the same wrappers");
    assert.equal((await f.panel.loadVideo({ length: 1 })).length, 30);
  } finally { f.restore(); }
});

test("a second export from the same options page has the current project length", () => {
  const node = () => ({ classList: { add() {} }, style: {}, setAttribute() {}, appendChild() {}, listeners: {},
    querySelectorAll: () => [], addEventListener(type, fn) { this.listeners[type] = fn; } });
  const PZ = { ui: { export: { device: class { createOptionsPage() { return node(); } } } } };
  global.document = { createElement: node };
  try { loadCoreScript("export-fps.js", PZ);
    const sequence = { length: 180, properties: { rate: { get: () => 30 } } };
    const device = Object.assign(new PZ.ui.export.device(), { editor: { sequence }, params: { rate: 60, length: 360 } });
    const page = device.createOptionsPage();
    sequence.length = 300;
    page.listeners.click();
    assert.equal(device.params.length, 600);
  } finally { delete global.document; }
});
