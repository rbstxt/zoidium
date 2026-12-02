(function installPlaybackSeekSync(global) {
  "use strict";

  const PATCH_MARKER = "__zoidiumPlaybackSeekSyncPatch";
  // Per-schedule runtime state. This must not share the prototype patch marker:
  // a prototype property is visible through the instance, so reusing the name
  // would make the marker masquerade as state.
  const STATE_KEY = "__zoidiumPlaybackSeekSyncState";
  // A whole-frame request this far from the engine's current position is a
  // reposition. The playback clock moves at most a couple of frames per
  // animation frame, so anything beyond that is an editor jump.
  const SEEK_FRAMES = 2.5;
  const UPDATE_MARKER = "__zoidiumPlaybackSeekTickPatch";

  // CM3 only writes el.currentTime when the schedule item changes
  // (PZ.schedule.prototype.update). Seeking inside a clip, or into the 60-frame
  // padding window an item is preloaded in, leaves the media element at its old
  // position. PZ.ui.playback.prototype.update then derives the playhead from
  // that element (it becomes syncSchedule as soon as it plays), so the playhead
  // and the audible position separate. Scrubbing near the end of a clip is the
  // worst case: the element never moves, so the timeline parks while the clip
  // audibly restarts from its beginning.
  //
  // This patch keeps the native clock intact and only adds the missing
  // reposition: when the editor requests a frame away from where playback is,
  // the active schedule's media element is moved to the media time that frame
  // maps to. Normal playback, padding preload, drift handling and the export
  // path keep their native behaviour.

  function stateOf(schedule) {
    let state = schedule[STATE_KEY];
    if (state) return state;
    state = { pendingSeek: false, lastFrame: null, playback: null };
    schedule[STATE_KEY] = state;
    return state;
  }

  // Decide whether the playhead was repositioned rather than advanced.
  //
  // The engine writes currentFrame on every clock tick too, so a raw frame delta
  // cannot separate "the user scrubbed" from "playback is running". The two
  // cases are distinguishable by shape: every editor jump lands on a whole frame
  // (PZ.ui.timeline.setFrame rounds, and the keyframe buttons and marker
  // navigation all move to integer frames), while the playback clock advances by
  // a fractional amount per animation frame. A whole-frame request further than
  // SEEK_FRAMES from the engine's position is therefore a reposition.
  function isSeek(state, frame) {
    const previous = state.lastFrame;
    if (!Number.isFinite(previous)) return false;
    if (!Number.isInteger(frame)) return false;
    return Math.abs(frame - previous) > SEEK_FRAMES;
  }

  // external: the write is known to come from outside the native clock, so
  // any whole-frame move counts, not only jumps beyond SEEK_FRAMES.
  function markSchedulesForSeek(playback, frame, external = false) {
    const sequence = playback && playback._sequence;
    if (!sequence) return;
    const schedules = [].concat(sequence.audioSchedules || [], sequence.videoSchedules || []);
    let moved = false;
    for (const schedule of schedules) {
      const state = stateOf(schedule);
      state.playback = playback;
      const changed = external && Number.isFinite(state.lastFrame) &&
        Math.abs(Math.round(frame) - state.lastFrame) >= 1;
      if (!changed && !isSeek(state, frame)) continue;
      state.pendingSeek = true;
      moved = true;
    }
    // PZ.ui.playback.prototype.update derives the playhead from the sync
    // element before it updates any schedule. Retire that old anchor, or it
    // overwrites the requested frame with the element's old position.
    if (moved && external) playback.syncSchedule = null;
  }

  // This CM3 build defines currentFrame as a non-configurable own accessor on
  // every playback instance, so the prototype accessor patch never sees an
  // editor seek. update() is the native clock and the only native writer of
  // _exactFrame between ticks, so a change since the previous tick came from
  // outside (timeline, start/end buttons, keyboard, plugins). The playback
  // binds update in its constructor, after this pre-init patch.
  const tickState = new WeakMap();

  // The one gap in the native boundary handling: a clock inside
  // [length - 0.5, length) is still below the ring, so the native code neither
  // stops nor wraps it, and Math.round() then reports the nonexistent frame
  // `length`. Move the exact clock just under the rounding threshold before
  // the native tick rounds it and hands it to every schedule.
  //
  // Only a projected clock that lands strictly inside that window is moved.
  // A tick that reaches the ring keeps the native stop or loop, so looping and
  // reverse playback behave exactly as before.
  const ROUND_EPSILON = 1e-6;
  function clampExactFrame(playback, projection) {
    const length = playback?._sequence?.length;
    if (!Number.isFinite(projection) || !(length > 0)) return;
    const threshold = length - 0.5;
    if (projection < threshold || projection >= length) return;
    const current = playback._exactFrame;
    // Keep the advance the native tick will add; the projection already
    // includes it.
    if (!Number.isFinite(current)) return;
    playback._exactFrame = threshold - ROUND_EPSILON - (projection - current);
  }

  // The exact frame this tick will reach, using the native clock formula. A
  // media element that drives the clock is not predicted; a restored frame that
  // already rounds past the end is corrected after the tick instead.
  function projectedExactFrame(playback, now) {
    const sync = playback.syncSchedule;
    if (sync && sync.currentItem && !sync.currentItem.clip?.properties?.time?.animated) return NaN;
    const last = Number(playback.lastFrame);
    const rate = Number(playback.frameRate);
    const speed = Number(playback.speed);
    const current = Number(playback._exactFrame);
    if (![now, last, rate, speed, current].every(Number.isFinite)) return NaN;
    return current + 0.001 * (now - last) * rate * speed;
  }

  // A frame written outside update() (a restored clock) can still round past
  // the end. Correct the stored integer frame, keeping the schedules consistent
  // with it.
  function clampFrame(playback, frame) {
    const length = playback?._sequence?.length;
    if (!Number.isInteger(frame) || !(length > 0)) return frame;
    return frame >= length ? length - 1 : frame;
  }

  function clampRoundedFrame(playback) {
    const rounded = playback._currentFrame;
    const clamped = clampFrame(playback, rounded);
    if (clamped === rounded) return;
    const exact = playback._exactFrame;
    playback._currentFrame = clamped;
    playback._exactFrame = clamped;
    try {
      for (const schedule of [].concat(playback._sequence?.audioSchedules || [],
        playback._sequence?.videoSchedules || [])) schedule?.update?.(clamped, playback.frameRate);
    } finally {
      playback._exactFrame = exact;
    }
  }

  function installUpdatePatch(playbackPrototype) {
    if (playbackPrototype[UPDATE_MARKER]) return true;
    const originalUpdate = playbackPrototype.update;
    if (typeof originalUpdate !== "function") return false;
    playbackPrototype.update = function seekAwarePlaybackUpdate() {
      const previous = tickState.get(this);
      const frame = this._exactFrame;
      if (previous !== undefined && Number.isFinite(frame) && frame !== previous) {
        markSchedulesForSeek(this, frame, true);
      }
      clampExactFrame(this, projectedExactFrame(this, Number(arguments[0])));
      try {
        return originalUpdate.apply(this, arguments);
      } finally {
        tickState.set(this, this._exactFrame);
        clampRoundedFrame(this);
      }
    };
    playbackPrototype[UPDATE_MARKER] = true;
    return true;
  }

  function installPlaybackPatch(playbackPrototype) {
    if (playbackPrototype[PATCH_MARKER]) return false;

    const existing = Object.getOwnPropertyDescriptor(playbackPrototype, "currentFrame");
    if (!existing || typeof existing.set !== "function" || !existing.configurable) return false;

    const originalGet = existing.get;
    const originalSet = existing.set;

    Object.defineProperty(playbackPrototype, "currentFrame", {
      configurable: true,
      enumerable: existing.enumerable,
      get() {
        return typeof originalGet === "function" ? originalGet.call(this) : this._currentFrame;
      },
      set(frame) {
        if (typeof frame === "number" && Number.isFinite(frame)) markSchedulesForSeek(this, frame);
        return originalSet.call(this, frame);
      },
    });

    playbackPrototype[PATCH_MARKER] = true;
    return true;
  }

  function sequenceFrameRate(playback) {
    try {
      const sequence = playback && playback._sequence;
      const property = sequence && sequence.properties && sequence.properties.rate;
      const value = property && typeof property.get === "function" ? property.get() : property;
      return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
    } catch (error) {
      // An unreadable rate means no sync anchor; the element keeps playing.
      // Deliberately silent: this runs on every playback tick.
      return 0;
    }
  }

  function applyPendingSeek(schedule) {
    const state = stateOf(schedule);
    if (!state.pendingSeek) return;
    if (!schedule.el || !schedule.currentItem) return;

    const item = schedule.currentItem;
    const clip = item.clip;
    if (!clip || !clip.properties || !clip.properties.time) return;

    // PZ.schedule.prototype.update receives the engine's rounded playhead, so
    // prefer the playback's exact frame, the same value update() clocks from.
    const source = state.playback;
    const frame = source && Number.isFinite(source._exactFrame)
      ? source._exactFrame
      : schedule.lastFrame;
    if (!Number.isFinite(frame)) return;

    const localFrame = frame - item.start;
    // Ahead of an item's start the padding preload keeps the element ready, but
    // updateSchedule returns early until the playhead reaches item.start. Leave
    // the element at the item head and keep the seek pending for that moment.
    if (localFrame < 0) return;
    if (clip.length && localFrame > clip.length) return;

    let mediaTime;
    try {
      mediaTime = clip.properties.time.get(localFrame);
    } catch (error) {
      // An unreadable time curve skips this tick; the next tick retries.
      // Deliberately silent: this runs on every playback tick.
      return;
    }
    if (typeof mediaTime !== "number" || !Number.isFinite(mediaTime)) return;

    const element = schedule.el;
    // Half a frame of media time is the tightest gap worth correcting: seeking
    // for less than that would thrash the element, and it is inaudible.
    const frameRate = sequenceFrameRate(source);
    const tolerance = frameRate > 0 ? 0.5 / frameRate : 0;
    if (
      typeof element.currentTime === "number" &&
      Math.abs(element.currentTime - mediaTime) > tolerance
    ) {
      element.currentTime = mediaTime;
    }
    // Keep the engine's own bookkeeping consistent: playbackDebug and
    // updateSchedule both read currentItem.offset as "media time at item.start".
    item.offset = mediaTime;

    state.pendingSeek = false;
  }

  function installSchedulePatch(schedulePrototype) {
    if (schedulePrototype[PATCH_MARKER]) return false;

    const existing = Object.getOwnPropertyDescriptor(schedulePrototype, "update");
    const originalUpdate = existing ? existing.value : schedulePrototype.update;
    if (typeof originalUpdate !== "function") return false;
    if (existing && existing.configurable === false) return false;

    function patchedUpdate(frame, frameRate) {
      if (this.__zoidiumExactDecodePending) return;
      this.lastFrame = frame;
      const result = originalUpdate.call(this, frame, frameRate);
      // Record where the engine just moved to. A later currentFrame write is a
      // reposition only if it jumps away from this stored position.
      stateOf(this).lastFrame = frame;
      applyPendingSeek(this);
      return result;
    }

    Object.defineProperty(schedulePrototype, "update", {
      configurable: true,
      enumerable: existing ? existing.enumerable : false,
      writable: true,
      value: patchedUpdate,
    });

    schedulePrototype[PATCH_MARKER] = true;
    return true;
  }

  function install(PZ) {
    const schedule = PZ && PZ.schedule;
    const playback = PZ && PZ.ui && PZ.ui.playback;
    if (!schedule || !schedule.prototype) return false;
    if (!playback || !playback.prototype) return false;

    const accessorReady = playback.prototype[PATCH_MARKER]
      ? true
      : installPlaybackPatch(playback.prototype);
    const playbackReady = installUpdatePatch(playback.prototype) || accessorReady;
    const scheduleReady = schedule.prototype[PATCH_MARKER]
      ? true
      : installSchedulePatch(schedule.prototype);

    return Boolean(playbackReady && scheduleReady);
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {
      PATCH_MARKER,
      STATE_KEY,
      SEEK_FRAMES,
      clampExactFrame,
      clampFrame,
      clampRoundedFrame,
      install,
      UPDATE_MARKER,
      installPlaybackPatch,
      installUpdatePatch,
      installSchedulePatch,
      markSchedulesForSeek,
      applyPendingSeek,
    };
    return;
  }

  install(global && global.PZ);
})(typeof window !== "undefined" ? window : null);
