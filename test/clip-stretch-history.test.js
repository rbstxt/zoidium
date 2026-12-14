"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const { host, fixture, editorFor } = require("./helpers/editor-identity-host.cjs");

test("undoing a clip stretch returns every keyframe to its exact frame", () => {
  const context = host(), { PZ } = context;
  vm.runInContext(fs.readFileSync("plugins/core/object-history.js", "utf8"), context);
  const { project, clip, layer } = fixture(context), editor = editorFor(PZ, project);
  project.sequence.length = 100; clip.properties.load();
  const tracks = Object.create(PZ.ui.timeline.tracks.prototype);
  tracks.timeline = { sequence: project.sequence, editor }; tracks.sequence = project.sequence;
  const x = layer.properties.position.objects[0], frames = [0, 7, 13, 22, 41, 99];
  x.animated = true; for (const frame of frames.slice(1)) x.keyframes.push(new PZ.keyframe(frame, frame, 1));
  let moved = 0; x.onKeyframeMoved.watch(() => { moved++; });
  const before = JSON.stringify(project);
  for (const length of [30, 70, 130]) {
    editor.history.startOperation();
    tracks.moveClip({ type: 0, oldTrackIdx: 0, oldIdx: 0, start: 0, length, offset: 0, scale: length / 100 });
    editor.history.finishOperation();
    const after = JSON.stringify(project);
    for (let cycle = 0; cycle < 3; cycle++) {
      editor.history.undo(); assert.equal(JSON.stringify(project), before, `undo to 100 from ${length}`);
      assert.ok(frames.every(frame => x.hasKeyframe(frame)));
      editor.history.redo(); assert.equal(JSON.stringify(project), after, `redo to ${length}`);
    }
    editor.history.undo();
  }
  assert.ok(moved > 0);
});
