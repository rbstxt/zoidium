"use strict";

// Bundled Mediabunny module path, and the shared page slot that every loader
// checks before it evaluates the source.
const VENDOR_SOURCE = "./vendor/mediabunny-1.62.0.cjs";
const MEDIABUNNY_CACHE_KEY = Symbol.for("zoidium.mediabunny.v1.62.0");

function sharedMediabunny() {
  const module = globalThis[MEDIABUNNY_CACHE_KEY];
  return module && (typeof module === "object" || typeof module === "function") ? module : null;
}

function rememberMediabunny(exports) {
  if (!exports || (typeof exports !== "object" && typeof exports !== "function")) {
    throw new Error("The bundled Mediabunny module is unavailable.");
  }
  try {
    Object.defineProperty(globalThis, MEDIABUNNY_CACHE_KEY, {
      value: exports, configurable: true, enumerable: false, writable: false,
    });
  } catch (_error) {
    // A frozen global keeps this caller's own instance.
  }
  return exports;
}

// One synchronous loader for this plugin. `load` reads and evaluates the
// bundle module through the plugin asset resolver, and runs only when neither
// playback nor the motion blur preview has evaluated Mediabunny yet.
function createMediabunnyLoader(load) {
  let module = null;
  return function loadBunny() {
    if (module) return module;
    const shared = sharedMediabunny();
    if (shared) { module = shared; return module; }
    module = rememberMediabunny(load(VENDOR_SOURCE));
    return module;
  };
}

module.exports = {
  VENDOR_SOURCE, MEDIABUNNY_CACHE_KEY, sharedMediabunny,
  rememberMediabunny, createMediabunnyLoader,
};
