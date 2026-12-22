(function (global) {
  "use strict";

  var SETTINGS_STORAGE_KEY = "zoidium.editor-settings";
  var started = false;
  var config = global.ZOIDIUM_RUNTIME || {};

  // Every first-party URL shares one cache-busting counter from
  // ZOIDIUM_RUNTIME.assetVersion (see zoidium/runtime-config.js). Authors
  // never hand-edit per-file ?v= queries: the loader appends the version,
  // and a URL that already carries a query is left untouched.
  function resolveAsset(value) {
    var href = new URL(value, document.baseURI).href;
    var version = config.assetVersion;
    if (version === undefined || version === null || /[?#]/.test(value)) return href;
    return href + "?v=" + encodeURIComponent(String(version));
  }

  function setDebugPhase(value) {
    try {
      var debugLog = global.ZOIDIUM_DEBUG_LOG;
      if (debugLog && typeof debugLog.setPhase === "function") debugLog.setPhase(value);
    } catch (_error) {
      // Diagnostics must never prevent the extension layer from starting.
    }
  }

  function loadStylesheet(url) {
    return new Promise(function (resolve, reject) {
      var link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = url;
      link.onload = resolve;
      link.onerror = function () {
        reject(new Error("Could not load Zoidium stylesheet: " + url));
      };
      document.head.appendChild(link);
    });
  }

  function loadScript(url, label) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = url;
      script.async = false;
      script.onload = resolve;
      script.onerror = function () {
        reject(new Error("Could not load " + (label || "Zoidium extension") + ": " + url));
      };
      document.head.appendChild(script);
    });
  }

  function readStoredLayout() {
    try {
      var raw = global.localStorage.getItem(SETTINGS_STORAGE_KEY);
      var settings = raw ? JSON.parse(raw) : null;
      return settings && typeof settings.layout === "string" ? settings.layout : null;
    } catch (_error) {
      // Storage may be blocked; the loader still falls back to the default entry.
      return null;
    }
  }

  // Only the manifest's own entries count. A stored name such as
  // "constructor" or "__proto__" would otherwise reach Object.prototype and
  // stop startup instead of falling back to the default layout.
  function usableLayout(layouts, name) {
    if (typeof name !== "string" || !Object.prototype.hasOwnProperty.call(layouts, name)) return false;
    var profile = layouts[name];
    return Boolean(profile && typeof profile.entryScript === "string");
  }

  function selectRuntimeProfile() {
    var manifest = global.ZOIDIUM_RUNTIME_PROFILES || {};
    var layouts = manifest.layouts || {};
    var fallback = manifest.defaultLayout || "clipmaker";
    var requested = readStoredLayout() || fallback;
    // "<layout>-centered" (and "-centered2") runs the same editor; plugins/core/centered-layout.js
    // then adds the right-hand sidebar.
    var base = typeof requested === "string" ? requested.replace(/-centered\d*$/, "") : requested;
    var layout = usableLayout(layouts, requested) ? requested : usableLayout(layouts, base) ? base : fallback;
    var profile = layouts[layout];
    if (!profile || typeof profile.entryScript !== "string") {
      throw new Error("The selected editor layout is missing from the runtime stage");
    }
    return { layout: layout, profile: profile };
  }

  function exposeActiveEditor(layout, profile) {
    var editor = global[profile.editorGlobal];
    if (!editor || typeof editor !== "object") {
      throw new Error("The selected editor layout did not expose its editor instance");
    }

    // Video Editor uses VE while Zoidium and the shared CM3 extensions use CM.
    // Both are PZ.ui.editor instances, so expose the active instance through
    // the established CM name before any extension patch runs.
    global.CM = editor;
    global.ZOIDIUM_EDITOR = editor;
    global.ZOIDIUM_LAYOUT = layout;
    if (global.PZ) {
      var namespace = global.PZ.zoidium;
      if (!namespace || typeof namespace.define !== "function") {
        throw new Error("The Zoidium policy layer is missing: PZ.zoidium.define() is unavailable");
      }
      namespace.define("runtime", {
        editor: editor,
        layout: layout,
      }, "zoidium/runtime-loader");
    }
  }

  // The full debug journal may not have loaded when startup fails, so the
  // bootstrap log applies the same redactions itself: secrets in URL query or
  // fragment parameters, bearer tokens, and local user folder names.
  var SECRET_PARAMETER = /([?&#](?:token|csrf|password|secret|api[_-]?key|access[_-]?token|refresh[_-]?token)=)[^&#\s]*/gi;
  var SECRET_FIELD = /((?:token|csrf|password|secret|api[_-]?key|access[_-]?token|refresh[_-]?token)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&#]+)/gi;
  function redactText(value) {
    return String(value)
      .replace(SECRET_PARAMETER, "$1[redacted]")
      .replace(/(authorization\s*[:=]\s*bearer\s+)\S+/gi, "$1[redacted]")
      .replace(SECRET_FIELD, "$1[redacted]")
      .replace(/(file:\/\/\/Users\/)[^/\r\n"']+/gi, "$1[redacted]")
      .replace(/(\/Users\/)[^/\r\n"']+/g, "$1[redacted]")
      .replace(/(file:\/\/\/[A-Za-z]:\/Users\/)[^/\r\n"']+/gi, "$1[redacted]")
      .replace(/(\\\\Users\\\\)[^\\\r\n"']+/gi, "$1[redacted]")
      .replace(/(\\Users\\)[^\\\r\n"']+/gi, "$1[redacted]")
      .replace(/(\/home\/)[^/\r\n"']+/g, "$1[redacted]");
  }

  function errorDetails(error) {
    var details = {
      name: error && error.name ? String(error.name) : "Error",
      message: redactText(error && error.message ? String(error.message) : String(error)),
    };
    if (error && error.stack) details.stack = redactText(error.stack);
    if (error && error.code != null) details.code = String(error.code);
    return details;
  }

  function fallbackDebugDownload(error) {
    var debugLog = global.ZOIDIUM_DEBUG_LOG;
    if (debugLog && typeof debugLog.download === "function") {
      return debugLog.download();
    }

    var payload = {
      schemaVersion: 1,
      product: "Zoidium bootstrap debug log",
      generatedAt: new Date().toISOString(),
      phase: "bootstrap-error",
      error: errorDetails(error),
      runtime: {
        userAgent: global.navigator && global.navigator.userAgent
          ? String(global.navigator.userAgent)
          : "unknown",
        platform: global.navigator && global.navigator.platform
          ? String(global.navigator.platform)
          : "unknown",
        location: global.location && global.location.href
          ? redactText(global.location.href)
          : "unknown",
      },
    };
    var contents = JSON.stringify(payload, null, 2) + "\n";
    var blob = new Blob([contents], { type: "application/json;charset=utf-8" });
    var url = global.URL.createObjectURL(blob);
    var link = global.document.createElement("a");
    var stamp = new Date().toISOString().replace(/[:.]/g, "-");
    link.href = url;
    link.download = "zoidium-bootstrap-debug-" + stamp + ".json";
    link.rel = "noopener";
    link.style.display = "none";
    global.document.body.appendChild(link);
    link.click();
    link.remove();
    global.setTimeout(function () {
      global.URL.revokeObjectURL(url);
    }, 1000);
    return Promise.resolve({ filename: link.download, bytes: contents.length });
  }

  function addFailureActions(box, error) {
    if (!global.document || !box || typeof box.appendChild !== "function" || !global.document.createElement) return;
    var actions = global.document.createElement("div");
    if (!actions || typeof actions.appendChild !== "function") return;
    actions.style.cssText = "display:flex;gap:8px;align-items:center;margin-top:12px";
    var button = global.document.createElement("button");
    if (!button) return;
    button.type = "button";
    button.textContent = "Download debug log";
    button.style.cssText = "padding:7px 10px;border:1px solid var(--zui-danger, #dca8a8);border-radius:3px;" +
      "background:var(--zui-bg-title, #3a2020);color:var(--zui-text, #ffd6d6);font:inherit;cursor:pointer";
    button.onclick = function () {
      button.disabled = true;
      button.textContent = "Preparing debug log...";
      Promise.resolve()
        .then(function () { return fallbackDebugDownload(error); })
        .then(function () {
          button.textContent = "Debug log downloaded";
        })
        .catch(function (downloadError) {
          console.error("[Zoidium] bootstrap debug log download failed:", downloadError);
          button.disabled = false;
          button.textContent = "Download debug log";
        });
    };
    actions.appendChild(button);
    box.appendChild(actions);
  }

  function showFailure(error) {
    var message = error && error.message ? error.message : String(error);
    setDebugPhase("bootstrap-error");
    console.error("[Zoidium] extension bootstrap failed:", error);
    var box = document.createElement("pre");
    if (box.dataset) box.dataset.zoidiumBootstrapError = "true";
    box.textContent = "Zoidium could not start its CM3 extension layer.\n\n" + message;
    box.style.cssText =
      "position:fixed;z-index:2147483647;inset:16px;padding:16px;overflow:auto;" +
      "background:var(--zui-bg, #221b1b);color:var(--zui-text, #ffd6d6);font:13px/1.5 monospace;white-space:pre-wrap";
    addFailureActions(box, error);
    if (document.body) document.body.appendChild(box);
    global.dispatchEvent(new CustomEvent("zoidium:extension-load-error", { detail: error }));
  }

  // Startup policy: the entry script, the editor exposure, initTool(), and
  // the shared UI kit are fatal — nothing works without them. Overlay
  // stylesheets and every other pre/post-init script are isolated: a failure
  // is recorded, reported through zoidium:extension-script-error, and the
  // remaining scripts still load. zoidium:ready always carries the failure
  // list so the debug log (and agents) can tell a clean boot from a
  // degraded one.
  function isUiKitScript(url) {
    // ui-kit.js and its part files (ui-kit-windows.js, ui-kit-controls.js, ...).
    return /(^|\/)ui-kit(-[a-z]+)?\.js$/.test(String(url).split(/[?#]/, 1)[0]);
  }

  function reportScriptError(failures, script, phase, error) {
    var message = error && error.message ? error.message : String(error);
    console.error("[Zoidium] failed to load " + phase + " file: " + script, error);
    failures.push({ script: script, phase: phase, message: message });
    try {
      global.dispatchEvent(new CustomEvent("zoidium:extension-script-error", {
        detail: { script: script, phase: phase, message: message },
      }));
    } catch (_dispatchError) {
      // Diagnostics must never prevent the extension layer from starting.
    }
  }

  async function loadOrdered(failures, urls, phase) {
    // Append in declaration order. async=false preserves classic-script
    // execution order while the browser fetches the scripts concurrently.
    // Convert failures immediately so a later fast failure cannot reject
    // unhandled while an earlier request is still pending.
    var pending = urls.map(function (url) {
      setDebugPhase("loading " + phase + " file: " + url);
      return Promise.resolve().then(function () {
        return phase === "stylesheet" ? loadStylesheet(resolveAsset(url)) :
          loadScript(resolveAsset(url), url);
      }).then(function () { return { ok: true }; },
        function (error) { return { ok: false, error: error }; });
    });
    for (var i = 0; i < pending.length; i += 1) {
      var result = await pending[i];
      if (result.ok) continue;
      // A build joins the scripts of a phase: without them nothing works.
      if (/\/startup-(pre|post)\./.test(urls[i])) throw result.error;
      reportScriptError(failures, urls[i], phase, result.error);
    }
  }

  function dispatchReady(failures) {
    var failedScripts = failures.map(function (failure) {
      return { script: failure.script, phase: failure.phase, message: failure.message };
    });
    setDebugPhase(failedScripts.length === 0 ? "ready" : "ready (degraded)");
    global.dispatchEvent(new CustomEvent("zoidium:ready", {
      detail: { degraded: failedScripts.length > 0, failedScripts: failedScripts },
    }));
  }

  async function bootstrap() {
    if (started) return;
    started = true;
    var failures = [];

    try {
      var selected = selectRuntimeProfile();
      global.ZOIDIUM_LAYOUT = selected.layout;
      if (document.documentElement) {
        document.documentElement.dataset.zoidiumLayout = selected.layout;
      }
      await loadScript(
        resolveAsset(selected.profile.entryScript),
        selected.profile.label || "editor layout"
      );
      exposeActiveEditor(selected.layout, selected.profile);

      await loadOrdered(failures, config.overlayStyles || [], "stylesheet");
      await loadOrdered(failures, config.preInitScripts || [], "pre-init");

      setDebugPhase("initializing " + (selected.profile.label || "editor"));
      if (typeof global.initTool !== "function") {
        throw new Error("The selected editor runtime did not expose initTool()");
      }
      await global.initTool();

      // Let the first frame win every start-up file, then warm the enabled
      // plugin bundles while the post-init scripts load and initialize.
      if (typeof global.ZOIDIUM_PRELOAD_PLUGIN_BUNDLES === "function") {
        var schedulePreload = global.requestAnimationFrame || global.setTimeout;
        schedulePreload.call(global, global.ZOIDIUM_PRELOAD_PLUGIN_BUNDLES);
      }

      var postInitScripts = config.postInitScripts || [];
      var isolated = [];
      for (var k = 0; k < postInitScripts.length; k += 1) {
        // The UI kit is required by every later panel: a missing kit would
        // only cascade into follow-up failures, so it stays fatal here.
        if (isUiKitScript(postInitScripts[k])) {
          await loadOrdered(failures, isolated, "post-init");
          isolated = [];
          setDebugPhase("loading post-init script: " + postInitScripts[k]);
          try {
            await loadScript(resolveAsset(postInitScripts[k]), postInitScripts[k]);
          } catch (error) {
            throw new Error("The shared UI kit failed to load; Settings, Restore, and Plugins depend on it: " +
              (error && error.message ? error.message : String(error)));
          }
          continue;
        }
        isolated.push(postInitScripts[k]);
      }

      await loadOrdered(failures, isolated, "post-init");
      dispatchReady(failures);
    } catch (error) {
      showFailure(error);
    }
  }

  global.ZOIDIUM_BOOTSTRAP = bootstrap;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
  } else {
    bootstrap();
  }
})(window);
