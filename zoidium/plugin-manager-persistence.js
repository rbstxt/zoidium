// Plugin manager: persistence. Shared internals are private to these ordered overlays.
(function () {
  "use strict";
  const manager = window.ZoidiumPluginManagerInternals;
  const { STORAGE_PREFIX, debugUsageCounts } = manager;

  // BEGIN manager body 127
  function settleRegistryReady() {
    if (manager.registryReadySettled) return;
    manager.registryReadySettled = true;
    manager.resolveRegistryReady();
  }

  function updateDebugUsage(metadata, kind, itemId, itemName, delta) {
    if (!metadata?.id || !itemId) return;
    const key = `${metadata.id}\u0000${kind}\u0000${itemId}`;
    const count = Math.max(0, (debugUsageCounts.get(key) || 0) + delta);
    if (count > 0) debugUsageCounts.set(key, count);
    else debugUsageCounts.delete(key);
    if (delta <= 0 || (count & (count - 1)) !== 0) return;
    document.dispatchEvent(new CustomEvent("zoidium:plugin-usage-progress", {
      detail: {
        pluginId: metadata.id,
        pluginName: metadata.name || metadata.id,
        kind,
        itemId,
        itemName: itemName || itemId,
        count,
      },
    }));
  }

  function storageKey(pluginId) {
    return `${STORAGE_PREFIX}${pluginId}`;
  }

  function readStored(key, pluginId, label) {
    try {
      return localStorage.getItem(key);
    } catch (_error) {
      manager.reportFailureOnce(label + ":" + pluginId, label + " for " + pluginId, _error);
      return null;
    }
  }

  function writeStored(key, value, pluginId, label) {
    try {
      localStorage.setItem(key, value);
    } catch (_error) {
      manager.reportFailureOnce(label + ":" + pluginId, label + " for " + pluginId, _error);
    }
  }

  function isPersistedEnabled(pluginId) {
    const local = manager.pluginStates.get(pluginId)?.local;
    if (local) return local.isEnabled();
    return readStored(storageKey(pluginId), pluginId, "read enabled state") === "true";
  }

  function isExplicitlyDisabled(pluginId) {
    return readStored(storageKey(pluginId), pluginId, "read disabled state") === "false";
  }

  // Plugins flagged "defaultEnabled" in the registry start enabled on first
  // run; an explicit persisted choice always wins over the default.
  function shouldStartEnabled(plugin) {
    // Hidden core plugins always run: they are not shown in the panel, never
    // persisted, and cannot be disabled.
    if (plugin.alwaysEnabled === true || plugin.visibility === "hidden") return true;
    if (isExplicitlyDisabled(plugin.id)) return false;
    if (isPersistedEnabled(plugin.id)) return true;
    return plugin.defaultEnabled === true;
  }

  function isSaveApprovalRemembered(pluginId) {
    return readStored(`zoidium.plugin.saveApproved.${pluginId}`, pluginId, "read save approval") === "true";
  }

  function rememberSaveApproval(pluginId) {
    // Ask again on the next save if persistence is unavailable.
    writeStored(`zoidium.plugin.saveApproved.${pluginId}`, "true", pluginId, "persist save approval");
  }

  function persistEnabled(pluginId, enabled) {
    // Local plugins keep the choice next to their stored file.
    const local = manager.pluginStates.get(pluginId)?.local;
    if (local) {
      local.persist(enabled);
      return;
    }
    // Plugin state still applies for the current session.
    writeStored(storageKey(pluginId), String(enabled), pluginId, "persist enabled state");
  }

  // END manager body
  Object.assign(manager, { settleRegistryReady, updateDebugUsage, storageKey, isPersistedEnabled, isExplicitlyDisabled, shouldStartEnabled, isSaveApprovalRemembered, rememberSaveApproval, persistEnabled });
})();
