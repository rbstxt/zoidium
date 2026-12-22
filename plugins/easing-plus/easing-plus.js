"use strict";

// Easing+ curve editor: a floating Bezier editor for keyframe easing plus
// shape-preserving keyframe moves and "Ez+" button labels.
//
// The implementation lives in sibling bundle files loaded through the shared
// module loader; this entry only owns the plugin state, the stylesheet and
// the two top-level host patches. Every host mutation registers its undo
// with context.lifecycle.onDispose before it happens, so a failed activation
// rolls back fully (see docs/plugin-api.md).

const STYLE_ID = "zoidium-easing-plus-style";
const STYLE_URL = "./plugins/easing-plus/easing-plus.css?v=21";
const PART_ROOT = "./plugins/easing-plus/";
const PART_FILES = {
  curves: "./easing-curves.js",
  clipboard: "./easing-clipboard.js",
  host: "./easing-host.js",
  dialog: "./easing-dialog.js",
};

const EasingPlus = (() => {
  const state = {
    active: false,
    dialog: null,
    editor: null,
    originalEaseDropDown: null,
    patchedEaseDropDown: null,
    originalCorrectCurve: null,
    patchedCorrectCurve: null,
    ui: null,
    easeButtons: null,
    displayRows: null,
    originalCreateKeyframeControls: null,
    patchedCreateKeyframeControls: null,
    originalMoveKeyframe: null,
    patchedMoveKeyframe: null,
    originalSetValue: null,
    patchedSetValue: null,
    originalStartMove: null,
    patchedStartMove: null,
    originalFinishMove: null,
    patchedFinishMove: null,
    originalScaleKeyframes: null,
    patchedScaleKeyframes: null,
    pendingDragShapes: new Map(),
    getAsset: null,
    parts: null,
  };

  function loadParts(context) {
    const getAsset =
      context && typeof context.getAsset === "function" ? context.getAsset : null;
    const modules =
      (context && context.apis && context.apis.modules) ||
      (typeof ZoidiumPluginApis !== "undefined" ? ZoidiumPluginApis.modules : null);
    if (getAsset && modules && typeof modules.createRequire === "function") {
      const require = modules.createRequire(getAsset, { root: PART_ROOT });
      return {
        curves: require(PART_FILES.curves),
        clipboard: require(PART_FILES.clipboard),
        hostFactory: require(PART_FILES.host),
        dialogFactory: require(PART_FILES.dialog),
      };
    }
    throw new Error("Easing+ needs the plugin bundle asset resolver.");
  }

  function installStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const bundledStyle = state.getAsset?.("text", STYLE_URL);
    if (typeof bundledStyle === "string") {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = bundledStyle;
      document.head.appendChild(style);
      return;
    }
    const link = document.createElement("link");
    link.id = STYLE_ID;
    link.rel = "stylesheet";
    link.href = STYLE_URL;
    document.head.appendChild(link);
  }

  function uninstallStyle() {
    document.getElementById(STYLE_ID)?.remove();
  }

  function activate(context) {
    if (state.active) return;
    const parts = loadParts(context);
    const curves = parts.curves;
    const later = (step) => {
      try {
        context.lifecycle?.onDispose?.(step);
      } catch (error) {
        // A lifecycle registrar must never break activation.
      }
    };
    state.active = true;
    state.getAsset = context.getAsset;
    state.ui = context.ui || null;
    state.editor = context.editor || window.CM;
    const host = parts.hostFactory(state, { curves, dispose: later });
    const dialog = parts.dialogFactory(state, {
      curves,
      clipboard: parts.clipboard,
      applyCurveToTarget: host.applyCurveToTarget,
    });
    state.parts = { curves, clipboard: parts.clipboard, host, dialog };
    later(uninstallStyle);
    installStyle();
    later(() => {
      if (window.PZ?.tween?.correctCurve === state.patchedCorrectCurve) {
        window.PZ.tween.correctCurve = state.originalCorrectCurve;
      }
    });
    const originalCorrectCurve = window.PZ.tween.correctCurve;
    const shouldPreserve = curves.shouldPreserveCrossingX;
    state.originalCorrectCurve = originalCorrectCurve;
    state.patchedCorrectCurve = function (start, end) {
      if (shouldPreserve(start, end)) return 1;
      return originalCorrectCurve(start, end);
    };
    window.PZ.tween.correctCurve = state.patchedCorrectCurve;
    later(() => {
      if (window.PZ?.editor?.showEaseDropDown === state.patchedEaseDropDown) {
        window.PZ.editor.showEaseDropDown = state.originalEaseDropDown;
      }
    });
    state.originalEaseDropDown = window.PZ.editor.showEaseDropDown;
    state.patchedEaseDropDown = function (button) {
      const targets = host.resolveTargets(button);
      if (!targets) return state.originalEaseDropDown.apply(this, arguments);
      dialog.createDialog(targets);
    };
    window.PZ.editor.showEaseDropDown = state.patchedEaseDropDown;
    host.installEaseButtonLabels();
    host.installShapePreservation();
  }

  function deactivate() {
    if (!state.active) return;
    state.parts?.dialog?.closeDialog();
    state.parts?.host?.uninstallEaseButtonLabels();
    state.parts?.host?.uninstallShapePreservation();
    if (window.PZ?.editor?.showEaseDropDown === state.patchedEaseDropDown) {
      window.PZ.editor.showEaseDropDown = state.originalEaseDropDown;
    }
    if (window.PZ?.tween?.correctCurve === state.patchedCorrectCurve) {
      window.PZ.tween.correctCurve = state.originalCorrectCurve;
    }
    uninstallStyle();
    state.active = false;
    state.editor = null;
    state.getAsset = null;
    state.originalEaseDropDown = null;
    state.patchedEaseDropDown = null;
    state.originalCorrectCurve = null;
    state.patchedCorrectCurve = null;
    state.ui = null;
    state.parts = null;
  }

  // Unit-test surface. In the runtime bundle the parts load per activation;
  // under Node they are preloaded here so tests can pin the pure helpers
  // without activating. The parts always load through the real shared bundle
  // loader (context.apis.modules.createRequire) backed by a disk asset
  // resolver, never through Node's own require, so tests pin the same
  // root-scoped modules the shipped bundle runs. The loader is evaluated in
  // this realm (a vm sandbox would root every part export in a foreign realm
  // and break structural comparisons); any pre-existing global is restored.
  // The factories only read the probe state when their installers run, which
  // tests never trigger.
  function loadBundleCreateRequire() {
    if (
      typeof globalThis.ZoidiumPluginApis !== "undefined" &&
      globalThis.ZoidiumPluginApis.modules &&
      typeof globalThis.ZoidiumPluginApis.modules.createRequire === "function"
    ) {
      return globalThis.ZoidiumPluginApis.modules.createRequire;
    }
    const fs = require("node:fs");
    const path = require("node:path");
    const vm = require("node:vm");
    const dir = typeof __dirname === "string" ? __dirname : process.cwd();
    const apiSource = fs.readFileSync(
      path.join(dir, "..", "..", "zoidium", "plugin-apis.js"),
      "utf8"
    );
    const previous = globalThis.ZoidiumPluginApis;
    try {
      vm.runInThisContext(apiSource, { filename: "zoidium/plugin-apis.js" });
      return globalThis.ZoidiumPluginApis.modules.createRequire;
    } finally {
      if (typeof previous === "undefined") delete globalThis.ZoidiumPluginApis;
      else globalThis.ZoidiumPluginApis = previous;
    }
  }

  function testSurface() {
    if (typeof require !== "function") return {};
    const fs = require("node:fs");
    const path = require("node:path");
    const dir = typeof __dirname === "string" ? __dirname : process.cwd();
    const createRequire = loadBundleCreateRequire();
    const getAsset = (kind, assetPath) => {
      if (kind !== "text") throw new Error("Easing+ test assets are text only: " + assetPath);
      const name = String(assetPath).split("?")[0].split("/").pop();
      return fs.readFileSync(path.join(dir, name), "utf8");
    };
    const bundleRequire = createRequire(getAsset, { root: PART_ROOT });
    const curves = bundleRequire(PART_FILES.curves);
    const clipboard = bundleRequire(PART_FILES.clipboard);
    const probe = {
      pendingDragShapes: new Map(),
    };
    const host = bundleRequire(PART_FILES.host)(probe, { curves });
    const dialog = bundleRequire(PART_FILES.dialog)(probe, {
      curves,
      clipboard,
      applyCurveToTarget: host.applyCurveToTarget,
    });
    return {
      ...curves,
      ...clipboard,
      pickTargetForSet: host.pickTargetForSet,
      keyframesAround: host.keyframesAround,
      resolveTweenWrites: host.resolveTweenWrites,
      executeTweenWrite: host.executeTweenWrite,
      resolveDisplayTweens: host.resolveDisplayTweens,
      isPropertyInterpolated: host.isPropertyInterpolated,
      applyIncomingDisplay: host.applyIncomingDisplay,
      graphBounds: dialog.graphBounds,
      miniGeometry: dialog.miniGeometry,
      overshootForPoints: dialog.overshootForPoints,
      pasteCurveText: dialog.pasteCurveText,
    };
  }

  return {
    activate,
    deactivate,
    __test: testSurface(),
  };
})();

module.exports = EasingPlus;
