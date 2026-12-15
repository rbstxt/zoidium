"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../plugins/core/video-decode-hint.js"), "utf8");

function loadModule() {
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(source, sandbox);
  return sandbox.module.exports;
}

// A media element whose currentTime rejects non-finite values like the
// browser's restricted double, and whose duration starts unknown (Infinity),
// as Chrome reports for a WebM saved by MediaRecorder.
function element(tag) {
  let time = 0;
  return {
    tag, preload: "", src: "", duration: Infinity, videoWidth: 0, videoHeight: 0, readyState: 0,
    seeks: [], removed: [], loads: 0,
    onerror: null, onloadedmetadata: null, onloadeddata: null, onseeked: null, ondurationchange: null,
    get currentTime() { return time; },
    set currentTime(value) {
      if (!Number.isFinite(value)) throw new TypeError("The provided double value is non-finite.");
      time = value; this.seeks.push(value);
    },
    canPlayType: () => "maybe",
    removeAttribute(name) { this.removed.push(name); },
    load() { this.loads += 1; },
  };
}

test("a recorded WebM with no header duration still imports as a video clip", async () => {
  const api = loadModule(), elements = [];
  const installed = api.createLoadVideoWithDecodeHint({
    document: { createElement(tag) { const made = element(tag); elements.push(made); return made; } },
    schedule: () => 1, unschedule() {},
    generateThumbnail: () => Promise.resolve("thumbnail"),
    notify() { throw new Error("no warning expected"); },
  });
  const asset = { key: "rec", filename: "recording.webm", file: { type: "video/webm" }, url: "blob:rec" };
  const pending = installed.loadVideoWithDecodeHint(asset);
  const video = elements[0];
  video.videoWidth = 1280; video.videoHeight = 720; video.readyState = 1;
  video.onloadedmetadata();
  assert.deepEqual(video.seeks, [api.SEEK_PAST_END], "the probe reads to the end to learn the duration");
  // Chrome reports the real duration once it has read the end.
  video.duration = 4;
  video.ondurationchange();
  assert.deepEqual(video.seeks, [api.SEEK_PAST_END, 0.4], "the thumbnail seek uses the known duration");
  video.onseeked();
  const clip = await pending;
  assert.equal(clip.length, 120);
  assert.deepEqual(JSON.parse(JSON.stringify(clip.object.properties)), { resolution: [1280, 720] });
  assert.equal(asset.length, 4);
});

test("a recorded WebM's audio becomes a clip of its real length, not an infinite one", async () => {
  const api = loadModule(), audio = element("audio");
  const load = api.createLoadAudio({ createElement: () => audio });
  const asset = { key: "rec", filename: "recording.webm", file: { type: "video/webm" }, url: "blob:rec" };
  const pending = load(asset);
  audio.onloadeddata();
  assert.deepEqual(audio.seeks, [api.SEEK_PAST_END]);
  // The seek to the end can report the duration before durationchange runs.
  audio.duration = 2.5;
  audio.onseeked();
  const clip = await pending;
  assert.equal(clip.length, 75);
  assert.equal(asset.length, 2.5);
  assert.equal(audio.ondurationchange, null);
  assert.equal(audio.onseeked, null);
});

test("a file with a header duration skips the read to the end", () => {
  const api = loadModule(), video = element("video");
  video.duration = 3;
  let ran = 0;
  api.whenDurationKnown(video, () => { ran += 1; });
  assert.equal(ran, 1);
  assert.deepEqual(video.seeks, []);
});
