"use strict";

// OpenZoid Trapcode Suite — runtime installer.
//
// Evaluates the bundled sources in dependency order (helpers, designer,
// Particular, Form, Plexus, C4D lights) and teaches PZ.object3d.create the
// Trapcode numeric types 10/11/12 that upstream CM3 does not know. The 3D
// picker entries are declared in the plugin manifest and owned by the plugin
// manager.
//
// Optical Flares (type 13) is a separate pack and is not installed here.
//
// The suite also restores the OpenZoid expression upgrade stock CM3 lacks:
// wiggle() and companion methods on PZ.expression.methods, the evaluation
// context (current frame/property/value) in PZ.expression.prototype.evaluate,
// and the property passthrough the context depends on. Methods install
// missing-only; wrappers chain with revive and restore.

const SOURCE_ORDER = [
  "trapcode-common.js",
  "trapcode-audio.js",
  "trapcode-color.js",
  "trapcode-shading.js",
  "trapcode-expressions.js",
  "designer-tiles.js",
  "designer.js",
  "particular-spin.js",
  "particular-sim.js",
  "particular.js",
  "particular-system.js",
  "particular-defs.js",
  "form.js",
  "form-grid.js",
  "form-fields.js",
  "form-defs.js",
  "plexus.js",
  "plexus-geometry.js",
  "plexus-object.js",
  "plexus-config.js",
  "lights-c4d.js",
];

const TRAPCODE_TYPES = [
  { type: 10, key: "particular" },
  { type: 11, key: "form" },
  { type: 12, key: "plexus" },
];

const WINDOW_PREFIX = "trapcode-suite:";

// The PZ instance seen at activate time. deactivate() must unwrap that same
// instance instead of re-resolving globals, which may differ (or be gone).
let installedPZ = null;
let unregisterClasses = [];
let legacyClaims = null;
// Our own create wrapper, so out-of-order disables still switch it off even
// when another pack wrapped above us in the chain.
let installedCreate = null;

function runtimeGlobals(context) {
  const PZ = (context && context.PZ) ||
    (typeof globalThis !== "undefined" ? globalThis.PZ : null);
  const THREE = (context && context.window && context.window.THREE) ||
    (typeof globalThis !== "undefined" ? globalThis.THREE : null);
  return { PZ, THREE };
}

function createRequireFor(context) {
  const fromContext = context && context.apis && context.apis.modules &&
    context.apis.modules.createRequire;
  if (typeof fromContext === "function") return fromContext;
  const host = typeof globalThis !== "undefined" ? globalThis.ZoidiumPluginApis : null;
  const fromHost = host && host.modules && host.modules.createRequire;
  if (typeof fromHost === "function") return fromHost;
  return null;
}

function installSources(context, PZ, THREE) {
  if (PZ.trapcode && PZ.trapcode.suiteSourcesInstalled) return;
  const getAsset = context && typeof context.getAsset === "function"
    ? context.getAsset.bind(context)
    : null;
  if (!getAsset) {
    throw new Error("Trapcode Suite needs the plugin bundle asset resolver.");
  }
  const createRequire = createRequireFor(context);
  if (!createRequire) {
    throw new Error("Trapcode Suite needs the shared bundle module loader.");
  }
  // Every source runs as a module with PZ/THREE in scope: the legacy files
  // open with `var PZ = PZ || {}`, which merges with the scope binding so
  // definitions land on the runtime, exactly as the old `new Function`
  // wrapper did. Order matters: each file extends what earlier files defined.
  const require = createRequire(getAsset, {
    root: "./plugins/trapcode-suite/",
    scope: { PZ, THREE },
  });
  try {
    for (const file of SOURCE_ORDER) require("./" + file);
  } catch (error) {
    throw new Error("Trapcode Suite could not load its bundled source: " + error.message);
  }
  Object.defineProperty(PZ.trapcode, "suiteSourcesInstalled", { value: true });
}

function installCreateWrapper(PZ, useRegistry) {
  const object3d = PZ.object3d;
  if (!object3d || typeof object3d.create !== "function") {
    throw new Error("Trapcode Suite needs PZ.object3d.create from the CM3 runtime.");
  }
  if (object3d.create.__trapcodeSuite) {
    // Already wrapped (for example by an earlier enable): revive the link
    // instead of stacking a second wrapper.
    object3d.create.__trapcodeSuiteAlive = true;
    installedCreate = object3d.create;
    return;
  }
  const original = object3d.create;
  const patched = function (type) {
    // If another pack wrapped above us and we are disabled out of order,
    // stay out of the way instead of intercepting a dead chain link.
    if (!patched.__trapcodeSuiteAlive) {
      return original.call(this, type);
    }
    for (const entry of TRAPCODE_TYPES) {
      if ((type === entry.type || type === "zoidium:trapcode-suite/" + entry.key) && object3d[entry.key]) {
        if (useRegistry) return original.call(this, "zoidium:trapcode-suite/" + entry.key);
        const instance = new object3d[entry.key]();
        instance.type = "zoidium:trapcode-suite/" + entry.key;
        return instance;
      }
    }
    return original.call(this, type);
  };
  patched.__trapcodeSuite = true;
  patched.__trapcodeSuiteAlive = true;
  patched.__trapcodeSuiteOriginal = original;
  object3d.create = patched;
  installedCreate = patched;
}

function uninstallCreateWrapper(PZ) {
  if (installedCreate) {
    installedCreate.__trapcodeSuiteAlive = false;
  }
  const object3d = PZ && PZ.object3d;
  if (object3d && installedCreate && object3d.create === installedCreate) {
    object3d.create = installedCreate.__trapcodeSuiteOriginal || object3d.create;
  }
  installedCreate = null;
}

// OpenZoid expression support (wiggle and friends) lives in
// trapcode-common.js so it stays unit-testable; the runtime only wires
// it into the live PZ instance here.
function installExpressionSupport(PZ) {
  const T = PZ.trapcode || {};
  if (typeof T.installExpressionSupport !== "function") {
    throw new Error("Trapcode Suite needs the expression support from its bundle.");
  }
  T.installExpressionSupport(PZ);
}

function uninstallExpressionSupport(PZ) {
  try {
    const T = (PZ && PZ.trapcode) || {};
    if (typeof T.uninstallExpressionSupport === "function") {
      T.uninstallExpressionSupport(PZ);
    }
  } catch (_error) { /* best effort */ }
}

function installLights(PZ, context) {
  const T = PZ.trapcode || {};
  if (!T.lights || typeof T.lights.install !== "function") {
    throw new Error("Trapcode Suite needs its C4D light bundle.");
  }
  T.lights.install(PZ, context.object3d);
}

function uninstallLights(PZ) {
  try {
    const T = (PZ && PZ.trapcode) || {};
    if (T.lights && typeof T.lights.uninstall === "function") T.lights.uninstall();
  } catch (_error) { /* best effort */ }
}

function closeWindows() {
  try {
    const ui = typeof globalThis !== "undefined" ? globalThis.ZoidiumUI : null;
    if (ui && typeof ui.closeWindows === "function") ui.closeWindows(WINDOW_PREFIX);
  } catch (_error) { /* best effort */ }
}

// Unwinds whatever an activation attempt managed to install, in reverse.
function rollback(PZ) {
  for (const unregister of unregisterClasses.splice(0).reverse()) unregister();
  if (legacyClaims) {
    for (const entry of TRAPCODE_TYPES) {
      if (legacyClaims.get(entry.type) === "trapcode-suite") legacyClaims.delete(entry.type);
    }
    legacyClaims = null;
  }
  uninstallLights(PZ);
  uninstallExpressionSupport(PZ);
  uninstallCreateWrapper(PZ);
  closeWindows();
}

module.exports = {
  activate(context) {
    const { PZ, THREE } = runtimeGlobals(context);
    if (!PZ) {
      throw new Error("Trapcode Suite needs the CM3 runtime.");
    }
    if (!THREE) {
      throw new Error("Trapcode Suite needs the THREE global from the CM3 runtime.");
    }
    if (installedPZ === PZ) return;
    context.lifecycle?.onDispose?.(() => { rollback(PZ); installedPZ = null; });
    try {
      PZ.zoidium = PZ.zoidium || {};
      const claims = PZ.zoidium.legacyObject3dTypes || (PZ.zoidium.legacyObject3dTypes = new Map());
      for (const entry of TRAPCODE_TYPES) {
        if (claims.has(entry.type) && claims.get(entry.type) !== "trapcode-suite") {
          throw new Error("Trapcode Suite legacy type is already claimed: " + entry.type);
        }
      }
      legacyClaims = claims;
      for (const entry of TRAPCODE_TYPES) claims.set(entry.type, "trapcode-suite");
      installSources(context, PZ, THREE);
      if (!PZ.object3d.particular || !PZ.object3d.form || !PZ.object3d.plexus) {
        throw new Error("Trapcode Suite could not define its 3D object classes.");
      }
      if (context.object3d?.registerClass) {
        for (const entry of TRAPCODE_TYPES) {
          unregisterClasses.push(context.object3d.registerClass({
            type: "zoidium:trapcode-suite/" + entry.key, name: entry.key, schemaVersion: 1,
            factory: () => new PZ.object3d[entry.key](),
          }));
        }
      }
      installCreateWrapper(PZ, !!context.object3d?.registerClass);
      const assets = context.apis?.assets || context.window?.ZoidiumAssets;
      if (assets?.registerReloader) context.lifecycle.onDispose(assets.registerReloader({
        id: "trapcode-suite/decoders",
        async reload(key) {
          const project = context.window?.CM?.project || globalThis.CM?.project;
          const T = PZ.trapcode;
          if (T.audioAnalysis.invalidate(key)) await T.audioAnalysis.load(project, key);
          await T.reloadAssetCaches(key);
          project?.sequence?.traverse?.(node => {
            if (node._audioRequest === key) { node._audioRequest = null; node._audioRedrawnFor = null; }
          });
        },
      }));
      installExpressionSupport(PZ);
      installLights(PZ, context);
    } catch (error) {
      rollback(PZ);
      throw error;
    }
    installedPZ = PZ;
  },
  isInUse() {
    const CM = globalThis.CM;
    if (!installedPZ || !CM?.project) return false;
    let used = false;
    CM.project.forEachItemOfType(installedPZ.object3d, (object) => {
      if (TRAPCODE_TYPES.some((entry) => object instanceof installedPZ.object3d[entry.key]) ||
          String(object.type).startsWith("zoidium:trapcode-suite/")) used = true;
    });
    return used;
  },
  deactivate() {
    const PZ = installedPZ;
    try {
      rollback(PZ);
    } finally {
      try {
        uninstallCreateWrapper(PZ);
      } finally {
        try {
          uninstallExpressionSupport(PZ);
        } finally {
          installedPZ = null;
        }
      }
    }
  },
  // Exposed for tests: the bundle load order must match the text assets
  // declared in the plugin manifest.
  sourceOrder: SOURCE_ORDER,
};
