// Validate the render state independently of activity that only moves the playhead.
(function outputFrameValidationModule(global) {
  "use strict";

  const LIVE = Symbol("live");
  const KEY_BUDGET_MS = 8;

  // Some designers call native setters before committing a history operation.
  // Track those writes on the live project, including writes from pop-outs.
  // Code that assigns raw fields outside these APIs must still call touch().
  function observeProjectMutations(editSignals) {
    const projects = new WeakMap();
    const keyframeNotifications = new WeakMap();
    const restore = [];
    const PZ = global.PZ;
    const property = PZ?.property;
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
    // Native channels allocate their own notification. Record its owner as
    // the key serializes the channel, including channels already loaded.
    patch(keyframes, "toJSON", "value", serialize => function () {
      const notification = this.onKeyframeChanged;
      if (notification && watched(this)) keyframeNotifications.set(notification, this);
      return serialize.apply(this, arguments);
    });
    patch(observable?.prototype, "update", "value", update => function (key) {
      let owner = keyframeNotifications.get(this);
      if (!owner && PZ?.keyframe && key instanceof PZ.keyframe) {
        const channel = key.parent?.parent;
        if (channel?.onKeyframeChanged === this) owner = channel;
      }
      return notice("project.onKeyframeChanged", update, owner, this, arguments);
    });
    const define = observable?.defineObservableProp;
    if (property?.dynamic && typeof define === "function") {
      const defineAndWatch = function (object, name, event) {
        const result = define.apply(this, arguments);
        if (name === "expression" && object instanceof property.dynamic) {
          const notification = object[event];
          const update = notification.update;
          notification.update = function () { return notice("project.expression", update, object, this, arguments); };
        }
        return result;
      };
      observable.defineObservableProp = defineAndWatch;
      restore.push(() => {
        if (observable.defineObservableProp === defineAndWatch) observable.defineObservableProp = define;
      });
    }

    return {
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

  function createValidation({ model, editSignals, identity, approvedPlugins, debug }) {
    // Cheap state that can change without an edit: asset replacement and
    // loading, fonts, plugin activation, drawing-buffer size and render settings.
    function cheapKey(viewport) {
      const project = viewport.editor.project;
      const gl = viewport.renderer.context;
      const renderer = viewport.renderer;
      return JSON.stringify([
        identity(project), identity(project.sequence),
        // Font and image loading finishes without an edit signal.
        Object.entries(project.assets?.list || {}).map(([id, asset]) =>
          [id, identity(asset), identity(asset.file), asset.url, asset.sha256, asset.size, asset.filename,
            model.assetCompletion(asset, identity)]),
        project.sequence.videoTracks.map(track => track.enabled),
        gl.drawingBufferWidth, gl.drawingBufferHeight,
        viewport.__zoidiumPlayerPlusExactEffects === true,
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
          reason => { controller.keyReason = reason; });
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
        if ((editSignals.isHot() || conservative || viewport.editor.playback.speed !== 0) &&
            controller.keyCost > KEY_BUDGET_MS) {
          controller.reason = "Project validation is deferred until playback stops and editing is idle";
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

  const api = { LIVE, createValidation, observeProjectMutations };
  if (typeof module === "object" && module.exports) module.exports = api;
  else global.ZoidiumOutputFrameValidation = api;
})(typeof window !== "undefined" ? window : globalThis);
