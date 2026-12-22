"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { install } = require("../plugins/core/timeline-editing-fixes");

function makePZ() {
  const calls = { undo: 0, redo: 0, split: 0, copy: 0, paste: 0, selectionChanged: 0 };
  class Editor {
    keydown(e) {
      if (!e.ctrlKey || Toolbar.prototype.shouldIgnoreKeydown(e.target, e.key)) return;
      if (e.key.toLowerCase() === "z") calls.undo += 1;
      else if (e.key.toLowerCase() === "y") calls.redo += 1;
    }
  }
  class Timeline {
    updateZoom(zoom, pivot) {
      zoom = zoom || this.zoom;
      pivot = pivot || 0;
      const oldZoom = this.zoom;
      const oldScroll = this.scrollBar.scrollLeft;
      this.zoom = zoom;
      // Native order: writes scrollLeft BEFORE widening scrollBar.children[0].
      this.scrollBar.scrollLeft = (oldScroll + pivot) * (this.zoom / oldZoom) - pivot;
      this.scrollBar.children[0].style.width = this.frameToPx(this.editor.playback.totalFrames) + "px";
    }
    keydown(e) {
      if (e.ctrlKey && e.key === "v") {
        this.keyframes.keydown(e);
        this.tracks.keydown(e);
      }
    }
  }
  class Tracks {
    clipMoved() {}
    clipDeleted(params) {
      const container = params.type === 0 ? this.videoContainer : this.audioContainer;
      container.children[params.oldTrackIdx].children.splice(params.oldIdx, 1);
    }
    keydown(e) {
      if ((e.key === "c" || e.key === "x") && e.ctrlKey) calls.copy += 1;
      else if (e.key === "v" && e.ctrlKey) calls.paste += 1;
      else if (e.key === "c") calls.split += 1;
    }
  }
  Timeline.tracks = Tracks;
  const Toolbar = { prototype: { shouldIgnoreKeydown: target => target?.tagName === "INPUT" } };
  const PZ = { ui: { editor: Editor, timeline: Timeline, toolbar: Toolbar } };
  assert.equal(install(PZ), true);
  return { PZ, Editor, Timeline, Tracks, calls };
}

test("Ctrl+Shift+Z redoes while Ctrl+Z undoes and inputs are ignored", () => {
  const { Editor, calls } = makePZ();
  const editor = new Editor();
  editor.history = { undo() { calls.undo += 1; }, redo() { calls.redo += 1; } };
  let prevented = 0;
  const ev = extra => ({ key: "z", ctrlKey: true, shiftKey: false, target: { tagName: "DIV" }, preventDefault() { prevented += 1; }, ...extra });
  editor.keydown(ev());
  editor.keydown(ev({ key: "Z", shiftKey: true }));
  editor.keydown(ev({ key: "y" }));
  editor.keydown(ev({ key: "Z", shiftKey: true, target: { tagName: "INPUT" } }));
  assert.deepEqual({ undo: calls.undo, redo: calls.redo, prevented }, { undo: 1, redo: 2, prevented: 1 });
});

test("Command+C copies instead of splitting on macOS and Command+V pastes", () => {
  const { Timeline, Tracks, calls } = makePZ();
  const tracks = new Tracks();
  tracks.keydown({ key: "c", metaKey: true, ctrlKey: false });
  tracks.keydown({ key: "v", metaKey: true, ctrlKey: false });
  tracks.keydown({ key: "c", metaKey: false, ctrlKey: false });
  assert.deepEqual({ copy: calls.copy, paste: calls.paste, split: calls.split }, { copy: 1, paste: 1, split: 1 });

  let keyframePastes = 0;
  const timeline = new Timeline();
  timeline.keyframes = { keydown(e) { if (e.ctrlKey && e.key === "v") keyframePastes += 1; } };
  timeline.tracks = tracks;
  timeline.keydown({ key: "v", metaKey: true, ctrlKey: false });
  assert.equal(keyframePastes, 1);
  assert.equal(calls.paste, 2);
});

test("clipMoved refreshes timeline selection bounds only when a selected clip moves", () => {
  const { Tracks, calls } = makePZ();
  const clipA = { start: 30, length: 60 }, clipB = { start: 100, length: 40 };
  const tracks = new Tracks();
  tracks.sequence = { videoTracks: [{ clips: [clipA, clipB] }], audioTracks: [] };
  tracks.selection = [clipA];
  tracks.timeline = { selectionChanged() { calls.selectionChanged += 1; } };
  tracks.clipMoved({ type: 0, newTrackIdx: 0, newIdx: 1 });
  assert.equal(calls.selectionChanged, 0, "unselected clip move does not trigger update");
  tracks.clipMoved({ type: 0, newTrackIdx: 0, newIdx: 0 });
  assert.equal(calls.selectionChanged, 1, "selected clip move refreshes underline");
});

test("clipDeleted removes the deleted clip from tracks.selection by identity", () => {
  const { Tracks } = makePZ();
  const clipA = { id: "a" }, clipB = { id: "b" };
  const tracks = new Tracks();
  tracks.videoContainer = { children: [{ children: [{ pz_object: clipA }, { pz_object: clipB }] }] };
  tracks.selection = [clipA, clipB];
  tracks.clipDeleted({ type: 0, oldTrackIdx: 0, oldIdx: 1 });
  assert.deepEqual(tracks.selection, [clipA]);
});

test("updateZoom keeps scrollLeft unclamped when zooming near the right edge", () => {
  const { Timeline } = makePZ();
  const timeline = new Timeline();
  timeline.zoom = 1;
  timeline.editor = { playback: { totalFrames: 180 } };
  timeline.frameToPx = f => f * 10 * timeline.zoom;
  const content = { style: { width: "1800px" } };
  let scrollLeft = 800;
  timeline.scrollBar = {
    children: [content],
    get scrollLeft() { return scrollLeft; },
    set scrollLeft(value) {
      const max = Math.max(0, parseFloat(content.style.width) - 1000);
      scrollLeft = Math.max(0, Math.min(value, max));
    },
  };
  // Zoom in 1.5x around pivot 960 while scrolled to the right edge (800).
  const beforeWorld = (scrollLeft + 960) / timeline.zoom;
  timeline.updateZoom(1.5, 960);
  const afterWorld = (timeline.scrollBar.scrollLeft + 960) / timeline.zoom;
  assert.ok(timeline.scrollBar.scrollLeft > 800, "scroll advances beyond old max");
  assert.ok(Math.abs(afterWorld - beforeWorld) < 1e-6, "frame under pointer stays fixed");
});
