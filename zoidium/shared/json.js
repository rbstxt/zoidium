// Zoidium shared safe-JSON helpers.
//
// Prototype-pollution-safe parsing and assignment for settings, presets, and
// project fragments: "__proto__", "constructor", and "prototype" keys are
// dropped instead of being assigned. Load order: before
// zoidium/plugin-apis.js (see postInitScripts in zoidium/runtime-config.js).
// plugin-apis.js exposes this table as ZoidiumPluginApis.json.
(function initializeJson(global) {
  "use strict";

  var UNSAFE_KEYS = ["__proto__", "constructor", "prototype"];

  function isSafeKey(key) {
    return UNSAFE_KEYS.indexOf(key) === -1;
  }

  // Parses JSON text without throwing. Returns the fallback (null by default)
  // for empty input, syntax errors, or non-string input.
  function parseJsonSafe(text, fallback) {
    var bottom = arguments.length > 1 ? fallback : null;
    if (typeof text !== "string" || !text) return bottom;
    try {
      return JSON.parse(text);
    } catch (_error) {
      return bottom;
    }
  }

  // Removes dangerous keys from a plain parsed object, in place, and returns
  // it. Nested objects are cleaned at every depth; arrays are walked; other
  // values pass through. The walk uses its own stack, so deeply nested JSON
  // that JSON.parse accepts cannot overflow the call stack here.
  function cleanParsed(value) {
    var pending = [value];
    while (pending.length) {
      var current = pending.pop();
      if (!current || typeof current !== "object") continue;
      if (Array.isArray(current)) {
        for (var index = 0; index < current.length; index += 1) pending.push(current[index]);
        continue;
      }
      var keys = Object.keys(current);
      for (var position = 0; position < keys.length; position += 1) {
        var key = keys[position];
        if (isSafeKey(key)) pending.push(current[key]);
        else delete current[key];
      }
    }
    return value;
  }

  // Parses JSON text and drops dangerous keys at every depth. Returns the
  // fallback, untouched, when parsing fails.
  function parseJsonClean(text, fallback) {
    var failed = {};
    var parsed = parseJsonSafe(text, failed);
    if (parsed === failed) return arguments.length > 1 ? fallback : null;
    return cleanParsed(parsed);
  }

  // Assigns own enumerable entries of each source onto the target, skipping
  // "__proto__", "constructor", and "prototype" so a parsed payload can never
  // change the target's prototype. Returns the target.
  function safeAssign(target, source) {
    var out = target || {};
    for (var index = 1; index < arguments.length; index += 1) {
      var from = arguments[index];
      if (!from || typeof from !== "object") continue;
      Object.keys(from).forEach(function (key) {
        if (!isSafeKey(key)) return;
        out[key] = from[key];
      });
    }
    return out;
  }

  global.ZoidiumSharedJson = {
    isSafeKey: isSafeKey,
    parseJsonSafe: parseJsonSafe,
    parseJsonClean: parseJsonClean,
    cleanParsed: cleanParsed,
    safeAssign: safeAssign,
  };
  // Serialize this initializer, including its closure state and dependencies.
  // The worker receives the same implementation without fetching overlay files.
  Object.defineProperty(global.ZoidiumSharedJson, "workerSource", {
    value: function () {
      return "(" + Function.prototype.toString.call(initializeJson) + ")(globalThis);\n" +
        "globalThis.ZoidiumPluginApis = globalThis.ZoidiumPluginApis || {};\n" +
        "globalThis.ZoidiumPluginApis.json = globalThis.ZoidiumSharedJson;\n";
    },
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
