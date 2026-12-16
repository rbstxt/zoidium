"use strict";
// Video and audio in a composition must play at the same media time as the same
// clip in Main. Runs the Precomp+ scheduling on CM3's own classes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { host } = require("./helpers/editor-identity-host.cjs");
const root = path.resolve(__dirname, "..");
const cache = process.env.ZOIDIUM_RESOURCE_DIR || path.join(root, ".zoidium-resources");
const START = 10, LENGTH = 60, KEY = "a".repeat(32);

async function setup() {
  const c = host(), { PZ } = c;
  c.DOMAIN = "";
  c.requestAnimationFrame = () => 0;
  c.fetch = async () => ({ text: async () => "" });
  for (const file of ["clip-keyframe-shift", "composite-video-materials"]) {
    vm.runInContext(fs.readFileSync(path.join(root, "plugins/core", file + ".js"), "utf8"), c);
  }
  const script = fs.readFileSync(path.join(cache, "material/video.js"), "utf8");
  PZ.material.fnList.video = Promise.resolve(vm.runInContext(`(function () { ${script}\n})`, c));
  const load = name => {
    const module = { exports: {} }, source = fs.readFileSync(path.join(root, "plugins/precomp-plus", name), "utf8");
    vm.runInContext("(function (module, exports, require) { " + source + "\n})", c)(module, module.exports, load);
    return module.exports;
  };
  const nested = load("./comps-nested.js"), analyze = PZ.schedule.analyzeSequence;
  PZ.schedule.analyzeSequence = sequence => (sequence.precomp ? nested.analyzeVideo(sequence) : analyze.call(PZ.schedule, sequence));
  const settle = () => new Promise(setImmediate);
  const project = async (clips, media = []) => {
    const result = new PZ.project();
    result.load({ assets: { [KEY]: { sha256: KEY, source: 0, external: false, size: 1, filename: "a.webm" } }, media: [],
      sequence: { length: 100, properties: { resolution: [320, 180], rate: 30 }, videoTracks: [{ type: 0, clips: [] }], audioTracks: [], clipLinks: { links: {}, seed: 0 } } });
    Object.defineProperty(result, "media", { value: media.map(([id, data]) => ({ comp: { id }, loaded: true, data, properties: {} })) });
    const track = result.sequence.videoTracks[0];
    result.sequence.precomp = true;
    for (const data of JSON.parse(JSON.stringify(clips))) {
      const clip = PZ.clip.create(0, data.object.type);
      track.clips.push(clip);
      clip.load(data);
    }
    PZ.schedule.analyzeSequence(result.sequence);
    for (let i = 0; i < 5; i += 1) await settle();
    return result;
  };
  const { load: loadComposite } = PZ.layer.composite.prototype;
  PZ.layer.composite.prototype.load = function (data) {
    const result = loadComposite.call(this, data);
    if (data?.compId) nested.adoptCompLayer(this, data);
    return result;
  };
  return { PZ, project };
}

const video = ({ startOffset = 0, clock = 0, start = START, length = LENGTH, time } = {}) => ({ start, length, properties: time ? { time } : {}, object: { type: 4, properties: {}, effects: [],
  objects: [{ type: 0, objectType: 1, properties: {}, material: { type: "video", properties: { video: KEY, startOffset, ...(clock ? { zoidiumClockOffset: clock } : {}) } } }] } });
const use = (compId, start, length, offset = 0) => ({ start, length, properties: {}, object: { type: 2, compId, offset, properties: {}, effects: [], objects: [] } });
const tracks = (...clips) => [{ type: 0, clips }];

// The media time that the schedules decode for each frame, or null without one.
function mediaTimes(project, schedules = project.sequence.videoSchedules) {
  const items = schedules.flatMap(schedule => schedule.items).filter(item => item.media);
  return Array.from({ length: 100 }, (_, frame) => {
    const found = items.filter(item => frame >= item.start && frame < item.start + item.length);
    assert.ok(found.length < 2, "one item at frame " + frame);
    return found.length ? Math.round(found[0].clip.properties.time.get(frame - found[0].start) * 1e6) / 1e6 : null;
  });
}

const ramp = { animated: true, keyframes: [{ frame: 0, value: 0, tween: 1 }, { frame: LENGTH, value: 1, tween: 1 }] };
for (const [startOffset, time] of [[0], [12], [12, ramp]]) {
  test(`a Video material in a composition plays like in Main, start offset ${startOffset}${time ? ", animated time" : ""}`, async () => {
    const { project } = await setup();
    const clip = video({ startOffset, time }), expected = mediaTimes(await project([clip]));
    assert.equal(expected.indexOf(0), START + startOffset);
    const same = async (message, clips, media) => assert.deepEqual(mediaTimes(await project(clips, media)), expected, message);
    await same("whole", [use("a", 0, 100)], [["a", tracks(clip)]]);
    await same("the composition clip is cut", [use("a", 0, 15), use("a", 15, 25, 15), use("a", 40, 60, 40)], [["a", tracks(clip)]]);
    await same("inside two compositions", [use("b", 5, 95)], [["a", tracks(clip)], ["b", tracks(use("a", 0, 20, 5), use("a", 20, 80, 25))]]);
    if (time) return;
    const right = { ...video({ startOffset, clock: 8, start: START + 8, length: LENGTH - 8 }) };
    right.properties.time = { animated: false, keyframes: [{ frame: 0, value: 8 / 30, tween: 1 }, { frame: LENGTH - 8, value: LENGTH / 30, tween: 1 }] };
    const left = video({ startOffset, length: 8 });
    await same("the nested clip is cut", [use("a", 0, 100)], [["a", tracks(left, right)]]);
    await same("both are cut", [use("a", 0, 20), use("a", 20, 80, 20)], [["a", tracks(left, right)]]);
  });
}

test("a Video material in a composition has one schedule item per use", async () => {
  const { PZ, project } = await setup();
  const result = await project([use("a", 0, 30), use("a", 30, 70, 30)], [["a", tracks(video())]]);
  const items = () => result.sequence.videoSchedules.flatMap(schedule => schedule.items).filter(item => item.media).length;
  assert.equal(items(), 2);
  // The scene is a child of the composition while it is drawn.
  result.sequence.videoTracks[0].clips[0].object.update(20);
  PZ.schedule.analyzeSequence(result.sequence);
  assert.equal(items(), 2);
});

test("media in a composition can clock the playback", async () => {
  const { PZ, project } = await setup();
  const av = object => ({ start: 0, length: LENGTH, properties: { media: KEY }, object });
  const result = await project([use("a", START, 40, 6)], [["a", [{ type: 0, clips: [av({ type: 0, properties: {}, effects: [] }), video({ start: LENGTH, length: 20 })] }, { type: 1, clips: [av({ properties: {} })] }]]]);
  const { videoSchedules, audioSchedules } = result.sequence;
  const items = [...videoSchedules, ...audioSchedules].flatMap(schedule => schedule.items).filter(item => item.media);
  assert.equal(items.length, 2);
  for (const item of items) {
    const playback = Object.create(PZ.ui.playback.prototype, Object.fromEntries(Object.entries({
      frameRate: 30, totalFrames: 100, speed: 1, _exactFrame: 0, lastFrame: 0, onSpeedChanged: { update() {} },
      _sequence: { update() {}, videoSchedules: [], audioSchedules: [] }, syncSchedule: { currentItem: item, el: { currentTime: 16 / 30 } },
    }).map(([key, value]) => [key, { value, writable: true }])));
    playback.update(0);
    // Media frame 16 is composition frame 16, which Main shows at 10 + 16 - 6.
    assert.ok(Math.abs(playback._exactFrame - 20) < 1e-6, "playhead at " + playback._exactFrame);
  }
});
