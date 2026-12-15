// Local plugins: read a file that the user picked and turn it into a package
// for the plugin manager. Nothing here runs plugin code.
"use strict";

(function (root) {
  const MAX_BYTES = 64 * 1024 * 1024;
  const MAX_DEPTH = 200;
  const POISON = new Set(["__proto__", "constructor", "prototype"]);
  const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
  const SCRIPT_ID_PREFIX = "local-script-";
  const SCRIPT_ASSET = "./local-script.js";

  const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  const text = (value) => (typeof value === "string" ? value.trim() : "");

  // JSON.parse stores "__proto__" as an own key. A later merge or lookup with
  // such a key would reach Object.prototype, so the whole file is refused.
  function assertSafeKeys(value) {
    const pending = [[value, 0]];
    while (pending.length > 0) {
      const [current, depth] = pending.pop();
      if (!current || typeof current !== "object") continue;
      if (depth > MAX_DEPTH) throw new Error("The plugin bundle is nested too deeply.");
      for (const key of Object.keys(current)) {
        if (POISON.has(key)) throw new Error(`The plugin bundle contains the forbidden key "${key}".`);
        pending.push([current[key], depth + 1]);
      }
    }
  }

  function parseBundle(source) {
    let bundle;
    try {
      bundle = JSON.parse(source);
    } catch (error) {
      throw new Error(`The file is not valid JSON: ${error.message}`);
    }
    assertSafeKeys(bundle);
    if (!isRecord(bundle) || bundle.schemaVersion !== 1 || !isRecord(bundle.manifest) || !isRecord(bundle.assets)) {
      throw new Error("The file is not a Zoidium plugin bundle. It needs schemaVersion 1, a manifest, and assets.");
    }
    const { manifest, assets } = bundle;
    if (typeof manifest.id !== "string" || !ID.test(manifest.id)) {
      throw new Error("The plugin ID must use lowercase letters, digits, and hyphens (64 characters or fewer).");
    }
    if (manifest.id.startsWith(SCRIPT_ID_PREFIX) || manifest.id.startsWith("community-")) {
      throw new Error(`The plugin ID "${manifest.id}" uses a reserved prefix. Choose another ID.`);
    }
    if (!text(manifest.name)) throw new Error("The plugin manifest needs a name.");
    for (const kind of ["text", "json"]) {
      if (assets[kind] === undefined) assets[kind] = {};
      if (!isRecord(assets[kind])) throw new Error(`The plugin bundle has an invalid "${kind}" asset section.`);
    }
    for (const [name, value] of Object.entries(assets.text)) {
      if (typeof value !== "string") throw new Error(`The plugin bundle has an invalid text asset: ${name}`);
    }
    return { manifest, assets };
  }

  function formatOf(fileName) {
    if (/\.json$/i.test(fileName)) return "bundle";
    if (/\.js$/i.test(fileName)) return "script";
    throw new Error("Choose a Zoidium plugin bundle (.json) or a script (.js).");
  }

  // Read and check a picked file. The result holds the stored fields that
  // describe the file; the caller adds the ID of a script and the user's state.
  async function readFile(file) {
    const fileName = String(file?.name || "");
    const format = formatOf(fileName);
    if (file.size > MAX_BYTES) throw new Error("The plugin file is larger than 64 MiB.");
    const source = await file.text();
    if (!source.trim()) throw new Error("The plugin file is empty.");
    const base = { format, fileName, source, size: file.size };
    if (format === "script") return { ...base, id: "", name: fileName, version: "", author: "", description: "" };
    const { manifest } = parseBundle(source);
    return {
      ...base,
      id: manifest.id,
      name: text(manifest.name),
      version: manifest.version == null ? "" : String(manifest.version),
      author: text(manifest.author),
      description: text(manifest.description),
    };
  }

  // Scripts have no ID of their own. Derive a readable one from the file name.
  function scriptId(fileName, taken) {
    const slug = fileName.replace(/\.js$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "file";
    let id = SCRIPT_ID_PREFIX + slug;
    for (let count = 2; taken(id); count += 1) id = `${SCRIPT_ID_PREFIX}${slug}-${count}`;
    return id;
  }

  function scriptPackage(record) {
    // The manager activates a script like any plugin module, so it gets the
    // same context, window ownership, and cleanup order. The module body asks
    // the local plugin layer for the adapter around the user's file.
    return {
      manifest: {
        schemaVersion: 1,
        id: record.id,
        name: record.name,
        version: record.version,
        modules: [{ id: "script", source: SCRIPT_ASSET }],
      },
      assets: {
        text: {
          [SCRIPT_ASSET.slice(1)]:
            "module.exports = window.ZoidiumPluginManagerInternals.localPlugins.scriptModule(plugin.id);",
        },
        json: {},
      },
    };
  }

  // Adapter for one script file. Supported forms: plain statements, a returned
  // or exported { activate, deactivate }, and a returned cleanup function.
  function createScriptModule(record, evaluate, onCleanup) {
    const cleanups = [];
    const addCleanup = (owner, cleanup) => {
      if (typeof cleanup !== "function") return;
      cleanups.push(() => cleanup.call(owner));
      onCleanup();
    };
    return {
      async activate(context) {
        const module = { exports: {} };
        const label = encodeURI(record.fileName).replace(/[^\w.%/-]/g, "_");
        // The async wrapper allows a top-level return and await, which snippets
        // written for the browser console often use. The source name makes the
        // file appear in the browser's debugger.
        const body = `return (async () => {${record.source}\n})();\n//# sourceURL=zoidium-local/${label}`;
        const lifecycle = {
          ...context.lifecycle,
          onDispose(cleanup) {
            const registered = context.lifecycle.onDispose(cleanup);
            onCleanup();
            return registered;
          },
        };
        const scriptContext = { ...context, lifecycle };
        let returned;
        try {
          returned = await evaluate(body, ["module", "exports", "plugin", "context"],
            [module, module.exports, context.plugin, scriptContext], root);
        } catch (error) {
          if (error?.name === "SyntaxError" && /^\s*(?:import|export)\b/m.test(record.source)) {
            throw new Error("ES module syntax is not supported in a script. Use module.exports instead of import and export.");
          }
          throw error;
        }
        if (typeof returned === "function") addCleanup(undefined, returned);
        for (const hooks of new Set([module.exports, returned])) {
          if (!hooks || typeof hooks !== "object") continue;
          // Own the cleanup first: activate() can fail after it changed the editor.
          addCleanup(hooks, hooks.deactivate);
          if (typeof hooks.activate !== "function") continue;
          const started = await hooks.activate(scriptContext);
          if (typeof started === "function") addCleanup(undefined, started);
          else if (started && started !== hooks && typeof started === "object") addCleanup(started, started.deactivate);
        }
      },
      async deactivate() {
        let failure = null;
        for (const cleanup of cleanups.splice(0).reverse()) {
          try {
            await cleanup();
          } catch (error) {
            failure ||= error;
          }
        }
        if (failure) throw failure;
      },
    };
  }

  const api = { MAX_BYTES, parseBundle, readFile, scriptId, scriptPackage, createScriptModule };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ZoidiumLocalPluginPackage = api;
})(globalThis);
