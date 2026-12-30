(function (global) {
  "use strict";

  var defaults = {
    version: "1.0.0",
    // Single cache-busting counter for every first-party style and script
    // below. Bump this once when any of those files changes; the runtime
    // loader appends it automatically, so per-file ?v= queries are never
    // hand-edited here. Plugin asset URLs are versioned separately by
    // tools/build-plugin-bundles.js from each manifest's own version.
    assetVersion: 349,
    // Plugin registry consumed by plugins/plugin-manager.js. It is preloaded
    // below, so its URL lives here as the single source.
    registryUrl: "./plugins/registry.json?v=304",
    // Source Code Pro is imported through fonts.css as its own sheet (listed
    // before runtime-fonts.css) so the font files are not discovered only
    // after an @import chain has finished downloading.
    overlayStyles: [
      "./fonts/fonts.css?v=7",
      "./zoidium/ui-overrides.css",
      "./zoidium/ui-window.css",
      "./zoidium/ui-node-editor.css",
      "./zoidium/theme-editor.css",
      "./zoidium/gradient-editor.css",
      "./plugins/plugin-manager.css",
      "./zoidium-welcome-tour.css",
      "./zoidium/whats-new.css",
      "./zoidium/runtime-fonts.css"
    ],
    preInitScripts: [
      "./zoidium/debug-journal.js",
      "./zoidium/debug-crash-analysis.js",
      "./zoidium/debug-crash.js",
      "./zoidium/debug-log.js",
      "./plugins/core/timeline-keyframe-drag.js",
      "./plugins/core/timeline-time-input.js",
      "./plugins/core/timeline-ruler-drag.js",
      "./plugins/core/window-stylesheet-guard.js",
      "./plugins/core/project-media-fps.js",
      "./plugins/core/sequence-timing.js",
      "./plugins/core/audio-track-visibility.js",
      "./plugins/core/timeline-track-state.js",
      "./plugins/core/timeline-track-swipe.js",
      "./plugins/core/render-time-gpu.js",
      "./plugins/core/timeline-render-time.js",
      "./plugins/core/render-time-column.js",
      "./plugins/core/default-project-settings.js",
      "./plugins/core/preview-context-menu.js",
      "./plugins/core/particle-viewport.js",
      "./plugins/core/particle-defaults.js",
      "./plugins/core/viewport-shading.js",
      "./plugins/core/scene-backdrop.js",
      "./plugins/core/empty-keyframes.js",
      "./plugins/core/project-load-guard.js",
      "./plugins/core/property-history.js",
      "./plugins/core/property-control-fixes.js",
      "./plugins/core/graph-keyframe-paste.js",
      "./plugins/core/video-seek-policy.js",
      "./plugins/core/edit-signals.js",
      "./plugins/core/effect-bypass.js",
      "./plugins/core/effect-bypass-render.js",
      "./plugins/core/alpha-export-render.js",
      "./plugins/core/temporal-math.js",
      "./plugins/core/temporal-layers.js",
      "./plugins/core/temporal-capture.js",
      "./plugins/core/temporal-sampler.js",
      "./plugins/core/temporal-preview.js",
      "./plugins/core/temporal-feedback.js",
      "./plugins/core/temporal-export.js",
      "./plugins/core/temporal-render.js",
      "./plugins/core/video-frame-export.js",
      "./plugins/core/render-aspect-ratio.js",
      "./plugins/core/project-archive.js",
      "./plugins/core/export-bitrate.js",
      "./plugins/core/io-serialization.js",
      "./plugins/core/export-fps.js",
      "./plugins/core/image-export-options.js",
      "./plugins/core/alpha-export-options.js",
      "./plugins/core/precise-time-left.js",
      "./plugins/core/about-attribution.js",
      "./plugins/core/text-shape-winding.js",
      "./plugins/core/object3d-enabled.js",
      "./plugins/core/material-render-side.js",
      "./plugins/core/object3d-registry.js",
      "./plugins/core/shadow-quality.js",
      "./plugins/core/named-property-lists.js",
      "./plugins/core/shader-pipeline.js",
      "./plugins/core/disable-recovery.js",
      "./plugins/core/remove-ad-panel.js",
      "./plugins/core/centered-layout.js",
      "./plugins/core/layer-unload-dispose.js",
      "./plugins/core/display-labels.js",
      "./plugins/core/remove-videoeditor-legacy-message.js",
      "./plugins/core/restore-videoeditor-controls.js",
      "./plugins/core/videoeditor-timeline-defaults.js",
      "./plugins/core/remove-community-media.js",
      "./plugins/core/composite-video-materials.js",
      "./plugins/core/playback-seek-sync.js",
      "./plugins/core/playback-media-clock.js",
      "./plugins/core/export-audio-trace.js",
      "./zoidium/direct-download.js",
      "./plugins/core/project-unreadable-assets.js",
      "./plugins/core/project-files-shared.js",
      "./plugins/core/project-replace-backup.js",
      "./plugins/core/project-repair.js",
      "./plugins/core/project-files.js",
      "./plugins/core/panel-fullscreen-shortcut.js",
      "./plugins/core/output-frame-approvals.js",
      "./plugins/core/output-frame-store.js",
      "./plugins/core/output-frame-video.js",
      "./plugins/core/output-frame-capture.js",
      "./plugins/core/output-frame-validation.js",
      "./plugins/core/output-frame-cache.js",
      "./plugins/core/timeline-repaint.js",
      "./plugins/core/timeline-cache-bar.js",
      "./plugins/core/paused-video-seek.js",
      "./plugins/core/project-resources.js",
      "./plugins/core/shadow-sampler-fallback.js",
      "./plugins/core/shader-program-cache.js",
      "./plugins/core/timeline-clip-move.js",
      "./plugins/core/timeline-track-lock.js",
      "./plugins/core/editor-add-picker.js",
      "./plugins/core/timeline-track-insert.js",
      // Keeps the editor's main preview reachable as editor.mainViewport. It
      // must be installed before initTool() builds the viewport.
      "./plugins/core/main-viewport.js",
      "./plugins/core/viewport-frame-pacing.js",
      "./plugins/core/asset-registry-walk.js",
      "./plugins/core/asset-registry-status.js",
      "./plugins/core/asset-registry-reveal.js",
      "./plugins/core/asset-registry-fetch.js",
      "./plugins/core/asset-registry-decode.js",
      "./plugins/core/texture-resample.js",
      "./plugins/core/asset-registry-consumers.js",
      "./plugins/core/asset-registry-actions.js",
      "./plugins/core/asset-retention.js",
      "./plugins/core/asset-registry-edits.js",
      "./plugins/core/asset-replacement-consumers.js",
      "./plugins/core/asset-registry-replace.js",
      "./plugins/core/asset-registry-organize.js",
      "./plugins/core/asset-registry-zip.js",
      "./plugins/core/asset-registry-collect.js",
      "./plugins/core/asset-registry.js",
      "./plugins/core/font-presets.js",
      "./plugins/core/font-empty-state.js",
      "./plugins/core/font-picker-list.js",
      "./plugins/core/font-picker.js",
      "./plugins/core/tree-drop-target.js",
      "./plugins/core/clip-keyframe-shift.js",
      "./plugins/core/object-history.js",
      "./plugins/core/camera-resources.js",
      "./plugins/core/light-resources.js",
      "./plugins/core/media-lifecycle.js",
      "./plugins/core/media-panel-fixes.js",
      "./plugins/core/waveform-samples.js",
      "./plugins/core/property-groups.js",
      "./plugins/core/property-groups-ui.js",
      "./plugins/core/property-groups-drag.js",
      "./plugins/core/marker-groups.js",
      "./plugins/core/marker-groups-ui.js",
      "./plugins/core/timeline-keyframe-rows.js",
      "./plugins/core/timeline-editing-fixes.js",
      "./plugins/core/clipboard-assets.js"
    ],
    postInitScripts: [
      // ui-panels.js queues its installer for ui-kit.js, so it loads first.
      // The node editor and the UI kit are split along their seams; the
      // assemblers (ui-node-editor.js, ui-kit.js) load last.
      "./zoidium/ui-panels.js",
      "./zoidium/ui-node-editor-graph.js",
      "./zoidium/ui-node-editor-view.js",
      "./zoidium/ui-node-editor-fields.js",
      "./zoidium/ui-node-editor-menu.js",
      "./zoidium/ui-node-editor.js",
      "./zoidium/ui-kit-panels.js",
      "./zoidium/ui-kit-skins.js",
      "./zoidium/ui-kit-popouts.js",
      "./zoidium/ui-kit-popup-controls.js",
      "./zoidium/ui-kit-windows.js",
      "./zoidium/ui-kit-controls.js",
      "./zoidium/ui-kit-menus.js",
      "./zoidium/ui-kit.js",
      "./zoidium/project-restore-store.js",
      "./zoidium/project-restore-snapshots.js",
      "./zoidium/project-restore-toasts.js",
      "./zoidium/project-restore-actions.js",
      "./zoidium/project-restore.js",
      "./zoidium/project-save-reminder.js",
      "./zoidium/shared/random.js",
      "./zoidium/shared/props.js",
      "./zoidium/shared/color.js",
      "./zoidium/shared/gl.js",
      "./zoidium/shared/json.js",
      "./zoidium/shared/windows.js",
      "./zoidium/shared/fields.js",
      "./zoidium/shared/field-viewport.js",
      "./zoidium/theme-model.js",
      "./zoidium/theme-state.js",
      "./zoidium/theme-clips.js",
      "./zoidium/theme-editor.js",
      "./zoidium/gradient-model.js",
      "./zoidium/gradient-color-panel.js",
      "./zoidium/gradient-editor.js",
      "./zoidium/gradient-native.js",
      "./zoidium/settings.js",
      "./zoidium/plugin-apis-picker.js",
      "./zoidium/plugin-apis.js",
      "./zoidium/project-compatibility.js",
      "./zoidium/plugin-manager-state.js",
      "./zoidium/plugin-manager-persistence.js",
      "./zoidium/plugin-manager-assets.js",
      "./zoidium/plugin-manager-picker.js",
      "./zoidium/plugin-manager-factories.js",
      "./zoidium/plugin-manager-lifecycle.js",
      "./zoidium/plugin-manager-scanners.js",
      "./zoidium/plugin-manager-fallbacks.js",
      "./zoidium/plugin-manager-projects.js",
      "./zoidium/plugin-manager-panel.js",
      "./zoidium/local-plugin-package.js",
      "./zoidium/local-plugin-store.js",
      "./zoidium/local-plugins.js",
      "./zoidium/local-plugin-panel.js",
      "./zoidium/community-safe-json.js",
      "./zoidium/community-package.js",
      "./zoidium/community-protocol.js",
      "./zoidium/community-bootstrap.js",
      "./zoidium/community-ui.js",
      "./zoidium/community-projects.js",
      "./zoidium/community-temporal-pass.js",
      "./zoidium/community-effect-host.js",
      "./zoidium/community-export.js",
      "./zoidium/community-resource-policy.js",
      "./zoidium/community-temporal.js",
      "./zoidium/community-preview.js",
      "./zoidium/community-effects.js",
      "./zoidium/community-store-indexeddb.js",
      "./zoidium/community-plugin-store.js",
      "./zoidium/community-plugin-panel.js",
      "./plugins/plugin-manager.js",
      "./zoidium-welcome-tour.js",
      "./zoidium/release-notes.js",
      "./zoidium/whats-new.js"
    ],
    policy: {
      ads: "block",
      account: "offline",
      community: "offline"
    }
  };

  // Load the staged trusted Worker data before any package can be selected.
  // No community package controls this URL or initiates this script load.
  try {
    if (global.localStorage?.getItem("zoidium.community-preview") === "1") {
      defaults.postInitScripts.splice(defaults.postInitScripts.indexOf("./zoidium/community-effects.js"), 0,
        "./zoidium/community-runtime-source.js");
    }
  } catch (_error) { /* Preview stays unavailable when storage is blocked. */ }

  var overrides = global.ZOIDIUM_RUNTIME_OVERRIDES || {};
  var config = Object.assign({}, defaults, overrides, {
    policy: Object.assign({}, defaults.policy, overrides.policy || {}),
    overlayStyles: Array.isArray(overrides.overlayStyles)
      ? overrides.overlayStyles.slice()
      : defaults.overlayStyles.slice(),
    preInitScripts: Array.isArray(overrides.preInitScripts)
      ? overrides.preInitScripts.slice()
      : defaults.preInitScripts.slice(),
    postInitScripts: Array.isArray(overrides.postInitScripts)
      ? overrides.postInitScripts.slice()
      : defaults.postInitScripts.slice()
  });

  global.ZOIDIUM_RUNTIME = Object.freeze(config);

  // This file runs before the CM3 core and UI bundles, so these hints start
  // the extension downloads while those large files are still arriving. The
  // runtime loader later inserts the same URLs (identical ?v= query, same
  // CORS mode) and they resolve from the preload cache. Hints never execute
  // anything, so the CM3 script order is unchanged.
  function preloadRuntimeAssets(runtime) {
    var doc = global.document;
    if (!doc || !doc.head || typeof doc.createElement !== "function") return;

    function versioned(value) {
      var href = new URL(value, doc.baseURI).href;
      if (runtime.assetVersion == null || /[?#]/.test(value)) return href;
      return href + "?v=" + encodeURIComponent(String(runtime.assetVersion));
    }

    function hint(href, as, crossOrigin, priority) {
      var link = doc.createElement("link");
      if (priority) link.fetchPriority = priority;
      link.rel = "preload";
      link.as = as;
      if (crossOrigin) link.crossOrigin = crossOrigin;
      link.href = href;
      doc.head.appendChild(link);
    }

    // Hint only the editor entry the loader will select (same rule as
    // runtime-loader.js: the stored layout when valid, a "-centered" variant's
    // base editor, else the default).
    var profiles = global.ZOIDIUM_RUNTIME_PROFILES || {};
    var layouts = profiles.layouts || {};
    var stored = null;
    try {
      var settings = JSON.parse(global.localStorage.getItem("zoidium.editor-settings") || "null");
      stored = settings && typeof settings.layout === "string" ? settings.layout : null;
    } catch (_error) {
      // Storage may be blocked; the default layout is still hinted.
      stored = null;
    }
    var base = typeof stored === "string" ? stored.replace(/-centered\d*$/, "") : stored;
    var selected = layouts[stored] ? stored : layouts[base] ? base : profiles.defaultLayout || "clipmaker";
    if (layouts[selected] && typeof layouts[selected].entryScript === "string") {
      hint(versioned(layouts[selected].entryScript), "script");
    }
    runtime.overlayStyles.forEach(function (url) { hint(versioned(url), "style"); });
    runtime.preInitScripts.concat(runtime.postInitScripts).forEach(function (url) {
      hint(versioned(url), "script");
    });
    // fonts.css references the WOFF2 without a query, so the hint must not add one.
    hint(new URL("./fonts/source-code-pro-regular.woff2", doc.baseURI).href, "font", "anonymous");
    hint(versioned(runtime.registryUrl), "fetch", "anonymous");
    // A build lists the plugin bundles (tools/bundle-startup.js). The loader
    // calls this after initTool(), so the large JSON downloads do not compete
    // with the files that the first editor frame needs. Same enable rule as
    // shouldStartEnabled() in plugin-manager-persistence.js.
    var pluginBundleHintsDone = false;
    global.ZOIDIUM_PRELOAD_PLUGIN_BUNDLES = function () {
      if (pluginBundleHintsDone) return;
      pluginBundleHintsDone = true;
      (runtime.pluginBundles || []).forEach(function (plugin) {
        var choice = null;
        try {
          choice = global.localStorage.getItem("zoidium.plugin.enabled." + plugin.id);
        } catch (_error) {
          choice = null;
        }
        if (choice === "true" || (plugin.enabled && choice !== "false")) {
          hint(new URL(plugin.bundle, doc.baseURI).href, "fetch", "anonymous", "low");
        }
      });
    };
  }

  try {
    preloadRuntimeAssets(config);
  } catch (_error) {
    // Hints are an optimization; the loader still starts every file on demand.
  }
})(window);
