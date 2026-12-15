(function installClipKeyframeShift(global) {
  "use strict";

  // Cutting a clip creates the second half and then moves its keyframes by the
  // cut position, in the same call. Effects and materials read their data only
  // after their script file has arrived, so CM3 moved nothing for them: their
  // animation started again after the cut, and each Redo moved it further away.
  // Move the keyframes in the data that those objects are about to read.

  function eachKeyframe(value, change) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value.keyframes)) {
      for (const key of value.keyframes) if (typeof key?.frame === "number") change(key);
    }
    for (const child of Object.values(value)) eachKeyframe(child, change);
  }

  // Runs a native clip move that also moves keyframes. CM3 asks the clip for its
  // keyframes once for the offset and once for the scale, before it rebuilds the
  // schedule. A Text or preset shape layer lists the properties of its shape
  // under its own properties too, so CM3 moved those keyframes twice. Objects
  // that keep frame numbers outside dynamic properties have a
  // `zoidiumMoveFrames(offset, scale)` method.
  function moveKeyframesOnce(clip, offset, scale, move) {
    const { forEachItemOfType } = clip || {};
    if (typeof forEachItemOfType !== "function") return move();
    let moved = false;
    clip.forEachItemOfType = function forEachItemOnce(type, visit) {
      if (!moved) {
        moved = true;
        this.object?.traverse?.(node => node.zoidiumMoveFrames?.(offset, scale));
      }
      const seen = new Set();
      forEachItemOfType.call(this, type, item => {
        if (seen.has(item)) return;
        seen.add(item);
        visit(item);
      });
    };
    try { return move(); } finally { delete clip.forEachItemOfType; }
  }

  function install(PZ) {
    const prototype = PZ?.ui?.timeline?.tracks?.prototype;
    if (typeof prototype?.createClip !== "function" || typeof prototype.moveClip !== "function"
      || prototype.createClip.__zoidiumKeyframeShift) return false;
    const { createClip, moveClip } = prototype;
    // Data of the clips created in the current call. Nothing has read it yet.
    let unread = new Map();

    prototype.createClip = function createClipWithOwnData(params) {
      let { data } = params;
      if (data instanceof PZ.clip) {
        // The original clip must keep its own keyframes.
        const { link } = data;
        data = JSON.parse(JSON.stringify(data));
        data.link = link;
      }
      const result = createClip.call(this, data === params.data ? params : { ...params, data });
      const sequence = this.timeline.sequence;
      const clip = (params.type === 0 ? sequence.videoTracks : sequence.audioTracks)[params.newTrackIdx]?.clips[params.newIdx];
      if (clip && data?.object) {
        if (!unread.size) Promise.resolve().then(() => { unread = new Map(); });
        unread.set(clip, data.object);
      }
      return result;
    };
    prototype.createClip.__zoidiumKeyframeShift = true;

    prototype.moveClip = function moveClipWithUnreadData(params) {
      // The native function changes the sign of these for the inverse command.
      const { offset, scale } = params, sequence = this.timeline.sequence;
      const tracks = params.type === 0 ? sequence.videoTracks : sequence.audioTracks;
      if (!offset && !scale) return moveClip.apply(this, arguments);
      const result = moveKeyframesOnce(tracks[params.oldTrackIdx]?.clips[params.oldIdx], offset || 0, scale || 1,
        () => moveClip.apply(this, arguments));
      const clip = tracks[params.newTrackIdx]?.clips[params.newIdx];
      const change = key => { key.frame = (key.frame + (offset || 0)) * (scale || 1); };
      eachKeyframe(unread.get(clip), change);
      // Effects and materials read their own copy of the data, which can be later
      // than this tick: Undo and Redo can follow each other at any speed.
      clip?.object?.traverse?.(node => node.zoidiumEachUnreadKeyframe?.(change));
      return result;
    };

    // Stretching a clip over the start of the next one trims that clip. CM3
    // passes the trimmed length as a positive offset there, which moves the
    // keyframes and the media time the wrong way. Its own start trim and cut use
    // a negative one. The dragged clips name a destination track, these do not.
    const { moveClipProxies } = prototype;
    if (typeof moveClipProxies === "function") {
      prototype.moveClipProxies = function moveProxiesWithTrimOffset() {
        if (Object.hasOwn(this, "moveClip")) return moveClipProxies.apply(this, arguments);
        this.moveClip = function moveTrimmedClip(params) {
          if (params.newTrackIdx === undefined && params.offset > 0) params.offset = -params.offset;
          return Object.getPrototypeOf(this).moveClip.call(this, params);
        };
        try { return moveClipProxies.apply(this, arguments); }
        finally { delete this.moveClip; }
      };
    }
    return true;
  }

  if (typeof module === "object" && module.exports) module.exports = { eachKeyframe, install };
  else install(global.PZ);
})(typeof window !== "undefined" ? window : globalThis);
