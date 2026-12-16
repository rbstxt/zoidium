(function installMainViewport() {
  "use strict";

  // Upstream CM3 builds its main viewport inside the editor bootstrap but,
  // unlike the OpenZoid checkout, never exposes it. The Trapcode designer,
  // the Optical Flares editor, and the VHS/Datamosh setup windows all borrow
  // `editor.mainViewport` for their live preview panes and render black
  // without it. This core script tracks viewport construction and restores
  // the alias on every known editor instance.
  if (typeof PZ === "undefined" || !PZ.ui || typeof PZ.ui.viewport !== "function") {
    return;
  }
  if (PZ.ui.viewport.__zoidiumMainViewport) {
    return;
  }

  // CM3 adds a layer to the scene of the compositor, draws it and removes it.
  // After an error the layer stayed there and broke every later frame, also in
  // the next project.
  const compositor = PZ.compositor?.prototype, compositeScene = compositor?.compositeScene;
  if (typeof compositeScene === "function") compositor.compositeScene = function () {
    try { return compositeScene.apply(this, arguments); }
    finally { while (this.scene.children[0]) this.scene.remove(this.scene.children[0]); }
  };

  var Original = PZ.ui.viewport;
  var instances = [];
  var renderErrorNotified = false;
  var LOADING_RETRY_MS = 30000;

  // r91 builds new caches when a lost context is restored, but the dispose
  // listeners of the old ones stay on every texture, target and geometry. A
  // later dispose() then deletes a handle of the lost context, which is an
  // error in the restored one. From the first loss on, delete only what the
  // current context created.
  const GL_OBJECTS = ["Texture", "Buffer", "Framebuffer", "Renderbuffer", "Program", "Shader"];
  function watchContext(renderer) {
    const gl = renderer?.context, canvas = renderer?.domElement;
    if (!gl?.isContextLost || !canvas?.addEventListener) return null;
    let current = null;
    function lost() {
      const installed = current !== null;
      current = new WeakSet();
      if (installed) return;
      for (const kind of GL_OBJECTS) {
        const create = gl["create" + kind], remove = gl["delete" + kind];
        gl["create" + kind] = function () {
          const object = create.apply(this, arguments);
          if (object && !this.isContextLost()) current.add(object);
          return object;
        };
        gl["delete" + kind] = function (object) {
          if (object && current.has(object)) remove.call(this, object);
        };
      }
    }
    canvas.addEventListener("webglcontextlost", lost);
    return () => canvas.removeEventListener("webglcontextlost", lost);
  }

  // CM3 takes the guide of the last 3D selection out of the viewport, but does
  // not release its GPU buffers. It also builds a guide for an object that could
  // not load, which has no camera or light to show, and stops with an error.
  const helper = PZ.ui.helper3d?.prototype, helperChanged = helper?.objectsChanged;
  if (typeof helperChanged === "function") {
    helper.objectsChanged = function () {
      const old = this.helper, unavailable = this.objects?.length === 1 && this.objects[0]?._zoidiumUnavailable;
      const result = unavailable ? undefined : helperChanged.apply(this, arguments);
      if (unavailable && old) {
        this.viewport.threeObj.remove(old);
        this.helper = null;
      }
      if (old && old !== this.helper) old.traverse(part => { part.geometry?.dispose(); part.material?.dispose(); });
      return result;
    };
  }

  // Subclassing keeps `instanceof PZ.ui.viewport` (now this class) true and
  // preserves the prototype chain; upstream never `.call`s the constructor
  // and never checks statics, both verified against the staged runtime.
  class TrackedViewport extends Original {
    constructor(...args) {
      super(...args);
      instances.push(this);
      PZ.zoidium?.projectResources?.observeEditor(this.editor);
      // r91's private render-state cache holds lights and their parent scenes.
      // compile() initializes a pair's state before visiting its scene. Empty
      // descriptors clear those references without touching live GPU resources.
      // Store numeric IDs only so this tracker cannot retain a project itself.
      const pairs = new Map();
      const renderer = this.renderer;
      if (renderer && typeof THREE !== "undefined" && String(THREE.REVISION) === "91") {
        for (const method of ["render", "compile"]) {
          const original = renderer[method];
          renderer[method] = function (scene, camera, ...rest) {
            if (scene && camera) pairs.set(scene.id + "," + camera.id, [scene.id, camera.id]);
            return original.call(this, scene, camera, ...rest);
          };
        }
      }
      this.__zoidiumShaderPrograms = globalThis.ZoidiumShaderPrograms?.install(renderer, globalThis.THREE?.REVISION);
      this.__zoidiumUnwatchContext = watchContext(renderer);
      this.__zoidiumReleaseRenderState = () => {
        if (pairs.size) {
          for (const [sceneId, cameraId] of pairs.values()) {
            renderer.compile({ id: sceneId, traverse() {} }, {
              id: cameraId, matrixWorldInverse: new THREE.Matrix4(),
            });
          }
          pairs.clear();
        }
        renderer?.renderLists?.dispose?.();
      };
      // Preview prefetch and clip deletion also release render state. Program
      // variants are reusable across those, so only a new project clears them.
      this.__zoidiumProjectChanged = () => {
        // Each project gets the whole waiting time for its own files.
        this.__zoidiumDeferredSince = null;
        this.__zoidiumRetryRender?.();
        this.__zoidiumShaderPrograms?.clear();
        this.__zoidiumReleaseRenderState();
      };
      this.editor?.onProjectChanged?.watch?.(this.__zoidiumProjectChanged);
    }

    render(...args) {
      if (this.__zoidiumRenderFailed) {
        if (!this.enabled) return;
        // Drawing was switched on again, so try once more.
        this.__zoidiumRenderFailed = false;
      }
      // CM3 schedules another frame even when WebGL initialization failed.
      // Stop that loop instead of throwing on missing widgets every frame.
      if (!this.widget2d || !this.widget3d || !this.renderer || !this.compositor) {
        this.enabled = false;
        if (this.animFrameReq) cancelAnimationFrame(this.animFrameReq);
        return;
      }
      // Nothing can be drawn until the browser restores the context, and an
      // effect must not keep what it reads back from a lost one.
      if (this.renderer.context?.isContextLost?.()) {
        this.animFrameReq = requestAnimationFrame(this._renderFn);
        return;
      }
      try {
        const result = super.render(...args);
        this.__zoidiumRenderDeferred = false;
        this.__zoidiumDeferredSince = null;
        if (this.__zoidiumRetryRender) this.__zoidiumStopRetry();
        return result;
      } catch (error) {
        // Some native effects read their pass before its shader file arrives.
        // Keep the scheduled frame and draw again while the project loads.
        if (PZ.zoidium?.projectResources?.isLoading?.(this.editor?.project)) {
          const now = Date.now();
          this.__zoidiumDeferredSince ??= now;
          if (now - this.__zoidiumDeferredSince < LOADING_RETRY_MS) {
            this.__zoidiumRenderDeferred = true;
            return;
          }
        }
        // Upstream schedules the next frame before drawing. A plugin error
        // must not turn into an exception and CPU work on every frame.
        this.__zoidiumRenderFailed = true;
        this.__zoidiumDeferredSince = null;
        this.enabled = false;
        if (this.animFrameReq != null) cancelAnimationFrame(this.animFrameReq);
        this.animFrameReq = null;
        this.__zoidiumRetryOnEdit();
        const message = String(error?.stack || error);
        if (message === this.__zoidiumRenderError) return;
        this.__zoidiumRenderError = message;
        console.error("[Zoidium] Preview rendering stopped after an error", error);
        if (!renderErrorNotified) {
          renderErrorNotified = true;
          globalThis.ZoidiumUI?.notify?.({
            title: "Preview stopped",
            message: "A rendering error stopped the preview. Undo your last change or edit the project to draw again. If it stays stopped, save your project and reload the editor. See the debug log for details.",
          });
        }
      }
    }

    // The change that follows a failure, often an Undo, can remove its cause.
    // Draw again after each edit instead of staying stopped until a reload.
    __zoidiumRetryOnEdit() {
      if (this.__zoidiumRetryRender) return;
      let timer = null;
      this.__zoidiumRetryRender = () => {
        if (timer !== null) return;
        // Let the edit finish first.
        timer = setTimeout(() => {
          timer = null;
          if (this.__zoidiumRenderFailed && !this.enabled) this.enabled = true;
        }, 0);
      };
      const edits = globalThis.ZoidiumEditSignals?.subscribe?.(reason => {
        if (reason === "history.finishOperation" || reason === "plugin-state-change") this.__zoidiumRetryRender?.();
      });
      this.__zoidiumStopRetry = () => {
        clearTimeout(timer);
        edits?.unwatch();
        this.__zoidiumRetryRender = this.__zoidiumStopRetry = null;
        this.__zoidiumRenderError = null;
      };
    }

    resize(...args) {
      if (!this.renderer || !this.camera || !this.widget2d) return;
      return super.resize(...args);
    }

    // CM3 disposes a viewport's renderer in unload(). Release the tracked
    // reference and any editor alias pointing at it so a retired viewport is
    // never kept alive or handed to a plugin window as its preview.
    unload(...args) {
      globalThis.ZoidiumFrameCache?.release(this);
      this.__zoidiumStopRetry?.();
      this.__zoidiumUnwatchContext?.();
      this.__zoidiumShaderPrograms?.dispose();
      this.editor?.onProjectChanged?.unwatch?.(this.__zoidiumProjectChanged);
      const index = instances.indexOf(this);
      if (index >= 0) instances.splice(index, 1);
      if (this.editor && this.editor.mainViewport === this) this.editor.mainViewport = null;
      this.enabled = false;
      if (this.animFrameReq) cancelAnimationFrame(this.animFrameReq);
      if (!this.compositor) {
        this.renderer?.dispose?.();
        return;
      }
      return typeof super.unload === "function" ? super.unload(...args) : undefined;
    }
  }
  try {
    Object.defineProperty(TrackedViewport, "name", { value: Original.name || "viewport" });
  } catch (_error) { /* name is cosmetic */ }
  try {
    for (const key of Object.getOwnPropertyNames(Original)) {
      if (key === "prototype" || key === "name" || key === "length") continue;
      TrackedViewport[key] = Original[key];
    }
  } catch (_error) { /* statics are best-effort */ }
  TrackedViewport.__zoidiumMainViewport = true;
  PZ.ui.viewport = TrackedViewport;

  function mainViewportFor(editor) {
    for (let index = instances.length - 1; index >= 0; index -= 1) {
      if (!editor || instances[index].editor === editor) return instances[index];
    }
    return instances.length ? instances[instances.length - 1] : null;
  }

  function aliasEditorViewport() {
    var editors = [];
    try {
      if (typeof globalThis !== "undefined") {
        if (globalThis.CM) editors.push(globalThis.CM);
        if (globalThis.ZOIDIUM_EDITOR && globalThis.ZOIDIUM_EDITOR !== globalThis.CM) {
          editors.push(globalThis.ZOIDIUM_EDITOR);
        }
        if (globalThis.VE) editors.push(globalThis.VE);
      }
    } catch (_error) { /* globals unavailable */ }
    for (const editor of editors) {
      try {
        if (editor && !editor.mainViewport) {
          editor.mainViewport = mainViewportFor(editor);
        }
      } catch (_error) { /* alias is best-effort */ }
    }
  }

  try {
    if (PZ.zoidium && typeof PZ.zoidium.define === "function") {
      PZ.zoidium.define("mainViewport", {
        for: mainViewportFor,
        alias: aliasEditorViewport,
      }, "zoidium/main-viewport");
    }
  } catch (_error) { /* diagnostics must not break boot */ }

  // Viewports are constructed inside initTool(), after pre-init scripts run,
  // so alias once the extension layer reports ready, with a short fallback
  // poll in case the ready event predates this install.
  function aliasWithRetry(attempts) {
    aliasEditorViewport();
    if (attempts > 0) {
      const known = (() => {
        try {
          return !!((globalThis.CM && globalThis.CM.mainViewport) ||
            (globalThis.VE && globalThis.VE.mainViewport));
          // An unreadable host global stops the retry poll.
        } catch (_error) { return true; }
      })();
      if (!known) setTimeout(() => aliasWithRetry(attempts - 1), 500);
    }
  }

  try {
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("zoidium:ready", () => aliasWithRetry(5));
    } else {
      aliasWithRetry(5);
    }
  } catch (_error) {
    // Without an event target the alias runs once with no retry.
    aliasWithRetry(0);
  }
})();
