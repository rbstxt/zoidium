// Developer Mode: runs plugin files that the user loaded from this device.
// These plugins get the same access as first-party plugins. The only guards are
// the opt-in switch, safe mode, and error isolation between plugins.
(function () {
  "use strict";
  const manager = window.ZoidiumPluginManagerInternals;
  const Package = window.ZoidiumLocalPluginPackage;
  const DEVELOPER_MODE_KEY = "zoidium.developer-mode";
  const RESPONSE_TIMEOUT = 5000;
  const RISK_WARNING =
    "Loaded plugins run with full access inside Zoidium and CM3. They are not sandboxed. " +
    "A malicious or untrusted plugin can expose your project data and transmit personally identifiable information externally. " +
    "Use at your own risk. Only load code that you wrote or trust.";

  // ?communitySafeMode=1 and the desktop switch predate Developer Mode. Every
  // signal stops all code that did not ship with Zoidium.
  function isSafeMode() {
    const query = new URLSearchParams(window.location?.search || "");
    return query.get("zoidium-safe-mode") === "1" || query.get("communitySafeMode") === "1" ||
      window.ZOIDIUM_COMMUNITY_SAFE_MODE === true || window.ZoidiumDesktopCommunity?.safeMode === true;
  }

  // "true", "false", or null when the user never touched the switch.
  function readDeveloperMode() {
    try {
      return window.localStorage.getItem(DEVELOPER_MODE_KEY);
    } catch (error) {
      manager.reportFailureOnce("read developer mode", "read Developer Mode", error);
      return null;
    }
  }

  function writeDeveloperMode(enabled) {
    try {
      window.localStorage.setItem(DEVELOPER_MODE_KEY, String(enabled));
    } catch (error) {
      // The choice still applies until the page closes.
      manager.reportFailureOnce("persist developer mode", "persist Developer Mode", error);
    }
  }

  // A plugin that never settles must not hold back the editor or its card.
  async function within(promise, message, timeout) {
    let timer;
    const late = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeout);
    });
    try {
      return await Promise.race([promise, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  // view: mount(entry), unmount(entry), note(entry, text), changed().
  function createController({ store, builtInIds, view, timeout = RESPONSE_TIMEOUT }) {
    const reserved = new Set(builtInIds);
    const entries = new Map();
    const safeMode = isSafeMode();
    const stored = readDeveloperMode();
    let developerMode = stored === "true";
    let loaded = false;
    let cacheBlocked = false;

    const running = () => developerMode && !safeMode;
    const isActive = (entry) => manager.pluginIsEnabled(entry.state);

    function assertIdAvailable(id) {
      if (reserved.has(id)) {
        throw new Error(`The plugin ID "${id}" belongs to a plugin that ships with Zoidium. Change the ID in the plugin manifest.`);
      }
    }

    // A second owner of an effect or material type would replace the first
    // plugin's factory and break saved projects that use it.
    function assertTypesAvailable(record, manifest, live) {
      const check = (kind, items, owners, factories, modeKey) => {
        for (const item of items || []) {
          const owner = owners.get(item?.id);
          const factory = live && Object.prototype.hasOwnProperty.call(factories || {}, item?.id) ? factories[item.id] : null;
          if (owner || (factory && factory[modeKey] !== "missing")) {
            throw new Error(`The ${kind} ID "${item.id}" is already in use. Change it in the plugin manifest.`);
          }
        }
      };
      check("effect", manifest.nativeEffects, manager.NATIVE_EFFECT_PLUGINS,
        window.PZ?.effect?.fnList, "_zoidiumNativeFxMode");
      check("material", manifest.materialTypes, manager.PLUGIN_MATERIAL_TYPES,
        window.PZ?.material?.fnList, "_zoidiumMaterialMode");
    }

    function checkedPackage(record, live) {
      assertIdAvailable(record.id);
      if (record.format === "script") return Package.scriptPackage(record);
      const bundle = Package.parseBundle(record.source);
      if (bundle.manifest.id !== record.id) throw new Error(`Plugin bundle id mismatch: ${record.id}`);
      manager.validateManifest({ id: record.id }, bundle.manifest);
      assertTypesAvailable(record, bundle.manifest, live);
      return bundle;
    }

    async function save(entry, changes) {
      const record = { ...entry.record, ...changes };
      await store.put(record);
      entry.record = record;
    }

    function mount(record) {
      const entry = entries.get(record.id) || { hasCleanup: false };
      entry.record = record;
      entry.hasCleanup = false;
      entries.set(record.id, entry);
      view.mount(entry, { running: running(), safeMode, developerMode });
      entry.state.local = {
        format: record.format,
        isEnabled: () => entry.record.enabled,
        loadPackage: async () => checkedPackage(entry.record, true),
        // Project activation enables a plugin without the card's switch.
        persist(enabled) {
          save(entry, { enabled }).catch((error) => view.note(entry, `The choice could not be saved: ${error.message}`));
        },
      };
      if (running()) return entry;
      // A stopped plugin must stay unknown to the manager, so that no project
      // can ask the user to enable it while Developer Mode is off.
      manager.pluginStates.delete(record.id);
      return entry;
    }

    function blockPreviewCache() {
      if (cacheBlocked) return;
      cacheBlocked = true;
      // A local plugin can patch any renderer, and disabling it is no proof
      // that its patches are gone. Finished frames stay uncached until reload.
      const namespace = window.PZ.zoidium;
      const blockers = namespace.previewCacheBlockers || (namespace.previewCacheBlockers = []);
      blockers.push(() => "Local plugins are not verified for preview caching");
    }

    // CM3 keeps one factory per effect type, and a saved project names only the
    // type. Two scripts that use one type cannot both work, so say which two.
    const effectTypeOwners = new Map();

    function effectRegistrations() {
      const { effect, ui } = window.PZ;
      return { factories: { ...effect.fnList }, rows: new Set(ui.objectTypes.get(effect)) };
    }

    function claimEffectTypes(entry, before) {
      const { factories, rows } = effectRegistrations();
      const types = new Set(Object.keys(factories).filter((type) => factories[type] !== before.factories[type]));
      for (const row of rows) if (!before.rows.has(row) && typeof row.type === "string") types.add(row.type);
      let clash = "";
      for (const type of types) {
        const other = effectTypeOwners.get(type);
        if (other && other !== entry && entries.get(other.record.id) === other && isActive(other)) {
          clash = `The scripts "${other.record.name}" and "${entry.record.name}" both use the effect type "${type}", ` +
            "so choosing the effect of one can add the effect of the other. Give each script its own type.";
        }
        effectTypeOwners.set(type, entry);
      }
      return clash;
    }

    async function start(entry) {
      blockPreviewCache();
      view.note(entry, "");
      const before = entry.record.format === "script" ? effectRegistrations() : null;
      const activation = manager.enablePlugin(entry.state, false);
      const finished = Promise.resolve(activation).then(() => {
        if (entries.get(entry.record.id) !== entry) return;
        if (!before || !isActive(entry)) return;
        const clash = claimEffectTypes(entry, before);
        if (clash) window.ZoidiumUI.notify({ title: "Two scripts use the same effect type", message: clash });
        view.note(entry, [clash, entry.hasCleanup ? ""
          : "This script has no deactivate() hook. Disabling, replacing, or removing it takes full effect after you reload Zoidium."]
          .filter(Boolean).join(" "));
      });
      try {
        await within(finished, "This plugin is still starting. If it never finishes, open Zoidium in safe mode to disable it.", timeout);
      } catch (error) {
        view.note(entry, error.message);
      }
    }

    function settled(entry) {
      const pending = Promise.all([entry.state.enablePromise, entry.state.disablePromise]);
      return within(pending, `"${entry.record.name}" is still starting or stopping. Reload Zoidium in safe mode to change it.`, timeout);
    }

    function reloadNote(entry) {
      return entry.record.format === "script" && !entry.hasCleanup && entry.state.activationStarted
        ? " Reload Zoidium to finish, because the script has no deactivate() hook." : "";
    }

    // Returns "" when the plugin stopped, or the reason why it still runs.
    async function stop(entry) {
      if (!isActive(entry)) return "";
      const reason = manager.pluginUsageReason(entry.state);
      if (reason) return reason;
      await within(manager.disablePlugin(entry.state, false),
        `"${entry.record.name}" did not stop. Reload Zoidium to finish.`, timeout);
      return isActive(entry) ? manager.pluginUsageReason(entry.state) || "The plugin is still running." : "";
    }

    async function load() {
      for (const record of await store.list()) if (!entries.has(record.id)) mount(record);
      loaded = true;
    }

    async function startEnabled() {
      for (const entry of Array.from(entries.values())) {
        if (!entry.record.enabled) continue;
        // start() reports a failure on the plugin's own card, so one broken
        // plugin never stops the others or the editor.
        if (isActive(entry)) view.note(entry, "");
        else await start(entry);
      }
    }

    async function initialize() {
      // The database stays closed until someone has used Developer Mode.
      if (stored === null) return;
      await load();
      if (running()) await startEnabled();
      view.changed();
    }

    async function setDeveloperMode(enabled) {
      if (enabled === developerMode) return "";
      if (enabled) {
        const approved = await window.ZoidiumUI.confirm({
          title: "Turn on Developer Mode?",
          message: RISK_WARNING,
          confirmLabel: "Turn on",
          cancelLabel: "Cancel",
          danger: true,
        });
        if (!approved) return "";
      }
      // Store the choice first: whatever happens below, the next start obeys it.
      developerMode = enabled;
      writeDeveloperMode(enabled);
      if (!loaded) await load();
      const unfinished = [];
      if (!enabled) {
        for (const entry of entries.values()) {
          let reason;
          try {
            await settled(entry);
            reason = await stop(entry);
          } catch (error) {
            reason = error.message;
          }
          if (reason || reloadNote(entry)) unfinished.push(entry.record.name);
          if (reason) view.note(entry, `${reason} It does not start again after you reload Zoidium.`);
        }
      }
      for (const entry of entries.values()) if (!isActive(entry) && !entry.state.enablePromise) mount(entry.record);
      if (running()) await startEnabled();
      return unfinished.length > 0 ? `Reload Zoidium to finish stopping: ${unfinished.join(", ")}.` : "";
    }

    async function setEnabled(entry, enabled) {
      if (!running()) {
        // Safe mode: change only what the next normal start does.
        await save(entry, { enabled });
        return "";
      }
      await settled(entry);
      if (enabled) {
        await save(entry, { enabled });
        await start(entry);
        return "";
      }
      const reason = await stop(entry);
      if (reason) throw new Error(`${entry.record.name}: ${reason}`);
      await save(entry, { enabled });
      const note = reloadNote(entry).trim();
      view.note(entry, note);
      return note;
    }

    // Effects and materials in the open project can move to the new code.
    // Other content keeps references to the old code until the project reopens.
    function keepsOldCode(entry) {
      const id = entry.record.id;
      const uses = (tracked, missing, key) => Array.from(tracked).some((item) =>
        manager.ownedByActiveProject(item) && item[key]?.id === id && !missing.has(item));
      return uses(manager.trackedPluginObjects, manager.missingPluginObjects, "_zoidiumPluginMetadata") ||
        uses(manager.trackedPluginResources, manager.missingPluginResources, "_zoidiumPluginResourceMetadata") ||
        (entry.state.runtimeModules || []).some((runtime) => runtime.isInUse?.());
    }

    function markForReplacement(id) {
      for (const [tracked, missing] of [
        [manager.trackedNativeEffects, manager.missingNativeEffects],
        [manager.trackedPluginMaterials, manager.missingPluginMaterials],
      ]) {
        for (const item of tracked) if (item._zoidiumPluginMetadata?.id === id) missing.add(item);
      }
    }

    async function replace(entry, next, handle) {
      const current = entry.record;
      if (next.format !== current.format || (next.format === "bundle" && next.id !== current.id)) {
        throw new Error(`Choose a new version of "${current.name}". This file is a different plugin.`);
      }
      const record = { ...current, ...next, id: current.id, handle, importedAt: Date.now() };
      checkedPackage(record, false);
      await settled(entry);
      await store.put(record);
      if (!running()) {
        mount(record);
        return `Updated "${record.name}".`;
      }
      if (isActive(entry) && keepsOldCode(entry)) {
        entry.record = record;
        view.note(entry, "The new version is saved. The open project uses this plugin, so the new version starts after you reload Zoidium.");
        return `Saved "${record.name}". Reload Zoidium to start the new version.`;
      }
      const note = reloadNote(entry);
      if (entry.state.activationStarted) {
        if (record.enabled) markForReplacement(record.id);
        await within(manager.unregisterPlugin(record.id), `"${record.name}" did not stop. Reload Zoidium to start the new version.`, timeout);
      }
      mount(record);
      if (record.enabled) await start(entry);
      return entry.state.lastError ? "" : `Updated "${record.name}".${note}`;
    }

    async function importFile(file, handle = null) {
      if (!developerMode) throw new Error("Turn on Developer Mode before you load a plugin.");
      if (!loaded) await load();
      const next = await Package.readFile(file);
      const existing = next.format === "script"
        ? Array.from(entries.values()).find((entry) => entry.record.format === "script" && entry.record.fileName === next.fileName)
        : entries.get(next.id);
      if (existing) {
        const approved = await window.ZoidiumUI.confirm({
          title: `Replace "${existing.record.name}"?`,
          message: "A plugin with this name or ID is already loaded. Replace it with the new file?",
          confirmLabel: "Replace",
          cancelLabel: "Cancel",
        });
        return approved ? replace(existing, next, handle) : "";
      }
      const id = next.id || Package.scriptId(next.fileName, (candidate) => entries.has(candidate) || reserved.has(candidate));
      const record = { ...next, id, enabled: true, handle, importedAt: Date.now() };
      checkedPackage(record, false);
      await store.put(record);
      const entry = mount(record);
      if (!running()) return `Added "${record.name}". It starts when you open Zoidium without safe mode.`;
      await start(entry);
      return entry.state.lastError ? "" : `Loaded "${record.name}".`;
    }

    async function replaceFile(entry, file, handle = null) {
      return replace(entry, await Package.readFile(file), handle);
    }

    async function reloadFromDisk(entry) {
      const handle = entry.record.handle;
      const options = { mode: "read" };
      const allowed = await handle.queryPermission?.(options) === "granted" ||
        await handle.requestPermission?.(options) === "granted";
      if (!allowed) throw new Error("The browser did not allow access to the file. Use Replace file instead.");
      let file;
      try {
        file = await handle.getFile();
      } catch (error) {
        throw new Error(`The file could not be read. Use Replace file instead. (${error.message})`);
      }
      return replaceFile(entry, file, handle);
    }

    async function remove(entry) {
      await settled(entry);
      const reason = await stop(entry);
      if (reason) throw new Error(`${entry.record.name}: ${reason}`);
      const note = reloadNote(entry);
      await store.remove(entry.record.id);
      entries.delete(entry.record.id);
      manager.pluginStates.delete(entry.record.id);
      view.unmount(entry);
      return `Removed "${entry.record.name}".${note}`;
    }

    return {
      entries,
      safeMode,
      running,
      developerMode: () => developerMode,
      storageFailure: () => store.unavailable(),
      initialize, setDeveloperMode, setEnabled, importFile, replaceFile, reloadFromDisk, remove,
      // True for a stored plugin that Developer Mode or safe mode keeps stopped.
      isStopped: (id) => entries.has(id) && !running(),
      scriptModule(id) {
        const entry = entries.get(id);
        return Package.createScriptModule(entry.record, manager.evaluatePluginSource, () => { entry.hasCleanup = true; });
      },
    };
  }

  Object.assign(manager, { LOCAL_PLUGIN_RISK_WARNING: RISK_WARNING, createLocalPluginController: createController });
})();
