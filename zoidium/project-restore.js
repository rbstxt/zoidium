(function installProjectRestore(global) {
  "use strict";

  // In the browser the four part files above load first as classic scripts
  // (see zoidium/runtime-config.js) and share their exports through this
  // registry. Node tests load them with require.
  var parts = global.__zoidiumRestoreParts || (global.__zoidiumRestoreParts = {});
  if (typeof module === "object" && module.exports) {
    parts.store = require("./project-restore-store.js");
    parts.snapshots = require("./project-restore-snapshots.js");
    parts.toasts = require("./project-restore-toasts.js");
    parts.actions = require("./project-restore-actions.js");
    global.__zoidiumRestoreParts = parts;
  }
  var store = parts.store;
  var snapshots = parts.snapshots;
  var toasts = parts.toasts;
  var actions = parts.actions;
  if (!store || !snapshots || !toasts || !actions) {
    throw new Error("[Zoidium] project-restore-store.js, project-restore-snapshots.js, project-restore-toasts.js and project-restore-actions.js must load before project-restore.js.");
  }
  var state = store.state;
  var BACKUP_INTERVAL_MS = store.BACKUP_INTERVAL_MS;
  var openDatabase = store.openDatabase;
  var loadAssets = store.loadAssets;
  var listSnapshots = store.listSnapshots;
  var getSnapshot = store.getSnapshot;
  var saveSnapshot = store.saveSnapshot;
  var deleteSnapshot = store.deleteSnapshot;
  var deleteAllSnapshots = store.deleteAllSnapshots;
  var pruneAutomaticSnapshots = store.pruneAutomaticSnapshots;
  var formatBytes = snapshots.formatBytes;
  var formatSnapshotTime = snapshots.formatSnapshotTime;
  var snapshotFilename = snapshots.snapshotFilename;
  var snapshotDisplayName = snapshots.snapshotDisplayName;
  var isStaleFileReference = snapshots.isStaleFileReference;
  var STALE_SNAPSHOT_MESSAGE = snapshots.STALE_SNAPSHOT_MESSAGE;
  var matchesSnapshot = snapshots.matchesSnapshot;
  var loadSnapshotForAction = snapshots.loadSnapshotForAction;
  var restorePointToArchive = snapshots.restorePointToArchive;
  var downloadSnapshot = snapshots.downloadSnapshot;
  var showToast = toasts.showToast;
  var showProjectError = toasts.showProjectError;
  var requestAutomaticBackup = actions.requestAutomaticBackup;
  var createSnapshot = actions.createSnapshot;
  var restoreSnapshot = actions.restoreSnapshot;
  var removeSnapshot = actions.removeSnapshot;
  var removeAllSnapshots = actions.removeAllSnapshots;
  var recoverFromLatestBackup = actions.recoverFromLatestBackup;
  var unchangedSinceLastBackup = actions.unchangedSinceLastBackup;
  var backedUpRecordVerified = actions.backedUpRecordVerified;

  var PZ = global.PZ;
  var editor = global.CM;
  var projectFiles = PZ && PZ.zoidium && PZ.zoidium.projectFiles;
  if (!PZ || !editor || !projectFiles) return;

  var BACKUP_INTERVAL_STORAGE_KEY = "zoidium.restore.interval";
  var BACKUP_INTERVAL_OPTIONS = [
    { value: 1 * 60 * 1000, label: "1 minute" },
    { value: 5 * 60 * 1000, label: "5 minutes" },
    { value: 10 * 60 * 1000, label: "10 minutes" },
    { value: 15 * 60 * 1000, label: "15 minutes" },
    { value: 30 * 60 * 1000, label: "30 minutes" },
    { value: 60 * 60 * 1000, label: "1 hour" },
    { value: 0, label: "Never" },
  ];

  function isBackupInterval(value) {
    return BACKUP_INTERVAL_OPTIONS.some(function (option) {
      return option.value === value;
    });
  }

  function readBackupInterval() {
    try {
      var stored = global.localStorage.getItem(BACKUP_INTERVAL_STORAGE_KEY);
      var value = stored === null ? NaN : Number(stored);
      return isBackupInterval(value) ? value : BACKUP_INTERVAL_MS;
    } catch (_error) {
      // Storage may be blocked; the default interval still backs up.
      return BACKUP_INTERVAL_MS;
    }
  }

  function writeBackupInterval(value) {
    try {
      global.localStorage.setItem(BACKUP_INTERVAL_STORAGE_KEY, String(value));
    } catch (_error) {
      // A private browsing context may make localStorage unavailable.
    }
  }

  function backupIntervalLabel(value) {
    var option = BACKUP_INTERVAL_OPTIONS.find(function (item) {
      return item.value === value;
    });
    return option ? option.label : "5 minutes";
  }

  function createButton(iconName, title, className) {
    var button = global.ZoidiumUI.createButton({
      title: title,
      icon: iconName,
      className: className || "zoidium-restore-action",
      onClick: null,
    });
    return button;
  }

  function scheduleBackups(includeStartup) {
    if (state.startupTimer) {
      global.clearTimeout(state.startupTimer);
      state.startupTimer = null;
    }
    if (state.backupTimer) {
      global.clearInterval(state.backupTimer);
      state.backupTimer = null;
    }
    if (!state.backupIntervalMs) return;

    if (includeStartup) {
      state.startupTimer = global.setTimeout(function () {
        state.startupTimer = null;
        requestAutomaticBackup();
      }, 2500);
    }
    state.backupTimer = global.setInterval(requestAutomaticBackup, state.backupIntervalMs);
  }

  function createPanel() {
    var panel = global.document.createElement("section");
    panel.className = "editorpanel zoidium-restore-panel";
    panel.setAttribute("aria-label", "Restore points");
    panel.tabIndex = 0;
    panel.style.display = "none";
    // Page headers share one builder so Restore and Plugins render the
    // same CM3 proprow/proptitle chrome. ZoidiumUI always loads before
    // this file (see postInitScripts in zoidium/runtime-config.js).
    var header = global.ZoidiumUI.createPageHeader("Restore");
    header.classList.add("zoidium-restore-header");
    var headerLabel = header.querySelector(".proplabel");
    if (headerLabel) headerLabel.classList.add("zoidium-restore-title");
    panel.appendChild(header);
    // Static markup only: insertAdjacentHTML keeps the header nodes and
    // listeners above intact instead of re-serializing the panel.
    panel.insertAdjacentHTML(
      "beforeend",
      '<div class="zoidium-restore-note">' +
      '<label class="zoidium-backup-setting">' +
      '<span>Automatic backup interval</span>' +
      '<select class="pz-inputbox zoidium-backup-interval" aria-label="Automatic backup interval"></select>' +
      '</label>' +
      '</div>' +
      '<div class="zoidium-restore-warning">' +
      'Restore is designed to prevent project data loss caused by unexpected crashes and is not intended as a location for permanent file storage. ' +
      'It may be easily lost over time, during computer cleanup, or through other actions.' +
      '</div>' +
      '<div class="zoidium-restore-backup-control">' +
      '</div>' +
      '<div class="zoidium-restore-section-title noselect">RESTORE POINTS</div>' +
      '<div class="zoidium-restore-list" role="list"></div>' +
      '<div class="zoidium-restore-delete-footer">' +
      '</div>'
    );
    var intervalSelect = panel.querySelector(".zoidium-backup-interval");
    BACKUP_INTERVAL_OPTIONS.forEach(function (option) {
      var element = global.document.createElement("option");
      element.value = String(option.value);
      element.textContent = option.label;
      intervalSelect.appendChild(element);
    });
    intervalSelect.value = String(state.backupIntervalMs);
    intervalSelect.addEventListener("change", function () {
      var value = Number(intervalSelect.value);
      if (!isBackupInterval(value)) return;
      state.backupIntervalMs = value;
      writeBackupInterval(value);
      scheduleBackups(false);
      showToast({
        title: "Saved.",
        message: value ? "Automatic backup: " + backupIntervalLabel(value) + "." : "Automatic backup disabled.",
      });
    });
    state.intervalSelect = intervalSelect;
    // Panel buttons share the CM3 chrome builder; the panel CSS keeps the
    // full-width layout the raw buttons had.
    var backupNow = global.ZoidiumUI.createButton({
      title: "Backup now",
      className: "zoidium-backup-now",
      onClick: function () {
        // Failures already surface through the snapshot toast; this only
        // avoids an unhandled rejection on a fire-and-forget click.
        createSnapshot(true, false).catch(function () {});
      },
    });
    panel.querySelector(".zoidium-restore-backup-control").appendChild(backupNow);
    state.deleteAllButton = global.ZoidiumUI.createButton({
      title: "Delete all",
      className: "zoidium-delete-all",
      onClick: function () {
        removeAllSnapshots();
      },
    });
    panel.querySelector(".zoidium-restore-delete-footer").appendChild(state.deleteAllButton);
    state.panel = panel;
    state.list = panel.querySelector(".zoidium-restore-list");
    return panel;
  }

  function renderListError(error) {
    if (!state.list) return;
    if (state.deleteAllButton) state.deleteAllButton.disabled = true;
    state.list.innerHTML = "";
    var message = global.document.createElement("div");
    message.className = "zoidium-restore-empty is-error";
    message.textContent = error && error.message
      ? error.message
      : "Restore-point storage is unavailable.";
    state.list.appendChild(message);
  }

  function renderSnapshots() {
    if (!state.list) return;
    // Restore points stay in storage while the hidden panel keeps no rows or
    // button listeners. Opening the tab rebuilds rows from the current list.
    if (panelVisibilityObserver && state.panel.style.display === "none") {
      state.list.innerHTML = "";
      return;
    }
    if (state.deleteAllButton) {
      state.deleteAllButton.disabled = state.snapshots.length === 0;
    }
    state.list.innerHTML = "";
    if (state.snapshots.length === 0) {
      var empty = global.ZoidiumUI.controls.note("No restore points yet.").element;
      empty.classList.add("zoidium-restore-empty");
      state.list.appendChild(empty);
      return;
    }

    state.snapshots.forEach(function (snapshot) {
      var entry = global.document.createElement("article");
      entry.className = "zoidium-restore-entry";
      entry.setAttribute("role", "listitem");

      var copy = global.document.createElement("div");
      copy.className = "zoidium-restore-copy";
      var name = global.document.createElement("div");
      name.className = "zoidium-restore-name";
      name.textContent = snapshotDisplayName(snapshot);
      name.title = name.textContent;
      var time = global.document.createElement("div");
      time.className = "zoidium-restore-meta";
      time.textContent = formatSnapshotTime(snapshot.createdAt);
      var stats = global.document.createElement("div");
      stats.className = "zoidium-restore-meta";
      var assetCount = Number(snapshot.assetCount) || 0;
      stats.textContent = formatBytes(snapshot.size) + ", " + assetCount +
        " asset" + (assetCount === 1 ? "" : "s");
      copy.appendChild(name);
      copy.appendChild(time);
      copy.appendChild(stats);

      var actions = global.document.createElement("div");
      actions.className = "zoidium-restore-actions";
      var restoreButton = createButton(
        "reset",
        "Restore " + snapshotDisplayName(snapshot),
      );
      restoreButton.addEventListener("click", function () {
        restoreSnapshot(snapshot);
      });
      var downloadButton = createButton(
        "download",
        "Download " + snapshotDisplayName(snapshot),
      );
      downloadButton.addEventListener("click", function () {
        downloadSnapshot(snapshot);
      });
      if (snapshot.blob && isStaleFileReference(snapshot.blob)) {
        entry.classList.add("is-unusable");
        stats.textContent = STALE_SNAPSHOT_MESSAGE;
        restoreButton.disabled = true;
        downloadButton.disabled = true;
      }
      var deleteButton = createButton(
        "delete",
        "Delete " + snapshotDisplayName(snapshot),
      );
      deleteButton.addEventListener("click", function () {
        removeSnapshot(snapshot);
      });
      actions.appendChild(restoreButton);
      actions.appendChild(downloadButton);
      actions.appendChild(deleteButton);
      entry.appendChild(copy);
      entry.appendChild(actions);
      state.list.appendChild(entry);
    });
  }

  async function refreshSnapshots() {
    try {
      state.snapshots = await listSnapshots();
      renderSnapshots();
    } catch (error) {
      renderListError(error);
    }
  }

  function installProjectLoadGuard() {
    if (!global.document || typeof global.document.addEventListener !== "function") return;
    global.document.addEventListener("zoidium:project-load-start", function () {
      state.projectLoadInProgress = true;
      state.pendingAutomaticBackup = true;
    });
    function onProjectLoadSettled() {
      state.projectLoadInProgress = false;
      if (state.pendingAutomaticBackup && state.backupIntervalMs) {
        state.pendingAutomaticBackup = false;
        requestAutomaticBackup();
      }
    }
    global.document.addEventListener("zoidium:project-load-complete", onProjectLoadSettled);
    global.document.addEventListener("zoidium:project-load-error", onProjectLoadSettled);
  }

  function createTab(panel) {
    // Elevator tab chrome lives in the shared UI kit, which always loads
    // before this file (see postInitScripts in zoidium/runtime-config.js).
    global.ZoidiumUI.createMenubarTab({
      title: "Restore",
      icon: "reset",
      panel: panel,
      tabClass: "zoidium-restore-tab",
      editor: editor,
    });
  }

  function findToolbar() {
    return global.document.querySelector("#controls .toolbarpanel") ||
      global.document.querySelector(".toolbarpanel");
  }

  function installProjectNameField() {
    var toolbar = findToolbar();
    if (!toolbar) return false;
    toolbar.classList.add("zoidium-project-toolbar");
    var field = toolbar.querySelector(".zoidium-project-name");

    if (!field) {
      field = global.document.createElement("label");
      field.className = "zoidium-project-name";
      field.title = "Project name";
      var input = global.document.createElement("input");
      input.type = "text";
      input.className = "pz-inputbox";
      input.name = "project-name";
      input.autocomplete = "off";
      input.spellcheck = false;
      input.maxLength = 120;
      input.setAttribute("aria-label", "Project name");
      input.value = projectFiles.displayNameForUi(projectFiles.getProjectName(editor));
      input.title = input.value;
      var nameEditProject = null;
      input.addEventListener("focus", function () { nameEditProject = editor.project; });
      input.addEventListener("input", function () {
        if (nameEditProject && nameEditProject !== editor.project) return;
        if (!nameEditProject) nameEditProject = editor.project;
        projectFiles.setRawProjectName(editor, input.value);
        input.title = input.value;
      });
      input.addEventListener("blur", function () {
        var currentName = projectFiles.getProjectName(editor);
        var displayName = projectFiles.displayNameForUi(currentName);
        if (nameEditProject === editor.project && input.value !== displayName) {
          currentName = projectFiles.setProjectName(editor, input.value);
        }
        nameEditProject = null;
        input.value = projectFiles.displayNameForUi(currentName);
        input.title = input.value;
      });
      input.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) {
          event.preventDefault();
          input.blur();
        }
        event.stopPropagation();
      });
      field.appendChild(input);
      toolbar.insertBefore(field, toolbar.firstElementChild);
    }

    var actions = toolbar.querySelector(".zoidium-project-actions");
    if (!actions) {
      actions = global.document.createElement("div");
      actions.className = "zoidium-project-actions";
    }
    if (field && toolbar.firstElementChild === field &&
        actions && toolbar.lastElementChild === actions) {
      // The field and actions are already in place, so later toolbar
      // mutations cost two queries and no DOM writes.
      return true;
    }
    Array.from(toolbar.children).forEach(function (child) {
      if (child !== field && child !== actions) actions.appendChild(child);
    });
    if (toolbar.firstElementChild !== field || toolbar.lastElementChild !== actions) {
      toolbar.appendChild(field);
      toolbar.appendChild(actions);
    }
    return true;
  }

  // The project-name listener is registered once and looks the input up at
  // event time, so toolbar rebuilds never stack duplicate listeners.
  global.addEventListener("zoidium:project-name-changed", function (event) {
    var detail = event.detail || {};
    if (detail.editor !== editor) return;
    var toolbar = findToolbar();
    var input = toolbar ? toolbar.querySelector(".zoidium-project-name input") : null;
    if (!input || global.document.activeElement === input) return;
    input.value = projectFiles.displayNameForUi(detail.name);
    input.title = input.value;
  });
  global.addEventListener("zoidium:project-saved", function (event) {
    var detail = event.detail || {};
    if (detail.editor !== editor) return;
    showToast({
      title: detail.delivery === "download" ? "Downloaded." : "Saved.",
      message:
        detail.delivery === "download"
          ? (detail.filename || "Project file downloaded.")
          : (detail.filename || "Project file updated."),
    });
  });
  global.addEventListener("zoidium:notification", function (event) {
    showToast(event.detail || {});
  });
  global.addEventListener("zoidium:project-error", function (event) {
    var detail = event.detail || {};
    if (detail.editor !== editor) return;
    showProjectError(detail);
  });

  // The field must reappear wherever CM3 or a layout change rebuilds or
  // re-parents the toolbar, so the whole document stays observed. Installed
  // fields short-circuit inside installProjectNameField, so steady-state
  // mutations cost two queries and no DOM writes.
  var toolbarTimer = global.setInterval(function () {
    if (installProjectNameField()) {
      global.clearInterval(toolbarTimer);
    }
  }, 100);
  var toolbarObserver = new MutationObserver(function () {
    installProjectNameField();
  });
  toolbarObserver.observe(global.document.body, { childList: true, subtree: true });
  if (installProjectNameField()) {
    global.clearInterval(toolbarTimer);
  }

  parts.panel = {
    renderSnapshots: renderSnapshots,
    recoverFromLatestBackup: recoverFromLatestBackup,
    createSnapshot: createSnapshot,
    // True when the newest known restore point still covers the current
    // project. This one does not read storage; isBackupVerified does.
    isCurrentProjectBackedUp: unchangedSinceLastBackup,
    isBackupVerified: backedUpRecordVerified,
  };
  global.addEventListener("zoidium:ready", function () {
    var manager = global.ZoidiumPluginManagerInternals;
    if (!manager) return;
    var approved = new WeakSet();
    global.document.addEventListener("change", function (event) {
      var toggle = event.target;
      if (approved.has(toggle)) { approved.delete(toggle); return; }
      var pluginState = Array.from(manager.pluginStates.values()).find(function (value) { return value.toggle === toggle; });
      var group = Array.from(manager.pluginGroups || []).find(function (value) { return value.toggle === toggle; });
      if ((!pluginState && !group) || toggle.checked || !editor.project) return;
      event.stopImmediatePropagation();
      toggle.checked = true;
      if (toggle._zoidiumBackupPending) return;
      toggle._zoidiumBackupPending = true;
      (async function () {
        if (editor._zoidiumTransitionPromise) throw new Error("A project operation is in progress. Retry disabling the plugin when it finishes.");
        await projectFiles.backupBeforeReplace(editor, "disabling plugins");
        toggle.checked = false;
        approved.add(toggle);
        toggle.dispatchEvent(new global.Event("change", { bubbles: true }));
      })().catch(function (error) {
        if (error && error.zoidiumCancelled) return;
        showProjectError({ message: error.message, retry: null, download: null });
      }).finally(function () { toggle._zoidiumBackupPending = false; });
    }, true);
  }, { once: true });
  var panel = createPanel();
  createTab(panel);
  var panelVisibilityObserver = global.MutationObserver ? new global.MutationObserver(function () {
    renderSnapshots();
  }) : null;
  panelVisibilityObserver?.observe(panel, { attributes: true, attributeFilter: ["style"] });
  state.backupIntervalMs = readBackupInterval();
  if (state.intervalSelect) state.intervalSelect.value = String(state.backupIntervalMs);
  installProjectLoadGuard();
  refreshSnapshots();
  scheduleBackups(true);

  global.addEventListener("beforeunload", function () {
    if (state.backupTimer) global.clearInterval(state.backupTimer);
    if (state.startupTimer) global.clearTimeout(state.startupTimer);
    toolbarObserver.disconnect();
    panelVisibilityObserver?.disconnect();
  });
})(window);

