// Validate the render state independently of activity that only moves the playhead.
// Use native methods or send native notifications for render-affecting writes.
// After a raw write without a native notification, call ZoidiumFrameCache.touch()
// before the next draw. This includes in-place edits to keyframe control points.
(function outputFrameValidationModule(global) {
  "use strict";

  const LIVE = Symbol("live");
  // Shown while a slow project defers its full-key validation. The status
  // treats it as a placeholder, not as a rejection.
  const DEFERRED_REASON = "Project validation is deferred until editing is idle";
  const KEY_BUDGET_MS = 8;

  // Some designers call native setters before committing a history operation.
  // Track those writes on the live project, including writes from pop-outs.
  function observeProjectMutations(editSignals) {
    const projects = new WeakMap();
    const notifications = new WeakMap();
    const restore = [];
    const PZ = global.PZ;
    const property = PZ?.property;
    const keyframeEvents = ["onKeyframeChanged", "onKeyframeMoved", "onKeyframeCreated", "onKeyframeDeleted"];
    const listEvents = ["onListChanged", "onObjectAdded", "onObjectRemoved"];
    const objectEvents = ["onParentChanged", "onLengthChanged", "onLoaded", "onShaderError"];
    const dynamicEvents = ["onExpressionChanged", "onAnimatedChanged"];
    const sequenceEvents = ["onClipCreated", "onClipDeleted", "onClipMoved", "onTrackCreated", "onTrackDeleted",
      "onTrackMoved", "onScheduleCreated", "onScheduleUnloaded"];
    function remember(owner, source, names) {
      for (const name of names) {
        const notification = source?.[name];
        if (notification && !notifications.has(notification)) notifications.set(notification, { owner, name });
      }
    }

    // JSON.stringify calls the replacer with the original object in its
    // holder, even when toJSON() returned a different value. This covers
    // objects already constructed before the observer was installed.
    function observe(key, value) {
      const owner = this[key];
      if (!owner || typeof owner !== "object") return value;
      if ((PZ?.objectList && owner instanceof PZ.objectList) ||
          (PZ?.propertyList && owner instanceof PZ.propertyList)) {
        remember(owner, owner, listEvents);
      }
      if (property?.static && owner instanceof property.static) remember(owner, owner, ["onChanged"]);
      if (property?.dynamic && owner instanceof property.dynamic) {
        remember(owner, owner, dynamicEvents);
        remember(owner, owner, keyframeEvents);
        remember(owner.keyframes, owner.keyframes, listEvents);
      }
      if (PZ?.object && owner instanceof PZ.object) {
        remember(owner, owner, objectEvents);
        for (const child of owner.children || []) remember(child, child, listEvents);
      }
      if (PZ?.sequence && owner instanceof PZ.sequence) remember(owner, owner.ui, sequenceEvents);
      if (projects.has(owner)) remember(owner, owner.assets, ["onAssetCreated", "onAssetRemoved"]);
      return value;
    }
    function watched(object) {
      for (let node = object; node; node = node.parent) {
        if (projects.has(node)) return true;
      }
      return false;
    }
    function notice(reason, write, owner, receiver, args) {
      if (!watched(owner)) return write.apply(receiver, args);
      editSignals.signal(reason);
      try { return write.apply(receiver, args); }
      finally { editSignals.signal(reason); }
    }
    function patch(target, name, member, replacementFor) {
      const descriptor = target && Object.getOwnPropertyDescriptor(target, name);
      const write = descriptor?.[member];
      if (typeof write !== "function" || !descriptor.configurable) return;
      const replacement = replacementFor(write);
      Object.defineProperty(target, name, { ...descriptor, [member]: replacement });
      restore.push(() => {
        if (Object.getOwnPropertyDescriptor(target, name)?.[member] === replacement) {
          Object.defineProperty(target, name, descriptor);
        }
      });
    }
    function wrap(target, name, member = "value") {
      patch(target, name, member, write => function () {
        return notice("project." + name, write, this, this, arguments);
      });
    }
    wrap(property?.static?.prototype, "set");
    const keyframes = property?.dynamic?.keyframes?.prototype;
    for (const method of ["set", "sortKeyframes", "moveKeyframe", "scaleKeyframes", "shiftKeyframes"]) {
      wrap(keyframes, method);
    }
    wrap(keyframes, "animated", "set");
    wrap(PZ?.keyframe?.prototype, "load");
    wrap(PZ?.objectList?.prototype, "splice");
    for (const method of ["add", "addAll", "remove", "removeAll"]) wrap(PZ?.propertyList?.prototype, method);

    const observable = PZ?.observable;
    patch(observable?.prototype, "update", "value", update => function (first, second) {
      let event = notifications.get(this);
      if (!event && PZ?.keyframe) {
        // Move notifications pass the operation first and the keyframe second.
        const key = second instanceof PZ.keyframe ? second : first;
        if (key instanceof PZ.keyframe) {
          const channel = key.parent?.parent;
          const name = keyframeEvents.find(name => channel?.[name] === this);
          if (name) event = { owner: channel, name };
        }
      }
      if (!event) return update.apply(this, arguments);
      const { owner, name } = event;
      const source = name === "onParentChanged" && !watched(owner) ? first : owner;
      return notice("project." + name, update, source, this, arguments);
    });
    const define = observable?.defineObservableProp;
    if (typeof define === "function") {
      const defineAndWatch = function (object, name, event) {
        const result = define.apply(this, arguments);
        if (PZ.object && object instanceof PZ.object && ["parent", "length", "expression", "loaded"].includes(name)) {
          remember(object, object, [event]);
        }
        return result;
      };
      observable.defineObservableProp = defineAndWatch;
      restore.push(() => {
        if (observable.defineObservableProp === defineAndWatch) observable.defineObservableProp = define;
      });
    }

    return {
      observe,
      watch(project) {
        if (!project) return null;
        projects.set(project, (projects.get(project) || 0) + 1);
        return () => {
          const count = projects.get(project) - 1;
          if (count) projects.set(project, count);
          else projects.delete(project);
        };
      },
      dispose() { for (const unpatch of restore.reverse()) unpatch(); },
    };
  }

  // The frame ranges that differ between two keys when only clips on the
  // timeline changed, or null when any frame can differ. Only a same-position
  // clip edit is narrowed this way; additions, removals and every project or
  // track change outside the clips drop the whole cache. Time effects,
  // expressions and track inputs can read another time or track, so they are
  // never narrowed.
  function changedRanges(sequence, before, after) {
    const readsElsewhere = node => node._zoidiumFrameSampler || node._zoidiumTemporal ||
      node.effects?.some(readsElsewhere) || node.objects?.some(readsElsewhere) || tracksRead(node.nestedTracks?.() || []);
    const tracksRead = tracks => tracks.some(track => track.clips.some(clip => clip.object && readsElsewhere(clip.object)));
    if (sequence.properties.motionBlur?.get() || tracksRead(sequence.videoTracks || []) ||
        /"(?:expression|_zoidiumLayerInput|_zoidiumSourceTrack)":|"track:/.test(after)) return null;
    let keys;
    try { keys = [JSON.parse(before), JSON.parse(after)]; }
    catch (_error) { return null; }
    const tracks = keys.map(key => key?.[0]?.sequence?.videoTracks);
    if (!Array.isArray(tracks[0]) || !Array.isArray(tracks[1]) || tracks[0].length !== tracks[1].length) return null;
    if (tracks.some(list => list.some(track => !Array.isArray(track?.clips)))) return null;
    if (tracks[0].some((track, index) => track.clips.length !== tracks[1][index].clips.length)) return null;
    const withoutClips = keys.map(key => {
      const copy = JSON.parse(JSON.stringify(key));
      for (const track of copy[0]?.sequence?.videoTracks || []) track.clips = [];
      return copy;
    });
    if (JSON.stringify(withoutClips[0]) !== JSON.stringify(withoutClips[1])) return null;
    const ranges = [];
    for (const [trackIndex, track] of tracks[0].entries()) {
      for (const [clipIndex, clip] of track.clips.entries()) {
        const other = tracks[1][trackIndex].clips[clipIndex];
        if (JSON.stringify(clip) === JSON.stringify(other)) continue;
        const start = Math.min(clip.start, other.start);
        const end = Math.max(clip.start + clip.length, other.start + other.length);
        if (![start, end].every(Number.isFinite)) return null;
        ranges.push([start, end]);
      }
    }
    return ranges;
  }

  function createValidation({ model, editSignals, identity, approvedPlugins, debug, observe }) {
    function editingComposition(project) {
      return global.PZ?.precomp?.isEditing?.(project) === true;
    }

    function drawsProjectSequence(viewport) {
      const { project, sequence } = viewport.editor;
      const composited = viewport.compositor._sequence;
      return (sequence === undefined || sequence === project.sequence) &&
        (composited === undefined || composited === project.sequence);
    }

    // Cheap state that can change without an edit: asset replacement and
    // loading, fonts, plugin activation, drawing-buffer size and render settings.
    function cheapKey(viewport) {
      const project = viewport.editor.project;
      const gl = viewport.renderer.context;
      const renderer = viewport.renderer;
      return JSON.stringify([
        identity(project), identity(project.sequence), drawsProjectSequence(viewport), editingComposition(project),
        // Font and image loading finishes without an edit signal.
        Object.entries(project.assets?.list || {}).map(([id, asset]) =>
          [id, identity(asset), identity(asset.file), asset.url, asset.sha256, asset.size, asset.filename,
            model.assetCompletion(asset, identity)]),
        project.sequence.videoTracks.map(track => track.enabled),
        gl.drawingBufferWidth, gl.drawingBufferHeight,
        viewport.__zoidiumPlayerPlusExactEffects === true,
        viewport.shadingSelect?.value || "Rendered",
        [viewport.compositor?.readBuffer?.width ?? null, viewport.compositor?.readBuffer?.height ?? null],
        viewport.compositor.__zoidiumRenderSettings || null,
        renderer.shadowMap.enabled, renderer.shadowMap.type, renderer.gammaInput, renderer.gammaOutput,
        renderer.toneMapping, renderer.toneMappingExposure,
        editSignals.pluginEpoch, global.PZ?.zoidium?.getDebugPlugins?.().map(plugin =>
          [plugin.id, plugin.version, plugin.enabled, plugin.phase, plugin.activationStarted, !!plugin.lastError]),
        editSignals.fontEpoch, global.document.fonts?.status,
      ]);
    }

    function fullKey(controller) {
      const viewport = controller.viewport;
      controller.keyReason = null;
      if (editingComposition(viewport.editor.project)) {
        controller.keyReason = "A Precomp+ composition is open, so this timeline is not cached";
        return null;
      }
      if (!drawsProjectSequence(viewport)) {
        controller.keyReason = "The viewport is drawing a different sequence";
        return null;
      }
      const plugins = global.PZ?.zoidium?.getDebugPlugins?.();
      // Registration can still change shared factories while any plugin loads.
      // Failed plugins need the serialized requirements check in revisionOf().
      if (!plugins || plugins.some(plugin => plugin.phase === "loading")) {
        controller.keyReason = "Plugins are loading or have errors";
        return null;
      }
      if (global.document?.fonts?.status === "loading") {
        controller.keyReason = "Fonts are loading";
        return null;
      }
      try {
        return model.revisionOf(viewport, plugins, identity, editSignals.fontEpoch, approvedPlugins,
          reason => { controller.keyReason = reason; }, observe);
      } catch (_error) {
        controller.keyReason = "Project state could not be validated";
        return null;
      }
    }

    // Unknown input can still land changes during the hot window. Follow it
    // with a final validation even if a draw validated during the window.
    function keyFor(controller) {
      const viewport = controller.viewport;
      const cheap = cheapKey(viewport);
      const conservative = editSignals.uncertainInputHot() || !!viewport.editor.history?.operation;
      const epoch = editSignals.mutationEpoch;
      if (conservative || controller.conservative || controller.validated !== epoch || controller.cheap !== cheap) {
        if ((editSignals.isHot() || conservative) && controller.keyCost > KEY_BUDGET_MS) {
          controller.reason = DEFERRED_REASON;
          debug.liveDraws += 1;
          return LIVE;
        }
        const cause = conservative ? "hot" : controller.validated !== epoch ? "signal" : "cheap";
        debug.validationCauses[cause] = (debug.validationCauses[cause] || 0) + 1;
        const start = performance.now();
        controller.full = fullKey(controller);
        controller.keyCost = performance.now() - start;
        controller.cheap = cheap;
        controller.validated = epoch;
        controller.conservative = conservative;
        if (controller.reason === DEFERRED_REASON) controller.reason = null;
        debug.validations += 1;
      } else if (debug.assertKeys) {
        const fresh = fullKey(controller);
        if (fresh !== controller.full) {
          debug.keyMismatches += 1;
          let at = 0;
          const before = controller.full || "";
          while (at < before.length && before[at] === fresh?.[at]) at += 1;
          debug.lastMismatch = [before.slice(Math.max(0, at - 160), at + 160), fresh?.slice(Math.max(0, at - 160), at + 160)];
          controller.full = fresh;
        }
      }
      return controller.full;
    }

    return { keyFor, fullKey, cheapKey };
  }

  const api = { LIVE, DEFERRED_REASON, changedRanges, createValidation, observeProjectMutations };
  if (typeof module === "object" && module.exports) module.exports = api;
  else global.ZoidiumOutputFrameValidation = api;
})(typeof window !== "undefined" ? window : globalThis);
