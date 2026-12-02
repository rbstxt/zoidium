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

  function createLivePreparation({ editSignals, cheapKey, scheduleIdle }) {
    const sequences = new WeakMap();
    const temporal = () => global.PZ?.zoidium?.temporal;
    const runtimeFor = viewport => temporal()?.frameSamplerRuntimes?.get(viewport.compositor);
    const stateFor = viewport => sequences.get(viewport.editor.project?.sequence);
    const cancel = controller => controller.preparation?.cancel();
    function refresh(controller) {
      const task = controller.preparation;
      if (task && !task.valid()) cancel(controller);
    }

    function resultFor(controller, frame, playing) {
      const result = stateFor(controller.viewport)?.result;
      return result?.frame === frame && result.epoch === editSignals.mutationEpoch &&
        result.generation === controller.generation && result.owner === controller.id && result.playing === playing ?
        result : null;
    }

    function ready(controller, key, frame) {
      const viewport = controller.viewport;
      const { playback, project: { sequence } } = viewport.editor;
      const playing = playback.speed !== 0;
      const epoch = editSignals.mutationEpoch, generation = controller.generation;
      refresh(controller);
      let state = sequences.get(sequence);
      if (state?.pending) return false;
      if (playing && !state?.dirty) return true;
      if (playback.currentFrame !== frame || viewport.__zoidiumPlayerPlusPaused || runtimeFor(viewport)?.previewPending) {
        return false;
      }
      state ||= {};
      sequences.set(sequence, state);
      const previous = resultFor(controller, frame, playing);
      if (previous) return previous.ready;

      const abort = new AbortController();
      const valid = () => !abort.signal.aborted && !controller.disposed && controller.generation === generation &&
        controller.key === key && editSignals.mutationEpoch === epoch && viewport.editor.project?.sequence === sequence &&
        (playback.speed !== 0) === playing && playback.currentFrame === frame &&
        !viewport.__zoidiumPlayerPlusPaused && controller.cheap === cheapKey(viewport);
      const task = { valid, writing: false, cancel() {
        abort.abort();
        if (!task.writing) finish(false);
      } };
      const started = new Set();
      controller.preparation = state.pending = task;
      function finish(prepared) {
        if (state.pending !== task) return;
        const current = valid();
        // A rejected or obsolete prepare() might already have changed its
        // object. Playback must then prepare that object before copying it.
        if ((!prepared || !current) && started.size) {
          state.dirty ||= new WeakSet();
          for (const object of started) state.dirty.add(object);
        }
        state.result = current ? { frame, epoch, generation, owner: controller.id, playing, ready: prepared } : null;
        state.pending = controller.preparation = null;
        if ((!playing && prepared) || !current) scheduleIdle(0);
      }
      async function prepare() {
        const context = { sequence, signal: abort.signal };
        try {
          for (const clip of activeClips(sequence, frame)) {
            if (!playing) await awaitResources(clip.object);
            if (!valid()) { finish(false); return; }
            const local = frame - clip.start;
            const contentFrame = temporal()?.mapLayerFrame?.(clip.object, local)?.sourceFrame ?? local;
            for (const object of clip.object.objects || []) {
              if (!object.prepare || (playing && !state.dirty.has(object))) continue;
              if (!valid()) { finish(false); return; }
              started.add(object);
              task.writing = true;
              const pending = object.prepare(contentFrame, context);
              if (typeof pending?.then === "function") await pending;
              task.writing = false;
            }
          }
        } catch (_error) { finish(false); return; }
        finish(true);
      }
      // Abort is cooperative. A task that ignores the signal retains graph
      // ownership until its promise settles, since it could still write.
      prepare();
      return state.result?.ready === true && !state.pending;
    }

    function canCapture(controller, frame, prepared) {
      const viewport = controller.viewport;
      const state = stateFor(viewport);
      if (state?.pending) return false;
      const playing = viewport.editor.playback.speed !== 0;
      if ((playing && !state?.dirty) || resultFor(controller, frame, playing)?.ready) return true;
      return activeClips(viewport.editor.project.sequence, frame).every(clip => {
        const local = frame - clip.start;
        const contentFrame = temporal()?.mapLayerFrame?.(clip.object, local)?.sourceFrame ?? local;
        return (clip.object.objects || []).every(object => !object.prepare ||
          (playing && !state?.dirty?.has(object)) || prepared.get(object) === contentFrame);
      });
    }

    return { ready, refresh, cancel, canCapture, pending: viewport => !!stateFor(viewport)?.pending };
  }

  global.ZoidiumOutputFramePreparation = { createLivePreparation, awaitResources, activeClips };
})(window);
