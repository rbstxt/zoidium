// Cache-owned preparations may write to the live graph even after a seek.
(function outputFramePreparationModule(global) {
  "use strict";

  async function awaitResources(object, seen = new Set()) {
    if (!object || typeof object !== "object" || seen.has(object)) return;
    seen.add(object);
    await object.loading;
    await object.loadShaders;
    if (object.image) await object.image.loading;
    if (object.font) { await object.font.loading; await object.font.loading3d; }
    if (object.texture) await object.texture.loading;
    for (const child of object.children || []) {
      if (Array.isArray(child)) { for (const item of child) await awaitResources(item, seen); }
      else await awaitResources(child, seen);
    }
  }

  function activeClips(sequence, frame) {
    return (sequence.videoTracks || []).filter(track => track.enabled !== false)
      .map(track => track.getCurrentClip?.(frame)).filter(clip => clip?.object);
  }

  function* preparingObjects(objects, frame) {
    for (const object of objects || []) {
      if (!object || (typeof object.zoidiumSkipsWork === "function" && object.zoidiumSkipsWork(frame))) continue;
      if (typeof object.prepare === "function") yield object;
      else yield* preparingObjects(object.objects, frame);
    }
  }

  function createLivePreparation({ editSignals, cheapKey, isIdle, scheduleIdle }) {
    const sequences = new WeakMap();
    const stateFor = viewport => sequences.get(viewport.editor.project?.sequence);
    const sourceFrame = (clip, frame) => {
      const local = frame - clip.start;
      return global.PZ?.zoidium?.temporal?.mapLayerFrame?.(clip.object, local)?.sourceFrame ?? local;
    };
    const cancel = controller => controller.preparation?.cancel();

    function resultFor(controller, frame) {
      const result = stateFor(controller.viewport)?.result;
      return result?.frame === frame && result.epoch === editSignals.mutationEpoch &&
        result.generation === controller.generation && result.owner === controller.id &&
        result.cheap === controller.cheap ? result : null;
    }

    function refresh(controller) {
      const { viewport } = controller;
      const { playback } = viewport.editor;
      const state = stateFor(viewport);
      if (state?.result?.owner === controller.id &&
          (playback.speed !== 0 || !resultFor(controller, playback.currentFrame))) state.result = null;
      const task = controller.preparation;
      if (task && !task.valid()) cancel(controller);
    }

    function preparePaused(controller, key, frame) {
      const viewport = controller.viewport;
      const { playback, project: { sequence } } = viewport.editor;
      if (!isIdle(viewport) || playback.currentFrame !== frame) return;
      let state = sequences.get(sequence);
      if (state?.pending || resultFor(controller, frame)) return;
      state ||= { revision: 0 };
      sequences.set(sequence, state);

      const abort = new AbortController();
      const activity = editSignals.epoch, epoch = editSignals.mutationEpoch;
      const { generation, cheap } = controller;
      const valid = () => !abort.signal.aborted && !controller.disposed && controller.generation === generation &&
        controller.key === key && editSignals.epoch === activity && viewport.editor.project?.sequence === sequence &&
        playback.currentFrame === frame && isIdle(viewport) && cheapKey(viewport) === cheap;
      const task = { valid, writing: false, cancel() {
        abort.abort();
        if (!task.writing) finish(false);
      } };
      state.result = null;
      controller.preparation = state.pending = task;
      function finish(prepared) {
        if (state.pending !== task) return;
        const current = valid();
        state.result = current ? { frame, epoch, generation, cheap, owner: controller.id, ready: prepared } : null;
        state.pending = controller.preparation = null;
        if (prepared || !current) scheduleIdle(0);
      }
      async function prepare() {
        const context = { sequence, signal: abort.signal };
        try {
          for (const clip of activeClips(sequence, frame)) {
            await awaitResources(clip.object);
            if (!valid()) { finish(false); return; }
            const contentFrame = sourceFrame(clip, frame);
            for (const object of preparingObjects(clip.object.objects, contentFrame)) {
              if (!valid()) { finish(false); return; }
              state.revision += 1;
              task.writing = true;
              const pending = object.prepare(contentFrame, context);
              if (typeof pending?.then === "function") await pending;
              task.writing = false;
            }
          }
        } catch (_error) { finish(false); return; }
        finish(true);
      }
      // A writer may ignore abort. Keep its revision and pending state until
      // it settles so an overlapping draw cannot certify a capture.
      prepare();
    }

    function revision(viewport) {
      const state = stateFor(viewport);
      return state?.pending?.writing ? null : state?.revision ?? 0;
    }

    function canCapture(controller, frame, prepared) {
      const { viewport } = controller;
      if (revision(viewport) === null) return false;
      // Native playback runs update() and draw without a prepare() record.
      if (!prepared && viewport.editor.playback.speed === 0 && resultFor(controller, frame)?.ready) return true;
      const sequence = viewport.editor.project.sequence;
      return activeClips(sequence, frame).every(clip => {
        const contentFrame = sourceFrame(clip, frame);
        for (const object of preparingObjects(clip.object.objects, contentFrame)) {
          if (prepared?.get(object) !== contentFrame) return false;
        }
        return true;
      });
    }

    return { preparePaused, refresh, cancel, canCapture, revision };
  }

  global.ZoidiumOutputFramePreparation = { createLivePreparation, awaitResources, activeClips };
})(window);
