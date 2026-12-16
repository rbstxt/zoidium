"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { PNG_SEQUENCE, isPngSequence, frameName, createPngSequenceJob } = require("../plugins/mp4-export/png-sequence-export.js");

function harness(params, { drawn = () => {}, encode = n => new Blob(["image " + n], { type: "image/png" }) } = {}) {
  const frames = [], archives = [];
  const canvas = { width: 4, height: 2, toBlob(callback, type) { assert.equal(type, "image/png"); callback(encode(frames.length)); } };
  const scope = { ZoidiumAssetRegistryParts: { zip: { async create(entries) { archives.push(entries.slice()); return new Blob(["zip"], { type: "application/zip" }); } } } };
  const exporter = {
    params: { format: PNG_SEQUENCE, start: 10, length: 4, rate: 30, ...params }, failed: [],
    renderer: { domElement: canvas }, sequence: { properties: { rate: { get: () => 30 } } },
    async renderVideoFrame() { frames.push(this.frame); drawn(frames.length); },
    failExportFrame(error) { this.failed.push(error.name); },
  };
  return { scope, exporter, frames, archives };
}

test("frame names start at 1 and sort in order", () => {
  assert.deepEqual([frameName(0, 5), frameName(99, 100), frameName(0, 12345)], ["frame_0001.png", "frame_0100.png", "frame_00001.png"]);
  assert.equal(isPngSequence({ format: PNG_SEQUENCE }), true);
  assert.equal(isPngSequence({ format: "png" }), false);
});

test("the job stores one image for each output frame", async () => {
  const { scope, exporter, frames, archives } = harness({ rate: 60 });
  const previews = [];
  const blob = await createPngSequenceJob(scope, exporter, { onFrame: canvas => previews.push(canvas.width) }).run();
  assert.equal(blob.type, "application/zip");
  assert.deepEqual(frames, [10, 10.5, 11, 11.5]);
  assert.deepEqual(archives[0].map(entry => entry.path), ["frame_0001.png", "frame_0002.png", "frame_0003.png", "frame_0004.png"]);
  assert.equal(await archives[0][2].blob.text(), "image 3");
  assert.deepEqual([exporter.framesRendered, exporter.totalFrames, previews.length], [4, 4, 4]);
});

test("cancel ends the job with an abort and writes no archive", async () => {
  let job;
  const { scope, exporter, frames, archives } = harness({}, { drawn: count => { if (count === 2) job.cancel(); } });
  job = createPngSequenceJob(scope, exporter, null);
  await assert.rejects(job.run(), { name: "AbortError" });
  assert.deepEqual([frames.length, archives.length, exporter.failed], [2, 0, ["AbortError"]]);
});

test("a frame that the browser cannot encode stops the export with its number", async () => {
  const { scope, exporter, archives } = harness({}, { encode: n => n === 3 ? null : new Blob(["x"], { type: "image/png" }) });
  await assert.rejects(createPngSequenceJob(scope, exporter, null).run(), /frame 3 as PNG/);
  assert.deepEqual([archives.length, exporter.failed], [0, ["Error"]]);
});

test("the export stops before the archive passes 4 GB", async () => {
  const { scope, exporter, frames } = harness({}, { encode: () => ({ type: "image/png", size: 2 ** 31 }) });
  await assert.rejects(createPngSequenceJob(scope, exporter, null).run(), /larger than 4 GB at frame 2 of 4/);
  assert.equal(frames.length, 2);
});
