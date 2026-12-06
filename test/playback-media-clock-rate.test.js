"use strict";

// CM3 writes the clip's animated time ratio straight to playbackRate. An
// easing curve can push it below 0.0625 or above 16, and Chrome then throws an
// uncaught NotSupportedError from the playback loop. The clock guard clamps
// only the schedule's own element and keeps every accepted rate unchanged.

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  MAX_PLAYBACK_RATE, MIN_PLAYBACK_RATE, clampPlaybackRate, guardPlaybackRate, install,
} = require("../plugins/core/playback-media-clock");

// A media element whose playbackRate setter throws exactly like Chrome does
// outside the supported range, including zero, negative, and non-finite input.
class ThrowingMedia {
  #rate = 1;
  get playbackRate() { return this.#rate; }
  set playbackRate(value) {
    if (!(value >= MIN_PLAYBACK_RATE && value <= MAX_PLAYBACK_RATE)) {
      throw new DOMException(`Failed to set the 'playbackRate' property on 'HTMLMediaElement': ` +
        `The provided playback rate (${value}) is not in the supported playback range.`, "NotSupportedError");
    }
    this.#rate = value;
  }
}

class Audio extends ThrowingMedia {}

function element() {
  return new ThrowingMedia();
}

function schedule(media) {
  return {
    el: media,
    playing: false,
    currentItem: { start: 0, clip: { start: 0, properties: { time: { get: (frame) => frame / 30 } } } },
  };
}

// The native CM3 updateSchedule body that matters here, reduced to the
// playbackRate assignment CM3 performs for a playing element.
function nativeUpdate(schedule, rate) {
  if (Math.abs(schedule.el.playbackRate - rate) > 0.01) schedule.el.playbackRate = rate;
}

test("the supported range matches Chrome, and clamping keeps accepted rates exact", () => {
  assert.equal(MIN_PLAYBACK_RATE, 0.0625);
  assert.equal(MAX_PLAYBACK_RATE, 16);
  for (const rate of [0.0625, 0.125, 0.5, 1, 1.5, 2, 16]) {
    assert.equal(clampPlaybackRate(rate), rate, String(rate));
  }
  assert.equal(clampPlaybackRate(0.0579986), MIN_PLAYBACK_RATE);
  assert.equal(clampPlaybackRate(0), MIN_PLAYBACK_RATE);
  assert.equal(clampPlaybackRate(-0.5), MIN_PLAYBACK_RATE);
  assert.equal(clampPlaybackRate(32), MAX_PLAYBACK_RATE);
  assert.equal(clampPlaybackRate(Infinity), 1);
  assert.equal(clampPlaybackRate(-Infinity), 1);
  assert.equal(clampPlaybackRate(NaN), 1);
  assert.equal(clampPlaybackRate(undefined), 1);
});

test("an out-of-range rate no longer throws from the CM3 assignment", () => {
  for (const rate of [0.0579986, -0.5, 32, 0, Infinity]) {
    const item = schedule(new ThrowingMedia());
    // Without the guard the CM3 assignment throws for each of these values.
    assert.throws(() => nativeUpdate(schedule(new ThrowingMedia()), rate), { name: "NotSupportedError" });
    assert.equal(guardPlaybackRate(item), true, "the element is guarded");
    assert.doesNotThrow(() => nativeUpdate(item, rate), "rate " + String(rate));
  }
  // A non-finite ratio never passes CM3's own change check, so guard the
  // direct assignment as well.
  const item = schedule(new ThrowingMedia());
  guardPlaybackRate(item);
  assert.doesNotThrow(() => { item.el.playbackRate = NaN; });
  assert.equal(item.el.playbackRate, 1, "a non-finite rate falls back to normal speed");
});

test("a valid rate still reaches the native element unchanged", () => {
  const media = element();
  const item = schedule(media);
  guardPlaybackRate(item);
  nativeUpdate(item, 1.5);
  assert.equal(media.playbackRate, 1.5, "the accepted rate is stored natively");
  nativeUpdate(item, 0.25);
  assert.equal(media.playbackRate, 0.25);
  nativeUpdate(item, 16);
  assert.equal(media.playbackRate, 16);
});

test("clamping the guard stores the nearest supported rate", () => {
  const media = element();
  const item = schedule(media);
  guardPlaybackRate(item);
  nativeUpdate(item, 0.0579986);
  assert.equal(media.playbackRate, MIN_PLAYBACK_RATE, "below the minimum clamps up");
  nativeUpdate(item, 32);
  assert.equal(media.playbackRate, MAX_PLAYBACK_RATE, "above the maximum clamps down");
  nativeUpdate(item, -1);
  assert.equal(media.playbackRate, MIN_PLAYBACK_RATE, "a negative rate never reaches the element");
});

test("guarding is per element, idempotent, and leaves other elements alone", () => {
  const guarded = element(), other = element();
  const item = schedule(guarded);
  assert.equal(guardPlaybackRate(item), true);
  assert.equal(guardPlaybackRate(item), false, "a second guard is a no-op");
  assert.throws(() => nativeUpdate(schedule(other), 0.01), { name: "NotSupportedError" },
    "an unrelated element keeps its native setter");
  assert.equal(other.playbackRate, 1);
});

test("an audio element is guarded the same way", () => {
  const media = new Audio();
  const item = schedule(media);
  assert.equal(guardPlaybackRate(item), true);
  assert.doesNotThrow(() => nativeUpdate(item, 0.0579986));
  assert.equal(media.playbackRate, MIN_PLAYBACK_RATE);
  assert.doesNotThrow(() => nativeUpdate(item, 32));
  assert.equal(media.playbackRate, MAX_PLAYBACK_RATE);
});

test("the installed updateSchedule leaves no uncaught error for an easing slowdown", () => {
  const calls = [];
  const PZ = { ui: { playback: { prototype: {
    update() { calls.push("update"); },
    updateSchedule(schedule, delta) {
      calls.push(["updateSchedule", delta]);
      // The reduction of CM3's own assignment for a playing element.
      const rate = 0.0579986;
      if (Math.abs(schedule.el.playbackRate - rate) > 0.01) schedule.el.playbackRate = rate;
    },
  } } } };
  assert.equal(install(PZ), true);
  const playback = Object.create(PZ.ui.playback.prototype);
  Object.assign(playback, { speed: 1 });
  const item = schedule(element());
  assert.doesNotThrow(() => playback.updateSchedule(item, 1 / 30));
  assert.equal(item.el.playbackRate, MIN_PLAYBACK_RATE);
  // The native body still ran, so the guard does not skip CM3's work.
  assert.deepEqual(calls.at(-1), ["updateSchedule", 1 / 30]);
});

test("an element with a plain data playbackRate is still safe", () => {
  const media = { paused: true, playbackRate: 1 };
  const item = schedule(media);
  // No accessor exists to guard, so the element keeps its own property and no
  // guard is installed; the caller never throws from this guard.
  assert.equal(guardPlaybackRate(item), false);
  assert.equal(media.playbackRate, 1);
});

test("a non-configurable instance property is left alone instead of throwing", () => {
  const media = element();
  Object.defineProperty(media, "playbackRate", { value: 1, writable: true, configurable: false });
  const item = schedule(media);
  assert.equal(guardPlaybackRate(item), false);
  assert.equal(media.playbackRate, 1);
});
