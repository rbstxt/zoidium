(function installTimelineEditingFixes(global) {
  "use strict";

  const PATCH_MARKER = "__zoidiumTimelineEditingFixes";

  function withCtrlKey(event, key) {
    return {
      key,
      ctrlKey: true,
      metaKey: Boolean(event.metaKey),
      shiftKey: Boolean(event.shiftKey),
      altKey: Boolean(event.altKey),
      target: event.target,
      isComposing: Boolean(event.isComposing),
      keyCode: event.keyCode,
      preventDefault: () => event.preventDefault?.(),
      stopPropagation: () => event.stopPropagation?.(),
    };
  }

  function install(PZ) {
    if (!PZ?.ui) return false;
    let patched = false;

    // Dispatch Ctrl+Shift+Z to redo instead of undoing another edit.
    const editor = PZ.ui.editor?.prototype;
    if (editor && typeof editor.keydown === "function" && !editor[PATCH_MARKER]) {
      const originalEditorKeydown = editor.keydown;
      editor.keydown = function (event) {
        if (event?.ctrlKey && event.shiftKey && event.key?.toLowerCase() === "z" &&
            !PZ.ui.toolbar?.prototype?.shouldIgnoreKeydown?.(event.target, event.key)) {
          this.history.redo();
          event.preventDefault?.();
          return;
        }
        return originalEditorKeydown.apply(this, arguments);
      };
      editor[PATCH_MARKER] = true;
      patched = true;
    }

    // Re-apply target scrollLeft after native updateZoom widens the scroll track.
    // Also forward Cmd+V from the timeline container.
    const timeline = PZ.ui.timeline?.prototype;
    if (timeline && !timeline[PATCH_MARKER]) {
      if (typeof timeline.updateZoom === "function") {
        const originalUpdateZoom = timeline.updateZoom;
        timeline.updateZoom = function (zoom, pivot) {
          const oldZoom = this.zoom;
          const oldScroll = this.scrollBar.scrollLeft;
          const result = originalUpdateZoom.apply(this, arguments);
          const anchor = pivot || 0;
          this.scrollBar.scrollLeft = (oldScroll + anchor) * (this.zoom / oldZoom) - anchor;
          return result;
        };
      }
      if (typeof timeline.keydown === "function") {
        const originalTimelineKeydown = timeline.keydown;
        timeline.keydown = function (event) {
          const key = event?.key?.toLowerCase();
          if (event?.metaKey && !event.ctrlKey && key === "v") {
            return originalTimelineKeydown.call(this, withCtrlKey(event, key));
          }
          return originalTimelineKeydown.apply(this, arguments);
        };
      }
      timeline[PATCH_MARKER] = true;
      patched = true;
    }

    // Keep the selection underline synced on clip moves, drop deleted clips
    // from selection on undo, and accept Meta for clipboard actions on macOS.
    const tracks = PZ.ui.timeline?.tracks?.prototype;
    if (tracks && !tracks[PATCH_MARKER]) {
      if (typeof tracks.clipMoved === "function") {
        const originalClipMoved = tracks.clipMoved;
        tracks.clipMoved = function (params) {
          const result = originalClipMoved.apply(this, arguments);
          const list = params.type === 0 ? this.sequence?.videoTracks : this.sequence?.audioTracks;
          const clip = list?.[params.newTrackIdx]?.clips?.[params.newIdx];
          if (clip && this.selection?.includes(clip)) this.timeline?.selectionChanged?.();
          return result;
        };
      }
      if (typeof tracks.clipDeleted === "function") {
        const originalClipDeleted = tracks.clipDeleted;
        tracks.clipDeleted = function (params) {
          const container = params.type === 0 ? this.videoContainer : this.audioContainer;
          const removed = container?.children?.[params.oldTrackIdx]?.children?.[params.oldIdx]?.pz_object;
          const result = originalClipDeleted.apply(this, arguments);
          if (removed && this.selection) {
            const index = this.selection.indexOf(removed);
            if (index >= 0) this.selection.splice(index, 1);
          }
          return result;
        };
      }
      if (typeof tracks.keydown === "function") {
        const originalTracksKeydown = tracks.keydown;
        tracks.keydown = function (event) {
          if (event?.metaKey && !event.ctrlKey) {
            const key = event.key?.toLowerCase();
            if (key === "c" || key === "x" || key === "v") {
              return originalTracksKeydown.call(this, withCtrlKey(event, key));
            }
            if (key === "u" || key === "l") return;
          }
          return originalTracksKeydown.apply(this, arguments);
        };
      }
      tracks[PATCH_MARKER] = true;
      patched = true;
    }

    return patched;
  }

  if (typeof module === "object" && module.exports) {
    module.exports = { PATCH_MARKER, install };
    return;
  }
  install(global?.PZ);
})(typeof window !== "undefined" ? window : null);
