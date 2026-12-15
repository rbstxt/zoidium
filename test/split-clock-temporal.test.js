"use strict";
// A split or a start trim must not change what a time effect shows. Each test
// compares one clip of 100 frames with the same clip cut at frame 30.
const test = require("node:test");
const assert = require("node:assert/strict");
const { host } = require("./helpers/temporal-sampler-host.cjs");
const speedMath = require("../plugins/native-fx/time-remap/math.js");
const { installStartOffset } = require("../plugins/core/composite-video-materials.js");

const START = 10, CUT = 30, LENGTH = 100;
const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} instead of ${expected}`);

// The clip's own time row: one key at each end, held outside them like CM3.
function clipTime(from, length) {
  const keyframes = [{ frame: 0, value: from / 30 }, { frame: length, value: (from + length) / 30 }];
  return { animated: false, keyframes,
    get: f => (from + Math.min(length, Math.max(0, f))) / 30 };
}

// `half` is "whole", "left" or "right". The other half is the neighbour clip.
function project(half, operatorFor) {
  const h = host(false), clip = h.ownerClip;
  const from = half === "right" ? CUT : 0, length = half === "left" ? CUT : LENGTH - from;
  Object.assign(clip, { start: START + from, length, media: { url: "video" } });
  clip.properties = { time: clipTime(from, length) };
  if (half === "right") clip.properties.zoidiumClockOffset = CUT;
  if (half === "left") clip.properties.zoidiumClockEnd = LENGTH;
  const other = { start: half === "left" ? START + CUT : START, length: half === "left" ? LENGTH - CUT : CUT,
    media: clip.media, object: { effects: [] }, properties: { time: { get: () => assert.fail("decoded the neighbour clip") } } };
  const clips = half === "whole" ? [clip] : half === "left" ? [clip, other] : [other, clip];
  const track = h.sequence.videoTracks[0];
  track.clips = clips;
  track.getCurrentClip = frame => clips.find(c => frame >= c.start && frame < c.start + c.length) || null;
  h.sequence.videoSchedules[0].items = clips.map(c => ({ start: c.start, length: c.length, clip: c, media: c.media }));
  clip.parentProject = { sequence: h.sequence };
  h.PZ.schedule.prototype.update = function update(frame) {
    this.currentItem = this.items.find(i => frame >= i.start && frame < i.start + i.length) || null;
  };
  if (operatorFor) {
    h.source.effects.unshift({ update() {}, _zoidiumTemporal: { getOperator: (_effect, frame) => operatorFor(from, frame) } });
  }
  return { ...h, clip, from };
}

const row = (get, keyframes) => ({ expression: null, keyframes, get });
// A speed that rises from 0 to 200 percent over the whole clip. Its keys move
// with the cut like every other key.
const ramp = from => row(f => 2 * (f + from), [{ frame: -from, value: 0 }, { frame: LENGTH - from, value: 200 }]);
const operators = {
  "constant speed": speed => from => ({ kind: "time-remap", enabled: true,
    map: speedMath.speedMap(row(() => speed, null), { offset: from }).map }),
  "speed ramp": () => from => ({ kind: "time-remap", enabled: true, map: speedMath.speedMap(ramp(from), { offset: from }).map }),
  "posterize": fps => from => ({ kind: "posterize-time", enabled: true, fps, clockOffset: from }),
  "time offset": offsetFrames => () => ({ kind: "time-offset", enabled: true, offsetFrames }),
};
const cases = [["constant speed", 50], ["constant speed", 200], ["constant speed", -40], ["speed ramp"],
  ["posterize", 7], ["posterize", 12.5], ["time offset", -12], ["time offset", 40]];

for (const [name, value] of cases) {
  test(`a cut keeps the picture: ${name} ${value ?? ""}`, async () => {
    const make = () => operators[name](value);
    const whole = project("whole", make()), left = project("left", make()), right = project("right", make());
    for (let frame = START; frame < START + LENGTH; frame += 1) {
      const half = frame < START + CUT ? left : right;
      const expected = whole.state.mapLayerFrame(whole.source, frame - START).sourceFrame;
      const actual = half.state.mapLayerFrame(half.source, frame - half.clip.start).sourceFrame + half.from;
      near(actual, expected, `source frame at ${frame}`);
      for (const h of [whole, half]) {
        const schedule = new h.PZ.schedule(0);
        schedule.items = h.sequence.videoSchedules[0].items;
        schedule.el = {};
        h.clip.prepare = async () => {};
        h.state.originalSchedulePrepare = async function (projectFrame) {
          this.update(projectFrame);
          const { start, clip } = this.currentItem;
          await this.decodeFrame(clip.properties.time.get(projectFrame - start));
        };
        await schedule.prepare(frame, { sequence: h.sequence });
      }
      near(half.decoded.at(-1), whole.decoded.at(-1), `decoded frame at ${frame}`);
    }
  });
}

test("a cut keeps the frames that Echo and similar effects read", async () => {
  for (const request of [{ count: 3, offsetFrames: -7, startOpacity: 1, decay: 1 }, { frames: [-60, -4, 5, 25, 90] }]) {
    for (const [half, frame] of [["right", 42], ["right", 60], ["left", 35], ["left", 12]]) {
      const results = [];
      for (const part of ["whole", half]) {
        const h = project(part);
        h.effect._zoidiumFrameSampler.getRequest = () => ({ enabled: true, ...request });
        h.decoded.length = 0;
        await h.state.prepareFrameSamples(h.effect, frame - h.clip.start, {});
        results.push(h.decoded.map(f => Math.round(f * 1e6) / 1e6));
      }
      assert.ok(results[0].length);
      assert.deepEqual(results[1], results[0], `${half} half at ${frame}`);
    }
  }
});

test("a clip without the saved cut keeps its old bounds", () => {
  const right = project("right", operators["time offset"](-12));
  delete right.clip.properties.zoidiumClockOffset;
  assert.equal(right.state.mapLayerFrame(right.source, 5).sourceFrame, 0);
});

test("steps in project time ignore the cut of an adjustment layer", () => {
  const h = host(true);
  const posterize = { update() {}, _zoidiumTemporal: { getOperator: () =>
    ({ kind: "posterize-time", enabled: true, fps: 7, clockOffset: 3 }) } };
  h.owner.effects.unshift(posterize);
  h.sequence.videoTracks[0].clips = [h.source.clip]; h.sequence.videoTracks[1].clips = [h.ownerClip];
  const expected = Math.floor(40 / 30 * 7 + 1e-9) / 7 * 30;
  near(h.state.mapLayerFrame(h.source, 30).projectFrame, expected, "project frame");
});

test("a start moved to the left continues a speed ramp backwards", () => {
  const at = speed => speedMath.speedMap(speed, { offset: -10, cache: { signature: null, prefix: [0] } });
  near(at(row(() => 50, null)).map(4), 7, "constant");
  near(at(row(f => f <= 10 ? 50 : 100, [{ frame: 10, value: 50 }, { frame: 20, value: 100 }])).map(4), 7, "curve");
});

// A Video material on an object in the clip. CM3 schedules it by its Start offset.
function materialProject(half, startOffset, mediaStart = 0) {
  const h = project(half), from = half === "right" ? CUT : 0, schedule = h.sequence.videoSchedules[0];
  h.clip.properties.time = clipTime(from + mediaStart, h.clip.length);
  const PZ = { clip: h.PZ.clip, schedule: { scheduleItem(_sequence, _schedules, item) { schedule.items.push(item); } } };
  installStartOffset(PZ);
  schedule.items = [];
  for (const clip of h.sequence.videoTracks[0].clips || [h.clip]) {
    const list = { startOffset: { value: startOffset }, zoidiumClockOffset: clip.properties.zoidiumClockOffset };
    const obj = { properties: list, threeObj: {}, tryGetParentOfType: () => clip };
    if (clip.length > startOffset || list.zoidiumClockOffset) PZ.schedule.scheduleItem(h.sequence, [], {
      start: clip.start + startOffset, length: clip.length - startOffset, media: clip.media, clip, obj });
  }
  // CM3 loads the video 60 frames early and shows its first frame until then.
  schedule.padding = 60;
  h.PZ.schedule.prototype.update = function update(frame) {
    this.currentItem = this.items.find(i => frame >= i.start - 60 && frame < i.start + i.length) || null;
  };
  return h;
}

test("a cut keeps the Video material frames that Echo and similar effects read", async () => {
  // The last tap of the second request falls into the wait of the Start offset.
  for (const request of [{ count: 3, offsetFrames: -7, startOpacity: 1, decay: 1 }, { frames: [-40, -4, 5, 25] }]) {
    for (const startOffset of [0, 12, 45]) {
      for (const [half, frame] of [["right", 42], ["right", 70], ["left", 35]]) {
        if (frame < START + startOffset) continue;
        const results = [];
        for (const part of ["whole", half]) {
          const h = materialProject(part, startOffset, 20);
          h.effect._zoidiumFrameSampler.getRequest = () => ({ enabled: true, ...request });
          h.decoded.length = 0;
          await h.state.prepareFrameSamples(h.effect, frame - h.clip.start, {});
          results.push(h.decoded.map(f => Math.round(f * 1e6) / 1e6));
        }
        assert.ok(results[0].length);
        assert.deepEqual(results[1], results[0], `${half} half at ${frame}, start offset ${startOffset}`);
      }
    }
  }
});
