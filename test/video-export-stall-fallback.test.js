"use strict";

// Sequential MP4 export awaits its own WebCodecs decode. A stalled decoder
// must not freeze the export: the frame returns to the native <video>
// element after a bounded wait, and an export abort rejects at once.

const assert = require("node:assert/strict");
const test = require("node:test");

const streamModule = require("../plugins/core/video-playback-stream.js");

function createClock() {
  let time = 0, nextId = 1;
  const timers = new Map();
  return {
    now: () => time,
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, at: time + Math.max(0, ms) });
      return id;
    },
    clearTimer(id) { timers.delete(id); },
    advance(ms) {
      time += ms;
      let fired = true;
      while (fired) {
        fired = false;
        for (const [id, timer] of Array.from(timers)) {
          if (timer.at <= time) { timers.delete(id); fired = true; timer.fn(); }
        }
      }
    },
    get pendingTimers() { return timers.size; },
  };
}

function makeSchedule(media, rate = 30) {
  const el = {
    paused: true, duration: 10, pauseCalls: 0,
    pause() { this.paused = true; this.pauseCalls += 1; },
  };
  return {
    type: 0,
    el,
    texture: { image: el, needsUpdate: false },
    currentItem: {
      start: 0, length: 300, media,
      clip: { properties: { time: { get: (localFrame) => localFrame / rate } } },
    },
  };
}

// A pool whose getFrame never settles, so the export is genuinely stuck.
function stalledPool() {
  const calls = [];
  return {
    calls,
    pool: {
      isSupported: () => true,
      isUnsupported: () => false,
      sourceKeyFor: (media) => (media && media.sha256) || null,
      sourceInfo: () => ({ key: "stalled-source", codec: "avc1.640028" }),
      peek: () => null,
      pin() {}, unpinSchedule() {}, pinnedEntry: () => null,
      prefetchAhead: async () => 0,
      getFrame(media, targetTime, opts) {
        calls.push({ media, targetTime, opts });
        return new Promise(() => {});
      },
      stats: { decoded: 0, cacheHits: 0, prefetchHits: 0, fallbacks: 0, activeFrames: 0, cachedBytes: 0, evicted: 0 },
    },
  };
}

function createHost(dirty) {
  return {
    dirty,
    ZoidiumFramePacing: { markVideoDirty(schedule) { dirty.push(schedule); } },
    ZoidiumVideoSeekPolicy: { ensure: async () => {}, seekTime: (_video, time) => time },
  };
}

function captureDiagnostics() {
  const events = [];
  const previous = globalThis.ZOIDIUM_DEBUG_LOG;
  globalThis.ZOIDIUM_DEBUG_LOG = { record(type, details) { events.push({ type, details }); } };
  return {
    events,
    restore() {
      if (previous === undefined) delete globalThis.ZOIDIUM_DEBUG_LOG;
      else globalThis.ZOIDIUM_DEBUG_LOG = previous;
    },
  };
}

test("a stalled export decode returns the frame to native after the timeout", async () => {
  const clock = createClock(), dirty = [];
  const { pool, calls } = stalledPool();
  const stream = streamModule.createVideoStream({
    window: createHost(dirty), pool,
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  const diagnostics = captureDiagnostics();
  try {
    const media = { sha256: "stalled-source" };
    const schedule = makeSchedule(media);
    let settled = null;
    const pending = stream.decodeExportFrame(schedule, 0, {
      renderer: {}, skipParityCheck: true, frame: 0,
    }).then((value) => { settled = value; });

    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.length, 1, "the export asks the decoder once");
    assert.equal(settled, null, "a stalled decode must not resolve early");
    assert.equal(stream.stats.stalledSources, 0, "nothing is marked stalled before the timeout");

    // Still inside the bounded window: the frame keeps waiting.
    clock.advance(4000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, null, "a slow but legitimate decode inside the window still waits");

    clock.advance(1500);
    await pending;

    assert.deepEqual(settled, { handled: false }, "the frame falls back to native decoding");
    assert.equal(schedule.texture.image, schedule.el, "the native video element is bound again");
    assert.ok(dirty.includes(schedule), "the fallback marks the frame dirty");
    assert.equal(stream.stats.stallFallbacks, 1);
    assert.equal(stream.stats.stalledSources, 1);

    const fallback = diagnostics.events.filter((event) => event.details.reason === "export-stall-fallback");
    assert.equal(fallback.length, 1, "one export stall diagnostic is recorded");
    assert.equal(fallback[0].type, "video-decode");
    assert.equal(fallback[0].details.source, "stalled-source");
    assert.equal(fallback[0].details.codec, "avc1.640028");

    // Later frames of a stalled source go straight to native without a decode.
    const callsBefore = calls.length;
    const later = await stream.decodeExportFrame(schedule, 5 / 30, { renderer: {}, skipParityCheck: true });
    assert.deepEqual(later, { handled: false });
    assert.equal(calls.length, callsBefore, "a stalled source is not asked again");

    assert.equal(clock.pendingTimers, 0, "the decode timeout timer is released");
  } finally {
    diagnostics.restore();
  }
});

test("an export abort rejects immediately instead of waiting for the decode", async () => {
  const clock = createClock(), dirty = [];
  const { pool } = stalledPool();
  const stream = streamModule.createVideoStream({
    window: createHost(dirty), pool,
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  const diagnostics = captureDiagnostics();
  try {
    const controller = new AbortController();
    const schedule = makeSchedule({ sha256: "aborted-source" });
    const reason = new DOMException("MP4 export cancelled.", "AbortError");
    const pending = stream.decodeExportFrame(schedule, 0, {
      renderer: {}, skipParityCheck: true,
      exportPolicy: { signal: controller.signal, check() { if (controller.signal.aborted) throw controller.signal.reason; } },
    });

    await new Promise((resolve) => setImmediate(resolve));
    controller.abort(reason);
    await assert.rejects(pending, (error) => error === reason, "the abort reason reaches the export");
    assert.equal(clock.pendingTimers, 0, "the abort releases the decode timeout timer");
    assert.equal(stream.stats.stallFallbacks, 0, "an abort is not a stall");
    assert.equal(stream.stats.stalledSources, 0, "an abort does not condemn the source");
    assert.equal(diagnostics.events.filter((event) => event.details.reason === "export-stall-fallback").length, 0);
  } finally {
    diagnostics.restore();
  }
});

test("an already aborted export signal rejects before any decode starts", async () => {
  const clock = createClock(), dirty = [];
  const { pool, calls } = stalledPool();
  const stream = streamModule.createVideoStream({
    window: createHost(dirty), pool,
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  const controller = new AbortController();
  const reason = new DOMException("Export stopped.", "AbortError");
  controller.abort(reason);
  const pending = stream.decodeExportFrame(makeSchedule({ sha256: "pre-aborted" }), 0, {
    renderer: {}, skipParityCheck: true,
    exportPolicy: { signal: controller.signal, check() { throw controller.signal.reason; } },
  });
  await assert.rejects(pending, (error) => error === reason);
  assert.equal(calls.length, 0, "no decode is requested for an aborted export");
  assert.equal(clock.pendingTimers, 0);
});

test("prepareFrame also falls back when its export decode stalls", async () => {
  const clock = createClock(), dirty = [];
  const { pool } = stalledPool();
  const stream = streamModule.createVideoStream({
    window: createHost(dirty), pool,
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  const diagnostics = captureDiagnostics();
  try {
    const schedule = makeSchedule({ sha256: "prepare-stall" });
    const pending = stream.prepareFrame(schedule, 0, { exportPolicy: { signal: new AbortController().signal } });
    await new Promise((resolve) => setImmediate(resolve));
    clock.advance(5100);
    assert.deepEqual(await pending, { handled: false });
    assert.equal(schedule.texture.image, schedule.el);
    assert.equal(stream.stats.stallFallbacks, 1);
    assert.equal(diagnostics.events.filter((event) => event.details.reason === "export-stall-fallback").length, 1);
    assert.equal(clock.pendingTimers, 0);
  } finally {
    diagnostics.restore();
  }
});

test("the export decode timeout is configurable for a slow decoder", async () => {
  const clock = createClock(), dirty = [];
  const { pool } = stalledPool();
  const stream = streamModule.createVideoStream({
    window: createHost(dirty), pool, exportDecodeTimeoutMs: 250,
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  const diagnostics = captureDiagnostics();
  try {
    const schedule = makeSchedule({ sha256: "short-timeout" });
    const pending = stream.decodeExportFrame(schedule, 0, { renderer: {}, skipParityCheck: true });
    await new Promise((resolve) => setImmediate(resolve));
    clock.advance(100);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(stream.stats.stallFallbacks, 0, "the configured timeout has not elapsed");
    clock.advance(200);
    assert.deepEqual(await pending, { handled: false });
    assert.equal(stream.stats.stallFallbacks, 1);
  } finally {
    diagnostics.restore();
  }
});

test("a late-resolving getFrame after timeout does not rebind over the native fallback", async () => {
  const clock = createClock(), dirty = [];
  let resolveLateFrame;
  const lateFrame = { frame: { displayWidth: 16, displayHeight: 16, close() {} } };
  const { pool } = stalledPool();
  pool.getFrame = () => new Promise((resolve) => { resolveLateFrame = resolve; });
  const stream = streamModule.createVideoStream({
    window: createHost(dirty), pool, exportDecodeTimeoutMs: 100,
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  const diagnostics = captureDiagnostics();
  try {
    const schedule = makeSchedule({ sha256: "late-resolve" });
    const pending = stream.decodeExportFrame(schedule, 0, { renderer: {}, skipParityCheck: true });
    await new Promise((resolve) => setImmediate(resolve));
    clock.advance(150);
    assert.deepEqual(await pending, { handled: false });
    assert.equal(schedule.texture.image, schedule.el, "native element bound on fallback");

    // Late resolution arrives after fallback: must not overwrite texture.image.
    resolveLateFrame(lateFrame);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(schedule.texture.image, schedule.el, "late frame must not replace native fallback");
  } finally {
    diagnostics.restore();
  }
});
