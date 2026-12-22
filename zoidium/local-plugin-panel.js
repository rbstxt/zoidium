// Developer Mode section of the Plugins page: the opt-in switch, the risk
// warning, and the cards of the plugins that the user loaded from this device.
(function () {
  "use strict";
  const manager = window.ZoidiumPluginManagerInternals;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function addButton(parent, label, onClick) {
    const button = element("button", "zoidium-local-button", label);
    button.type = "button";
    button.addEventListener("click", onClick);
    parent.appendChild(button);
    return button;
  }

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  // What the shared plugin card shows for a stored file.
  function describe(record) {
    const kind = record.format === "script" ? "Script" : "Bundle";
    const version = record.version ? `Version ${record.version}` : "";
    return {
      id: record.id,
      name: record.name,
      author: record.author,
      version: record.version,
      description: record.description || (record.format === "script" ? "Standalone script loaded from this device." : "Plugin bundle loaded from this device."),
      tagline: [kind, version, record.author, formatSize(record.size)].filter(Boolean).join(" · "),
      credits: `File: ${record.fileName} · Loaded: ${new Date(record.importedAt).toLocaleString("en")}`,
      zoidiumOnly: true,
    };
  }

  function createSection() {
    const section = element("details", "zoidium-plugin-category zoidium-local-section");
    const summary = element("summary", "noselect");
    const heading = element("span", "zoidium-plugin-category-heading");
    heading.appendChild(element("span", "zoidium-plugin-category-name", "Developer Mode"));
    const count = element("span", "zoidium-plugin-category-count");
    heading.appendChild(count);
    const toggleBox = element("span", "zoidium-plugin-category-switch");
    const label = element("label", "zoidium-plugin-switch");
    label.title = "Toggle Developer Mode";
    const toggle = element("input");
    toggle.type = "checkbox";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", "Enable Developer Mode");
    const track = element("span", "zoidium-plugin-track");
    track.setAttribute("aria-hidden", "true");
    label.appendChild(toggle);
    label.appendChild(track);
    toggleBox.appendChild(label);
    // The switch sits inside <summary>; keep clicks from folding the section.
    toggleBox.addEventListener("click", (event) => event.stopPropagation());
    summary.appendChild(heading);
    summary.appendChild(toggleBox);

    const warning = element("div", "zoidium-plugin-category-description zoidium-local-warning", manager.LOCAL_PLUGIN_RISK_WARNING);
    warning.dataset.tone = "warning";
    warning.setAttribute("role", "note");
    const content = element("div", "zp-detail-content");
    const actions = element("div", "zoidium-local-actions");
    const status = element("p", "zoidium-plugin-meta zoidium-local-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const input = element("input");
    input.type = "file";
    input.accept = ".json,.js,application/json,text/javascript";
    input.hidden = true;
    input.setAttribute("aria-label", "Choose a local plugin file");
    content.appendChild(actions);
    content.appendChild(input);
    content.appendChild(status);
    const list = element("div", "zoidium-plugin-category-list");
    for (const child of [summary, warning, content, list]) section.appendChild(child);
    return { section, toggle, count, actions, status, input, list };
  }

  async function mountLocalPlugins(panel, registry) {
    const ui = createSection();
    let controller;
    let busy = false;

    function render() {
      const { entries, safeMode } = controller;
      const on = controller.developerMode();
      ui.toggle.checked = on;
      ui.toggle.disabled = busy;
      ui.count.textContent = !on ? "Off" : safeMode ? "Safe mode" : "On";
      importButton.disabled = busy || !on;
      for (const entry of entries.values()) {
        for (const button of entry.buttons) button.disabled = busy;
      }
    }

    function defaultStatus() {
      const failure = controller.storageFailure();
      if (controller.safeMode) return "Safe mode is on. No local plugin runs. Disable or remove a broken plugin here, then open Zoidium without the safe mode option.";
      if (!controller.developerMode()) {
        return controller.entries.size > 0 ? "Developer Mode is off. Local plugins are kept on this device but do not run." : "";
      }
      if (failure) return `Local plugins last only until this page closes, because browser storage is unavailable. (${failure.message})`;
      return controller.entries.size > 0 ? "" : "No local plugins. Load a plugin bundle (.json) or a script (.js).";
    }

    // One action at a time: a replacement and a switch must not interleave.
    async function run(action) {
      if (busy) {
        render();
        for (const entry of controller.entries.values()) syncToggle(entry);
        return;
      }
      busy = true;
      ui.status.textContent = "Working…";
      render();
      let message = "";
      try {
        message = await action();
      } catch (error) {
        message = error?.message || String(error);
        console.warn("[Zoidium] local plugin action failed:", error);
      } finally {
        busy = false;
        ui.status.textContent = message || defaultStatus();
        render();
        for (const entry of controller.entries.values()) syncToggle(entry);
      }
    }

    function syncToggle(entry) {
      const { toggle, card } = entry.state;
      if (controller.running()) {
        // A failed plugin keeps its stored choice, but its switch shows that
        // it does not run. Project use locks the switch of a running plugin.
        toggle.checked = card.dataset.phase ? card.dataset.phase === "enabled" : entry.record.enabled;
        return;
      }
      const running = manager.pluginIsEnabled(entry.state);
      toggle.checked = running || (controller.safeMode && entry.record.enabled);
      toggle.disabled = !controller.safeMode || !controller.developerMode();
    }

    // The File System Access API keeps a handle, so the author can reload a
    // changed file without another file dialog. Not offered in the desktop app.
    const canKeepHandle = typeof window.showOpenFilePicker === "function" && !window.ZoidiumDesktopCommunity;
    let onPicked = null;
    ui.input.addEventListener("change", () => {
      const file = ui.input.files?.[0];
      if (file && onPicked) onPicked(file, null);
    });
    async function chooseFile(use) {
      if (busy) return;
      const picked = (file, handle) => void run(() => use(file, handle));
      if (canKeepHandle) {
        try {
          const [handle] = await window.showOpenFilePicker({ types: [{
            description: "Zoidium plugin", accept: { "application/json": [".json"], "text/javascript": [".js"] },
          }] });
          picked(await handle.getFile(), handle);
          return;
        } catch (error) {
          if (error?.name === "AbortError") return;
          console.warn("[Zoidium] the file picker failed; using a file input instead:", error);
        }
      }
      onPicked = picked;
      ui.input.value = "";
      ui.input.click();
    }

    const view = {
      mount(entry) {
        const card = manager.createPluginCard(describe(entry.record), (enabled) => {
          void run(() => controller.setEnabled(entry, enabled));
        });
        const previous = entry.card;
        entry.card = card;
        entry.state = manager.pluginStates.get(entry.record.id);
        card.dataset.localPlugin = entry.record.format;
        entry.noteRow = element("div", "zoidium-local-note");
        entry.noteRow.hidden = true;
        entry.noteRow.setAttribute("role", "status");
        const actions = element("div", "zoidium-local-actions");
        entry.buttons = [];
        if (entry.record.handle) {
          entry.buttons.push(addButton(actions, "Reload from disk", () => void run(() => controller.reloadFromDisk(entry))));
        }
        entry.buttons.push(
          addButton(actions, "Replace file", () => void chooseFile((file, handle) => controller.replaceFile(entry, file, handle))),
          addButton(actions, "Remove", () => void run(async () => {
            const approved = await window.ZoidiumUI.confirm({
              title: `Remove "${entry.record.name}"?`,
              message: "This deletes the copy that Zoidium keeps on this device. The original file stays where it is.",
              confirmLabel: "Remove", cancelLabel: "Cancel", danger: true,
            });
            return approved ? controller.remove(entry) : "";
          })));
        card.querySelector(".zp-detail-content").appendChild(actions);
        card.appendChild(entry.noteRow);
        if (previous) {
          // Keep an open card open while its author reloads the file.
          card.querySelector(".zp-detail-body").open = previous.querySelector(".zp-detail-body").open;
          ui.list.insertBefore(card, previous);
          previous.remove();
        } else {
          ui.list.appendChild(card);
        }
        syncToggle(entry);
      },
      unmount(entry) {
        entry.card.remove();
      },
      note(entry, text) {
        entry.noteRow.textContent = text;
        entry.noteRow.hidden = !text;
      },
      changed() {
        ui.status.textContent = defaultStatus();
        render();
      },
    };

    controller = manager.createLocalPluginController({
      store: window.ZoidiumLocalPluginStore.createStore(),
      builtInIds: registry.plugins.map((plugin) => plugin.id),
      view,
    });
    manager.localPlugins = controller;
    const importButton = addButton(ui.actions, "Load plugin file", () => void chooseFile((file, handle) => controller.importFile(file, handle)));
    ui.toggle.addEventListener("change", () => {
      const enabled = ui.toggle.checked;
      void run(async () => {
        const message = await controller.setDeveloperMode(enabled);
        if (controller.developerMode()) {
          ui.section.open = true;
          importButton.scrollIntoView({ block: "nearest" });
        }
        return message;
      });
    });
    ui.section.open = controller.developerMode() || controller.safeMode;
    panel.appendChild(ui.section);
    view.changed();
    await run(async () => {
      await controller.initialize();
      return "";
    });
  }

  Object.assign(manager, { mountLocalPlugins });
})();
