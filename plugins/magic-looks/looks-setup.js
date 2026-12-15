"use strict";

// Magic Looks — setup window.
//
// A floating window (zoidium/ui-kit.js) opened from the "Open Magic Looks
// Setup" launch row at the top of the effect's properties. Nothing opens on
// plugin enable. The window edits the
// effect's own properties: live drags write for preview, and each finished edit
// is committed once through the editor history so undo/redo works.
//
// Activation touches only this module's state: it registers the shared
// editor entry and installs one stylesheet
// while a window is open (removed when the last window closes).

const STYLE_ID = "zoidium-looks-setup-style";
const STYLE_URL = "./plugins/magic-looks/looks-setup.css";
const SOURCE_ORDER = ["looks-color.js", "looks-tools.js", "looks-widgets.js", "looks-cube.js", "looks-lut-ui.js"];
const SNAPSHOT_MS = 400;

const state = {
  active: false,
  Looks: null,
  PZ: null,
  editor: null,
  ui: null,
  getAsset: null,
  unregisterEditor: null,
  styleUsers: 0,
  ops: null,
  parts: null,
  openWindows: new Set(),
  windowIds: new WeakMap(),
  nextWindowId: 1,
};

function loadSources(getAsset) {
  const Looks = {};
  for (const file of SOURCE_ORDER) {
    const source = getAsset ? getAsset("text", "./plugins/magic-looks/" + file) : undefined;
    if (typeof source !== "string") {
      throw new Error("Magic Looks is missing its bundled source: " + file);
    }
    new Function("Looks", source)(Looks);
  }
  if (!Looks.color || !Looks.tools || !Looks.widgets || !Looks.grade || !Looks.cube || !Looks.lutUI) {
    throw new Error("Magic Looks sources did not define their namespaces.");
  }
  return Looks;
}

function acquireStyle() {
  state.styleUsers += 1;
  if (state.styleUsers > 1 || typeof document === "undefined") return;
  if (document.getElementById(STYLE_ID)) return;
  const css = state.getAsset ? state.getAsset("text", STYLE_URL) : undefined;
  if (typeof css !== "string") return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = css;
  document.head.appendChild(style);
}

function releaseStyle() {
  state.styleUsers = Math.max(0, state.styleUsers - 1);
  if (state.styleUsers > 0 || typeof document === "undefined") return;
  const el = document.getElementById(STYLE_ID);
  if (el) el.remove();
}

function make(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined && text !== null) el.textContent = text;
  return el;
}

function round(v) {
  return Math.round(Number(v) * 1e6) / 1e6;
}

function cloneValue(v) {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function currentEditorFrame() {
  const CM = state.editor;
  return CM && CM.playback ? CM.playback.currentFrame : 0;
}

function propOf(effect, key) {
  return effect && effect.properties ? effect.properties[key] || null : null;
}

function frameOf(prop) {
  return currentEditorFrame() - (prop.frameOffset || 0);
}

function readProp(effect, key) {
  const p = propOf(effect, key);
  if (!p) return undefined;
  // Detached or broken properties may throw; every caller applies its own default.
  try {
    return p.get(frameOf(p));
  } catch (_err) {
    return undefined;
  }
}

function readNum(effect, key, fallback) {
  const v = Number(readProp(effect, key));
  return isFinite(v) ? v : fallback;
}

function effectInProject(effect) {
  if (!effect || !effect.parent) return false;
  if (!("parentProject" in effect)) return true;
  try { return effect.parentProject === (state.editor && state.editor.project); } catch (_detached) { return false; }
}

// Edit session for one effect: live writes for preview, one undoable commit
// per finished edit.
function createSession(effect) {
  const pending = new Map();
  const session = {
    onCommit: null,
    live(key, value) {
      if (!effectInProject(effect)) return;
      const p = propOf(effect, key);
      if (!p) return;
      if (!pending.has(key)) pending.set(key, { old: state.PZ.ui.properties.getStoredValue(p, frameOf(p)) });
      try { p.set(value, frameOf(p)); } catch (_err) { /* property rejected the value */ }
    },
    commit(writes) {
      const CM = state.editor;
      const ops = state.ops;
      if (!CM || !ops || !effectInProject(effect)) return false;
      const entries = [];
      for (const w of writes) {
        const p = propOf(effect, w.key);
        if (!p) { pending.delete(w.key); continue; }
        const pend = pending.get(w.key);
        pending.delete(w.key);
        if (!pend && JSON.stringify(readProp(effect, w.key)) === JSON.stringify(w.value)) continue;
        const old = pend ? pend.old : state.PZ.ui.properties.getStoredValue(p, frameOf(p));
        if (JSON.stringify(old) === JSON.stringify(w.value)) continue;
        entries.push({ p: p, value: w.value, old: old });
      }
      if (!entries.length) return false;
      CM.history.startOperation();
      try {
        for (const en of entries) {
          ops.setValue({
            property: en.p.getAddress(),
            frame: frameOf(en.p),
            value: en.value,
            oldValue: en.old,
          });
        }
      } finally {
        CM.history.finishOperation();
      }
      if (session.onCommit) session.onCommit();
      return true;
    },
    // Commits any live preview that was not committed (window closed mid-drag).
    flush() {
      const writes = Array.from(pending.keys()).map(function (key) {
        return { key: key, value: readProp(effect, key) };
      });
      if (writes.length) session.commit(writes);
    },
  };
  return session;
}

// ---------- look presets and resets (all undoable through the session) ----------

function toolKeys(effect) {
  const Looks = state.Looks;
  const keep = {};
  keep[Looks.tools.ENABLED_KEY] = true;
  keep[Looks.tools.CHAIN_KEY] = true;
  return Object.keys(effect.propertyDefinitions || {}).filter(function (key) { return !keep[key]; });
}

// Writes that put every tool value back to its definition default.
function resetWrites(effect) {
  const defs = effect.propertyDefinitions || {};
  return toolKeys(effect).map(function (key) {
    return { key: key, value: defs[key] ? cloneValue(defs[key].value) : undefined };
  });
}

function presetWrites(effect, preset) {
  const Looks = state.Looks;
  const map = Looks.tools.propMap();
  const writes = resetWrites(effect);
  const byKey = {};
  writes.forEach(function (w) { byKey[w.key] = w; });
  const setKey = function (key, value) {
    if (byKey[key]) byKey[key].value = value;
  };
  Object.keys(preset.tools).forEach(function (toolId) {
    const rec = map[toolId];
    const patch = preset.tools[toolId];
    if (!rec || !patch) return;
    Object.keys(patch.p || {}).forEach(function (k) {
      if (rec.params[k]) setKey(rec.params[k], patch.p[k]);
    });
    Object.keys(patch.w || {}).forEach(function (k) {
      const triple = rec.wheels[k] || (rec.custom.fourway && rec.custom.fourway[k]);
      const rgb = patch.w[k];
      if (triple && rgb) {
        setKey(triple[0], rgb[0]);
        setKey(triple[1], rgb[1]);
        setKey(triple[2], rgb[2]);
      }
    });
  });
  return writes;
}

// ---------- chain helpers ----------

function readChain(effect) {
  return state.Looks.tools.parseChain(readProp(effect, state.Looks.tools.CHAIN_KEY));
}

function chainWrite(list) {
  return { key: state.Looks.tools.CHAIN_KEY, value: state.Looks.tools.serializeChain(list) };
}

function toolEnableKey(toolId) {
  return state.Looks.tools.propMap()[toolId].enable;
}

function setupParts() {
  if (!state.parts) {
    const require = ZoidiumPluginApis.modules.createRequire(state.getAsset, { root: "./plugins/magic-looks/" });
    const controls = require("./looks-setup-controls.js")({ state, readProp, readNum, round, make });
    const windowUi = require("./looks-setup-window.js")({
      state, readProp, readNum, round, make, controls,
      readChain, chainWrite, toolEnableKey, presetWrites, resetWrites, snapshotMs: SNAPSHOT_MS,
    });
    state.parts = { controls, window: windowUi };
  }
  return state.parts;
}

function windowIdFor(effect) {
  let id = state.windowIds.get(effect);
  if (!id) {
    id = "setup:" + state.nextWindowId++;
    state.windowIds.set(effect, id);
  }
  return id;
}

// Opens (or refocuses) the setup window for one effect instance.
function openSetup(effect) {
  if (!effectInProject(effect) || !state.ui || !state.Looks) return null;
  const id = windowIdFor(effect);
  if (state.ui.getWindow(id)) {
    const existing = state.ui.getWindow(id);
    existing.reveal();
    return existing;
  }
  const session = createSession(effect);
  const view = { look: null, selectedTool: state.Looks.tools.defaultChain()[1], curveChannel: "RGB", filter: { text: "", group: "All" }, lutError: null };
  let win = null;
  acquireStyle();
  try {
    win = state.ui.openWindow({
      id: id,
      title: "Magic Looks Setup",
      subtitle: "",
      persistKey: "looks-setup",
      width: effect.looksInstances ? 620 : 360,
      height: 620,
      minWidth: effect.looksInstances ? 360 : 300,
      minHeight: 260,
      mount: function (body, handle) {
        return setupParts().window.buildBody(body, effect, session, view, handle);
      },
      isValid: function () { return effectInProject(effect); },
      onClose: function () {
        session.flush();
        if (win) state.openWindows.delete(win);
        releaseStyle();
      },
      footer: [{
        title: "Done",
        variant: "primary",
        onClick: function () { if (win) win.close(); },
      }],
    });
  } catch (error) {
    releaseStyle();
    throw error;
  }
  if (!win) { releaseStyle(); return null; }
  state.openWindows.add(win);
  return win;
}

module.exports = {
  activate(context) {
    if (state.active) return;
    const PZ = (context && context.PZ) ||
      (typeof globalThis !== "undefined" ? globalThis.PZ : null);
    const CM = (context && context.editor) ||
      (typeof globalThis !== "undefined" ? globalThis.CM : null);
    if (!PZ) throw new Error("Magic Looks needs the CM3 runtime.");
    if (!CM) throw new Error("Magic Looks needs the active editor instance.");
    if (!context.ui) throw new Error("Magic Looks needs the plugin window API.");
    try {
      state.getAsset = typeof context.getAsset === "function" ? context.getAsset.bind(context) : null;
      state.Looks = loadSources(state.getAsset);
      state.PZ = PZ;
      state.editor = CM;
      state.ui = context.ui;
      state.ops = new PZ.ui.properties(CM);
      if (context.lifecycle && typeof context.lifecycle.onDispose === "function") {
        context.lifecycle.onDispose(function () { module.exports.deactivate(); });
      }
      const assets = context.apis?.assets || context.window?.ZoidiumAssets;
      if (assets?.registerReloader) context.lifecycle.onDispose(assets.registerReloader({
        id: "magic-looks/lut-atlas",
        async reload(key, asset) {
          const jobs = [];
          CM.project?.sequence?.traverse?.(effect => {
            if (effect._looksPipeline) jobs.push(effect._looksPipeline.reload(key, asset));
            else if (effect._looksLutAssets) jobs.push(effect._looksLutAssets.reload(key, asset));
          });
          await Promise.all(jobs);
        },
      }));
      // The shared property-panel entry: an "Open Magic Looks Setup" launch
      // row above the effect's properties (and a gear on its list row).
      state.unregisterEditor = context.ui.registerEditor({
        title: "Magic Looks Setup",
        match: function (target) { return Boolean(target && target.type === "looks" && target.properties); },
        open: function (target) { openSetup(target); },
      });
      state.active = true;
    } catch (error) {
      if (typeof state.unregisterEditor === "function") {
        try { state.unregisterEditor(); } catch (_err) { /* best effort */ }
        state.unregisterEditor = null;
      }
      state.ops = null;
      state.parts = null;
      state.editor = null;
      state.ui = null;
      state.Looks = null;
      throw error;
    }
  },
  deactivate() {
    if (!state.active) return;
    try {
      // Close our windows while the editor is still bound so pending live
      // edits are committed; context.ui would close the rest afterwards.
      Array.from(state.openWindows).forEach(function (win) {
        try { win.close(); } catch (_err) { /* best effort */ }
      });
      state.openWindows.clear();
      if (typeof state.unregisterEditor === "function") {
        try { state.unregisterEditor(); } catch (_err) { /* best effort */ }
        state.unregisterEditor = null;
      }
      if (typeof document !== "undefined") {
        const el = document.getElementById(STYLE_ID);
        if (el) el.remove();
      }
    } finally {
      state.styleUsers = 0;
      state.active = false;
      state.PZ = null;
      state.editor = null;
      state.ui = null;
      state.ops = null;
      state.parts = null;
      state.getAsset = null;
      state.Looks = null;
    }
  },
};
