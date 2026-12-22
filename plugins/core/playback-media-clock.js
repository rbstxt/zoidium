(function installPlaybackMediaClock(global) {
  "use strict";

  // CM3 clocks playback from the first media element that started playing
  // (PZ.ui.playback.prototype.update reads syncSchedule.el.currentTime). When
  // that element stops advancing while playback runs, the playhead stops with
  // it: Chrome pauses muted video and suspends media in background tabs, a
  // play() can be interrupted, and a starving element waits for data. The
  // editor then stayed frozen or crawled at about 1 fps after alt-tab until
  // the user stopped and restarted playback (reported 2026-11-14).
  //
  // This patch keeps the native media clock while its element can run, clocks
  // a tick from the frame time while it cannot, and asks a paused element that
  // CM3 still counts as playing to play again. Export does not use this path.
  const MARKER = "__zoidiumPlaybackMediaClock";
  const FRAME_CLAMP = "__zoidiumPlaybackFrameClamp";
  const STATE = "__zoidiumPlaybackMediaClockState";
  // HTMLMediaElement.HAVE_FUTURE_DATA: below it currentTime does not advance.
  const HAVE_FUTURE_DATA = 3;
  // A rejected play() (autoplay policy, interrupted load) is retried at most
  // this often, so a refusing element never turns into a per-tick loop.
  const RETRY_MS = 500;

  // HTMLMediaElement.playbackRate accepts only this range. Chrome throws
  // NotSupportedError for anything else, including zero, negative, and NaN.
  const MIN_PLAYBACK_RATE = 0.0625;
  const MAX_PLAYBACK_RATE = 16;

  function now() {
    return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
  }

  function clampPlaybackRate(rate) {
    const value = Number(rate);
    if (!Number.isFinite(value)) return 1;
    return Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, value));
  }

  // The setter lives on an ancestor prototype. Keep a stored value for a
  // mocked element that has no accessor, and reuse the native one otherwise.
  const GUARD = "__zoidiumPlaybackRateGuard";
  const STORED = "__zoidiumPlaybackRate";

  function findPlaybackRateDescriptor(element) {
    for (let owner = element; owner; owner = Object.getPrototypeOf(owner)) {
      const descriptor = Object.getOwnPropertyDescriptor(owner, "playbackRate");
      if (descriptor) return descriptor;
    }
    return null;
  }

  // CM3 writes the clip's animated time ratio straight to playbackRate. An
  // easing curve can push it outside the supported range, and the assignment
  // then throws an uncaught NotSupportedError and stops the playback loop.
  // Guard the property on the schedule's own element only, keep the native
  // value for every accepted rate, and clamp the rest.
  function guardPlaybackRate(schedule) {
    const element = schedule && schedule.el;
    if (!element || typeof element !== "object" || element[GUARD]) return false;
    const descriptor = findPlaybackRateDescriptor(element);
    if (!descriptor || typeof descriptor.set !== "function") return false;
    const nativeSet = descriptor.set, nativeGet = descriptor.get;
    const definition = {
      configurable: true,
      enumerable: descriptor.enumerable !== false,
      get() {
        return typeof nativeGet === "function" ? nativeGet.call(this) : this[STORED];
      },
      set(rate) {
        const clamped = clampPlaybackRate(rate);
        this[STORED] = clamped;
        nativeSet.call(this, clamped);
      },
    };
    try {
      Object.defineProperty(element, "playbackRate", definition);
      Object.defineProperty(element, GUARD, { value: nativeSet, configurable: true });
    } catch (_error) {
      // A non-configurable instance property keeps the native behaviour.
      return false;
    }
    return true;
  }

  // Whether an element's currentTime can clock playback right now.
  function canClock(schedule) {
    const element = schedule && schedule.el;
    if (!element || !schedule.playing || !schedule.currentItem) return false;
    if (schedule.__zoidiumWebCodecsActive) return false;
    // Native playback converts media time using clip.start. Video materials
    // start at item.start instead, so an offset material would rewind the
    // playhead by that offset if selected as the clock.
    const item = schedule.currentItem;
    const clipStart = item.clip && item.clip.start;
    if (Number.isFinite(item.start) && Number.isFinite(clipStart) && item.start !== clipStart) return false;
    return !element.paused && !element.seeking && !element.ended &&
      !(element.readyState < HAVE_FUTURE_DATA);
  }

  function schedulesOf(playback) {
    const sequence = playback && playback._sequence;
    if (!sequence) return [];
    return [].concat(sequence.audioSchedules || [], sequence.videoSchedules || []);
  }

  // The native anchor when it runs; otherwise another running element, or
  // none: the frame-time clock. A fallback is kept for the rest of the run
  // (CM3 picks a new anchor only when a schedule starts playing); CM3's drift
  // correction keeps the elements within half a second of the playhead, and
  // jumping back to an element's own time could move the playhead backwards.
  function chooseAnchor(playback) {
    const current = playback.syncSchedule;
    if (!current || canClock(current)) return current;
    for (const schedule of schedulesOf(playback)) if (canClock(schedule)) return schedule;
    return null;
  }

  function resume(playback, schedule) {
    const element = schedule && schedule.el;
    if (!element || !schedule.playing || !schedule.currentItem) return;
    if (schedule.__zoidiumWebCodecsActive) return;
    if (!element.paused || element.ended || !(playback.speed > 0)) return;
    let state = schedule[STATE];
    if (!state) state = schedule[STATE] = { retryAt: 0 };
    const time = now();
    if (time < state.retryAt) return;
    state.retryAt = time + RETRY_MS;
    try {
      const pending = element.play();
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    } catch (_error) {
      // A synchronous failure waits for the next retry window.
    }
  }

  // Native playback.update wraps _exactFrame at totalFrames and then assigns
  // _currentFrame = Math.round(_exactFrame), which produces totalFrames (one
  // past the last valid frame) when _exactFrame is in [totalFrames - 0.5,
  // totalFrames). Clamp _currentFrame on write while preserving _exactFrame.
  function clampCurrentFrame(playback) {
    if (!playback || playback[FRAME_CLAMP]) return;
    let current = playback._currentFrame || 0;
    Object.defineProperty(playback, "_currentFrame", {
      configurable: true,
      enumerable: true,
      get() { return current; },
      set(value) {
        const total = this._sequence ? this.totalFrames : NaN;
        current = Number.isFinite(total) ? Math.max(0, Math.min(value, Math.max(total - 1, 0))) : value;
      },
    });
    playback[FRAME_CLAMP] = true;
  }

  function install(PZ) {
    const prototype = PZ && PZ.ui && PZ.ui.playback && PZ.ui.playback.prototype;
    if (!prototype || typeof prototype.update !== "function" ||
        typeof prototype.updateSchedule !== "function") return false;
    if (prototype[MARKER]) return true;
    const update = prototype.update, updateSchedule = prototype.updateSchedule;
    prototype.update = function mediaClockUpdate() {
      clampCurrentFrame(this);
      if (this.speed !== 0 && this.syncSchedule) this.syncSchedule = chooseAnchor(this);
      return update.apply(this, arguments);
    };
    prototype.updateSchedule = function mediaClockUpdateSchedule(schedule) {
      guardPlaybackRate(schedule);
      const result = updateSchedule.apply(this, arguments);
      resume(this, schedule);
      return result;
    };
    prototype[MARKER] = true;
    return true;
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {
      MARKER, HAVE_FUTURE_DATA, RETRY_MS, MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE,
      clampPlaybackRate, guardPlaybackRate, canClock, chooseAnchor, install, resume,
    };
    return;
  }
  install(global && global.PZ);
})(typeof window !== "undefined" ? window : null);
