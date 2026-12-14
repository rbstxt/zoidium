"use strict";

// The encoder treats the requested bitrate as a mean target and stops far below
// it once simple frames reach its best quality. The finished page states the
// measured average, so the Bitrate setting does not look ignored.

const assert = require("node:assert/strict");
const test = require("node:test");

const { describeVideoBitrate } = require("../plugins/mp4-export/export-math.js");

test("an average far below the target explains why", () => {
  assert.equal(describeVideoBitrate({ bytes: 3750000, seconds: 2, target: 128e6 }),
    "Average video bitrate: 15 Mbps (target 128 Mbps). Simple or still frames need less data than the target, " +
    "so a higher Bitrate setting may not change the quality.");
});

test("an average near the target states only the numbers", () => {
  assert.equal(describeVideoBitrate({ bytes: 6000000, seconds: 6, target: 8.5e6 }),
    "Average video bitrate: 8 Mbps (target 8.5 Mbps).");
  assert.equal(describeVideoBitrate({ bytes: 100000, seconds: 1, target: 1e6 }),
    "Average video bitrate: 800 kbps (target 1 Mbps).");
});

test("a fallback encoder without packet sizes reports nothing", () => {
  for (const stats of [null, undefined, { bytes: 0, seconds: 1, target: 1 }, { bytes: 1, seconds: 0, target: 1 }, { bytes: 1, seconds: 1 }]) {
    assert.equal(describeVideoBitrate(stats), null);
  }
});
