// Zoidium Core — edit signals.
// Keep the activity epoch for pacing and for consumers that cancel asynchronous
// work on any input. The output cache also tracks render-affecting signals.
(function installEditSignals(global) {
  "use strict";

  if (global.ZoidiumEditSignals) {
    if (typeof module === "object" && module.exports) module.exports = global.ZoidiumEditSignals;
    return;
  }

  // Edits arrive through input events and native history operations. Their
  // asynchronous follow-up work (file reads, imports) can land a little later,
  // so consumers revalidate for this long after the last signal.
  const HOT_MS = 1500;
  // Boundary reasons that mean the project graph itself changed. Consumers
  // that hold private project copies drop them for these.
  const graphReasons = new Set(["plugin-state-change", "project-load-start", "asset-reloaded"]);

  let epoch = 0;
  let mutationEpoch = 0;
  let lastSignalAt = -Infinity;
  let lastUncertainInputAt = -Infinity;
  let pluginEpoch = 0;
  let fontEpoch = 0;
  let gesture = null;
  let uncertainGesture = false;
  let disposed = false;
  const listeners = new Set();
  const playbackControls = new WeakSet();

  function clock() {
    return typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now() : Date.now();
  }

  function reasonOf(source) {
    if (typeof source === "string") return source;
    return source?.type || "observable";
  }

  // Notifies every consumer. A failing listener must not stop the others.
  function signal(source, activityOnly = false) {
    const reason = reasonOf(source);
    epoch += 1;
    lastSignalAt = clock();
    if (!activityOnly) mutationEpoch += 1;
    for (const listener of Array.from(listeners)) {
      try { listener(reason, epoch); }
      catch (error) { console.error("[Zoidium] edit signal listener failed:", error); }
    }
  }

  // For project writes that happen outside an input event or history
  // operation. Keeping the reason in the signal name makes it visible in the
  // preview cache's debug counters.
  function touch(reason) {
    signal(reason ? "api." + reason : "api");
  }

  function subscribe(listener) {
    ensureHistoryHooks();
    listeners.add(listener);
    return { unwatch() { listeners.delete(listener); } };
  }

  function isHot() {
    return clock() - lastSignalAt < HOT_MS;
  }

  const inputEvents = ["pointerdown", "pointermove", "pointerup", "keydown", "keyup", "click",
    "dblclick", "contextmenu", "wheel", "input", "change", "drop", "paste", "touchstart", "touchmove", "touchend",
    "pointercancel", "lostpointercapture", "touchcancel", "blur"];
  const playbackPointerEvents = new Set(["pointerdown", "pointermove", "pointerup", "pointercancel",
    "touchstart", "touchmove", "touchend", "touchcancel", "click", "dblclick"]);

  function isPlayButton(target) {
    const playback = (global.CM || global.VE)?.playback;
    const button = target?.closest?.("button") || target;
    return playback?.onSpeedChanged && button?.cmd?.observable === playback.onSpeedChanged &&
      button.cmd.key === " ";
  }
  function isPlaybackPanel(target) {
    const { timeline, viewport } = global.PZ?.ui || {};
    const panel = target?.pz_panel;
    return (timeline && panel instanceof timeline) || (viewport && panel instanceof viewport);
  }
  function isPlaybackControl(target) {
    for (let node = target; node; node = node.parentElement) {
      if (playbackControls.has(node)) return true;
    }
    return isPlayButton(target);
  }
  function playbackInput(event) {
    const target = event.target;
    if (!target || target.isContentEditable || target.matches?.("input, textarea, select")) return false;
    if (event.type === "keydown" || event.type === "keyup") {
      if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;
      if (event.key === "Enter") return target.tagName === "BUTTON" && isPlayButton(target);
      return event.key === " " && (target === document?.body || isPlaybackPanel(target) || isPlayButton(target));
    }
    if (event.type === "blur") {
      if (target === document?.body) return true;
      return (isPlaybackPanel(target) || isPlaybackControl(target)) &&
        ((gesture && !uncertainGesture) || isPlaybackPanel(event.relatedTarget) || isPlaybackControl(event.relatedTarget));
    }
    return playbackPointerEvents.has(event.type) && (target === document?.body || isPlaybackControl(target));
  }

  function input(event) {
    const samePointer = gesture?.type === "pointerdown" && gesture.pointerId === event.pointerId;
    const interrupted = event.type === "lostpointercapture" || (event.type === "pointermove" && !event.buttons);
    if (interrupted) {
      if (!samePointer) return;
      gesture = null;
      if (uncertainGesture) lastUncertainInputAt = clock();
      uncertainGesture = false;
      // Wake work that yielded to the gesture, without treating hover as an edit.
      signal(event, true);
      return;
    }
    // Keep unknown controls conservative. Their handlers can assign fields
    // directly or finish an edit later, without a native history operation.
    const activityOnly = !uncertainGesture && playbackInput(event);
    if (event.type === "pointerdown" || (event.type === "touchstart" && gesture?.type !== "pointerdown")) {
      gesture = { type: event.type, pointerId: event.pointerId };
      uncertainGesture = !activityOnly;
    }
    if ((samePointer && (event.type === "pointerup" || event.type === "pointercancel")) ||
        (gesture?.type === "touchstart" && (event.type === "touchend" || event.type === "touchcancel")) ||
        (event.type === "blur" && event.target === global)) {
      gesture = null;
      uncertainGesture = false;
    }
    if (!activityOnly) lastUncertainInputAt = clock();
    signal(event, activityOnly);
  }
  if (typeof global.addEventListener === "function") {
    for (const event of inputEvents) global.addEventListener(event, input, true);
  }

  function pluginsChanged() {
    pluginEpoch += 1;
    signal("plugin-state-change");
  }
  function projectLoaded() { signal("project-load-start"); }
  function assetReloaded() { signal("asset-reloaded"); }
  function assetStatus() { signal("asset-status"); }
  function fontsChanged(event) {
    fontEpoch += 1;
    signal(event?.type ? "fonts." + event.type : "fonts");
  }
  const document = global.document;
  document?.addEventListener?.("zoidium:plugin-state-change", pluginsChanged);
  document?.addEventListener?.("zoidium:project-load-start", projectLoaded);
  document?.addEventListener?.("zoidium:asset-reloaded", assetReloaded);
  global.addEventListener?.("zoidium:asset-status", assetStatus);
  document?.fonts?.addEventListener?.("loadingdone", fontsChanged);
  document?.fonts?.addEventListener?.("loadingerror", fontsChanged);

  // Every native edit, undo and redo passes through the history object, also
  // from pop-out editor windows whose input events this document never sees.
  // Hooks install on the first subscribe (and here): the history prototype can
  // appear after this module if the load order changes, and the subscription
  // is the point where a consumer starts depending on the epoch.
  const historyMethods = ["startOperation", "pushCommand", "finishOperation", "discardOperation", "undo", "redo"];
  const originalHistory = new Map();
  let historyPrototype = null;
  function ensureHistoryHooks() {
    const prototype = global.PZ?.ui?.history?.prototype;
    if (!prototype || prototype === historyPrototype) return;
    historyPrototype = prototype;
    for (const name of historyMethods) {
      const original = prototype[name];
      if (typeof original !== "function") continue;
      originalHistory.set(name, original);
      prototype[name] = function signalHistory() {
        signal("history." + name);
        try { return original.apply(this, arguments); }
        finally { signal("history." + name); }
      };
    }
  }
  ensureHistoryHooks();

  function dispose() {
    if (disposed) return;
    disposed = true;
    listeners.clear();
    if (typeof global.removeEventListener === "function") {
      for (const event of inputEvents) global.removeEventListener(event, input, true);
    }
    document?.removeEventListener?.("zoidium:plugin-state-change", pluginsChanged);
    document?.removeEventListener?.("zoidium:project-load-start", projectLoaded);
    document?.removeEventListener?.("zoidium:asset-reloaded", assetReloaded);
    global.removeEventListener?.("zoidium:asset-status", assetStatus);
    document?.fonts?.removeEventListener?.("loadingdone", fontsChanged);
    document?.fonts?.removeEventListener?.("loadingerror", fontsChanged);
    if (historyPrototype) {
      for (const [name, original] of originalHistory) historyPrototype[name] = original;
      originalHistory.clear();
      historyPrototype = null;
    }
  }

  const api = {
    get epoch() { return epoch; },
    get mutationEpoch() { return mutationEpoch; },
    get lastSignalAt() { return lastSignalAt; },
    get pluginEpoch() { return pluginEpoch; },
    get fontEpoch() { return fontEpoch; },
    get hotWindowMs() { return HOT_MS; },
    graphReason(reason) { return graphReasons.has(reason); },
    markPlaybackControl(element) { playbackControls.add(element); },
    uncertainInputHot() { return uncertainGesture || clock() - lastUncertainInputAt < HOT_MS; },
    isHot, touch, signal, subscribe, dispose,
    gestureActive() { return gesture !== null; },
    quietMs() { return clock() - lastSignalAt; },
  };
  global.ZoidiumEditSignals = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
