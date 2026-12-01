(function installTimelineClipMove(global) {
  "use strict";

  // A timeline drop can carry several clips at once: a box selection, or one
  // clip of a link, which selects every clip in that link. The host moves the
  // dropped clips in two passes. The first pass reads each dropped clip's
  // destination row and clip index from the timeline DOM and stores them on
  // the proxy. The second pass then trims, splits or deletes the clips each
  // dropped clip covers, using those stored indices.
  //
  // Both passes assume the track clip lists do not change while they run:
  //  - when two dropped clips share a track, the first move edits that list
  //    before the second clip's second pass, so the stored index points at a
  //    different clip or past the end of the list. The pass then trims the
  //    wrong clip or asks createClip for a split remainder at an index that
  //    does not exist, which throws while the clip element is created.
  //  - the second pass does not know which clips are being dropped, so a
  //    dropped clip can trim, split or delete another dropped clip that
  //    overlaps it. Linked clips keep their relative time, so a Scene and a
  //    Camera+ clip dropped onto one track overlap each other and one of them
  //    is removed.
  //
  // Move the dropped clips here instead, one host moveClip call per clip, so
  // every index is read from the track as it is at that moment. Then resolve
  // overlaps with the clips that are not part of the drop, using the host's
  // own moveClip, createClip, deleteClip and unlinkBeforeDeletion, so the clip
  // model, the link table and the undo history stay native. The drag's history
  // operation is already open, so the whole drop stays one undo step.
  //
  // Copy drops (Alt) keep the host path: the host links every created clip
  // through one map inside a single call, and this module moves existing clips.

  const PATCH_MARKER = "__zoidiumTimelineClipMovePatch";

  function trackList(sequence, type) {
    return type === 1 ? sequence.audioTracks : sequence.videoTracks;
  }

  // The dropped frame range of a proxy, read the way the host reads it.
  function proxyRange(proxy, timeline) {
    const style = proxy && proxy.style ? proxy.style : {};
    const toFrame = timeline && typeof timeline.pxToFrame === "function"
      ? value => timeline.pxToFrame(value) : value => value;
    let start = parseFloat(style.left);
    let length = parseFloat(style.width);
    if (Number.isFinite(start)) start = toFrame(start);
    if (Number.isFinite(length)) length = toFrame(length);
    if (!Number.isFinite(start)) start = Number(proxy.start !== undefined ? proxy.start : proxy.pz_start);
    if (!Number.isFinite(length)) {
      length = Number(proxy.pz_length !== undefined ? proxy.pz_length
        : proxy.pz_object && proxy.pz_object.length);
    }
    if (!Number.isFinite(start) || !Number.isFinite(length)) return null;
    return { start: Math.round(start), length: Math.round(length) };
  }

  function findClip(tracks, clip) {
    const sequence = tracks.timeline && tracks.timeline.sequence;
    if (!sequence || !clip) return null;
    for (const type of [0, 1]) {
      const list = trackList(sequence, type);
      for (let trackIndex = 0; trackIndex < list.length; trackIndex += 1) {
        const index = list[trackIndex].clips.indexOf(clip);
        if (index >= 0) return { type, trackIndex, index };
      }
    }
    return null;
  }

  // The host counts the destination row's clips up to the first clip that does
  // not start before the dropped frame, and skips the dropped clip itself.
  function insertionIndex(clips, clip, start) {
    let count = 0;
    for (const other of clips) {
      if (other === clip) continue;
      if (start <= other.start) break;
      count += 1;
    }
    return count;
  }

  // A clip the drop covers. The dropped clip wins: its neighbours are trimmed,
  // split or deleted exactly as a single-clip drop does. `index` is the
  // dropped clip's own position in the track. `links` maps the link key of a
  // split neighbour to the new key, so two remainders of one link stay linked
  // to each other as they do on the host path.
  function trimNeighbour(tracks, type, trackIndex, index, start, end, dragged, links) {
    const sequence = tracks.timeline.sequence;
    const track = trackList(sequence, type)[trackIndex];
    const neighbour = track && track.clips[index - 1];
    if (!neighbour || dragged.has(neighbour)) return;
    if (!(neighbour.start + neighbour.length > start)) return;
    const neighbourEnd = neighbour.start + neighbour.length;
    if (neighbourEnd > end) {
      // Keep the head before the drop and a remainder after it. The remainder
      // starts at the drop's end, so it goes after every clip that starts
      // before it, including the other dropped clips on this track.
      const remainder = {
        type, newTrackIdx: trackIndex, newIdx: insertionIndex(track.clips, null, end),
        start: end, length: neighbourEnd - end, offset: end - neighbour.start,
        data: neighbour,
      };
      tracks.createClip(remainder);
      tracks.moveClip({
        type, oldTrackIdx: remainder.newTrackIdx, oldIdx: remainder.newIdx,
        start: remainder.start, length: remainder.length, offset: remainder.offset,
      });
      tracks.linkAfterCreation(remainder, links);
    }
    const trim = { type, oldTrackIdx: trackIndex, oldIdx: index - 1, length: start - neighbour.start };
    const time = neighbour.properties && neighbour.properties.time;
    if (time && !time.animated && typeof time.get === "function") trim.timeEnd = time.get(trim.length);
    if (neighbour.start < start) tracks.moveClip(trim);
    else {
      tracks.unlinkBeforeDeletion(trim);
      tracks.deleteClip(trim);
    }
  }

  function resolveOverlaps(tracks, move, dragged, links) {
    const sequence = tracks.timeline.sequence;
    const track = trackList(sequence, move.type)[move.destTrackIndex];
    const clip = move.proxy.pz_object;
    if (!track || !clip) return;
    let index = track.clips.indexOf(clip);
    if (index < 0) return;
    const start = clip.start;
    const end = clip.start + clip.length;
    trimNeighbour(tracks, move.type, move.destTrackIndex, index, start, end, dragged, links);
    index = track.clips.indexOf(clip);
    if (index < 0) return;
    // A following clip that ends inside the drop is removed; one that extends
    // past it keeps its tail. Dropped clips are never touched.
    let next = index + 1;
    for (let guard = 0; guard < 1000 && next < track.clips.length; guard += 1) {
      const following = track.clips[next];
      if (dragged.has(following)) { next += 1; continue; }
      if (!(following.start < end)) break;
      const followingEnd = following.start + following.length;
      if (followingEnd <= end) {
        const remove = { type: move.type, oldTrackIdx: move.destTrackIndex, oldIdx: next };
        tracks.unlinkBeforeDeletion(remove);
        tracks.deleteClip(remove);
        continue;
      }
      tracks.moveClip({
        type: move.type, oldTrackIdx: move.destTrackIndex, oldIdx: next,
        start: end, length: followingEnd - end, offset: end - following.start,
      });
      break;
    }
  }

  function moveDroppedClips(tracks, proxies, movedRight) {
    const timeline = tracks && tracks.timeline;
    const sequence = timeline && timeline.sequence;
    if (!sequence) return false;
    const dragged = new Set();
    for (const proxy of proxies) {
      if (proxy && proxy.pz_object) dragged.add(proxy.pz_object);
    }
    if (dragged.size < 2) return false;

    // Resolve the whole drop before touching a track, so a proxy this module
    // cannot place leaves the host path untouched.
    const moves = [];
    for (const proxy of proxies) {
      if (!proxy) return false;
      const type = Number(proxy.pz_type) === 1 ? 1 : 0;
      const container = type === 0 ? tracks.videoContainer : tracks.audioContainer;
      const row = proxy.parentElement;
      if (!container || !row || !container.children) return false;
      const destTrackIndex = Array.prototype.indexOf.call(container.children, row);
      if (destTrackIndex < 0 || !trackList(sequence, type)[destTrackIndex]) return false;
      const range = proxyRange(proxy, timeline);
      if (!range) return false;
      const origin = findClip(tracks, proxy.pz_object);
      if (!origin || origin.type !== type) return false;
      moves.push({ proxy, type, destTrackIndex, start: range.start, length: range.length, origin });
    }

    // The host applies the moves in reverse order on a rightward drag and then
    // resolves overlaps in the proxy order, so a drop keeps the order of the
    // clips it carries. Keep that order here.
    const ordered = movedRight ? moves.slice().reverse() : moves;
    for (const move of ordered) {
      const clip = move.proxy.pz_object;
      const origin = findClip(tracks, clip) || move.origin;
      tracks.moveClip({
        type: move.type,
        oldTrackIdx: origin.trackIndex, oldIdx: origin.index,
        newTrackIdx: move.destTrackIndex,
        newIdx: insertionIndex(trackList(sequence, move.type)[move.destTrackIndex].clips,
          clip, move.start),
        start: move.start, length: move.length,
        offset: move.proxy.pz_offset, scale: move.proxy.pz_scale,
        timeStart: move.proxy.pz_timeStart, timeEnd: move.proxy.pz_timeEnd,
      });
    }
    // One map for the drop, as the host's own pass uses, so remainders split
    // from the same link join one new link instead of one link per remainder.
    const links = new Map();
    for (const move of moves) resolveOverlaps(tracks, move, dragged, links);
    return true;
  }

  function installTimelineClipMove(PZ) {
    const prototype = PZ && PZ.ui && PZ.ui.timeline && PZ.ui.timeline.tracks &&
      PZ.ui.timeline.tracks.prototype;
    if (!prototype || prototype[PATCH_MARKER]) return false;
    const original = prototype.moveClipProxies;
    if (typeof original !== "function") return false;

    prototype.moveClipProxies = function zoidiumDroppedClips(proxies, createOnly, movedRight) {
      const list = proxies ? Array.from(proxies) : [];
      if (list.length < 2 || createOnly) return original.apply(this, arguments);
      if (!moveDroppedClips(this, list, Boolean(movedRight))) return original.apply(this, arguments);
      return undefined;
    };

    prototype[PATCH_MARKER] = true;
    return true;
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {
      PATCH_MARKER,
      insertionIndex,
      proxyRange,
      moveDroppedClips,
      resolveOverlaps,
      installTimelineClipMove,
    };
    return;
  }

  installTimelineClipMove((global || {}).PZ);
})(typeof window !== "undefined" ? window : null);
