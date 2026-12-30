// Zoidium project-restore actions (split from project-restore.js).
// Snapshot creation, verification, restore and delete actions. Loads after
// project-restore-store.js, project-restore-snapshots.js and
// project-restore-toasts.js; the panel part resolves through the registry.
(function installProjectRestoreActions(global) {
  "use strict";

  var parts = global.__zoidiumRestoreParts || (global.__zoidiumRestoreParts = {});
  if (parts.actions) return;
  var store = parts.store;
  var snapshots = parts.snapshots;
  var toasts = parts.toasts;
  if (!store || !snapshots || !toasts) {
    throw new Error("[Zoidium] project-restore-store.js, project-restore-snapshots.js and project-restore-toasts.js must load before project-restore-actions.js.");
  }
  var state = store.state;
  var openDatabase = store.openDatabase;
  var loadAssets = store.loadAssets;
  var listSnapshots = store.listSnapshots;
  var getSnapshot = store.getSnapshot;
  var saveSnapshot = store.saveSnapshot;
  var deleteSnapshot = store.deleteSnapshot;
  var deleteAllSnapshots = store.deleteAllSnapshots;
  var pruneAutomaticSnapshots = store.pruneAutomaticSnapshots;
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

  var PZ = global.PZ;
  var editor = global.CM;
  var projectFiles = PZ && PZ.zoidium && PZ.zoidium.projectFiles;
  var AUTOMATIC_HEAP_LIMIT = 0.72;

  function currentBackupKey() {
    var project = editor.project;
    var assets = project && project.assets && project.assets.list;
    return {
      project: project || null,
      revision: projectFiles.getProjectRevision(editor),
      name: projectFiles.getProjectName(editor),
      assetCount: assets && typeof assets === "object" ? Object.keys(assets).length : 0,
    };
  }

  // The in-memory key alone is not proof that a point covers the project:
  // deleting or replacing the newest point must invalidate it, or Open would
  // replace a dirty project without building a new one. The key therefore
  // names the record that covered it and keeps the identity of the bytes that
  // saveSnapshot verified before it committed the record. A record is only
  // trusted while the stored entry still exists with that identity.
  function backupSignature(record) {
    var integrity = (record && record.integrity) || {};
    return [
      Number(integrity.size) || 0,
      String(integrity.sha256 || ""),
      String((record && record.fingerprint) || ""),
    ].join("|");
  }

  function knownBackupRecord(recordId) {
    var records = state.snapshots || [];
    for (var index = 0; index < records.length; index += 1) {
      if (records[index] && String(records[index].id) === String(recordId)) return records[index];
    }
    return null;
  }

  // The record the newest point is stored under, as a string, or null.
  function newestBackupRecordId() {
    var newest = state.snapshots && state.snapshots[0];
    return newest && newest.id ? String(newest.id) : null;
  }

  function forgetBackupRecord(recordId) {
    if (!recordId) return;
    if (state.lastBackup && state.lastBackup.recordId === String(recordId)) state.lastBackup = null;
  }

  // Cheap, synchronous version: the key and the newest known record must still
  // describe the same content. Callers that can await use the stored-record
  // check below instead.
  function unchangedSinceLastBackup() {
    var last = state.lastBackup;
    if (!last || !last.recordId) return false;
    var current = currentBackupKey();
    if (
      last.project !== current.project ||
      last.revision !== current.revision ||
      last.name !== current.name ||
      last.assetCount !== current.assetCount
    ) {
      return false;
    }
    var record = knownBackupRecord(last.recordId);
    if (!record || backupSignature(record) !== last.signature) {
      state.lastBackup = null;
      return false;
    }
    return true;
  }

  // Authoritative version: reads the record back from storage, so a point that
  // another delete or another tab removed can never suppress a needed backup.
  async function backedUpRecordVerified() {
    if (!unchangedSinceLastBackup()) return false;
    var last = state.lastBackup;
    var stored = null;
    try {
      stored = await getSnapshot(last.recordId);
    } catch (_error) {
      return false;
    }
    if (!stored || backupSignature(stored) !== last.signature) {
      state.lastBackup = null;
      return false;
    }
    return true;
  }

  function automaticBackupMemoryAvailable() {
    var memory = global.performance && global.performance.memory;
    if (!memory) return true;
    var used = Number(memory.usedJSHeapSize);
    var limit = Number(memory.jsHeapSizeLimit);
    if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return true;
    return used / limit < AUTOMATIC_HEAP_LIMIT;
  }

  function runWhenIdle(task) {
    if (typeof global.requestIdleCallback === "function") {
      global.requestIdleCallback(task, { timeout: 30000 });
    } else {
      global.setTimeout(task, 0);
    }
  }

  function requestAutomaticBackup() {
    if (state.snapshotPromise || state.backupQueued) return;
    if (state.projectLoadInProgress) {
      state.pendingAutomaticBackup = true;
      return;
    }
    state.backupQueued = true;
    runWhenIdle(function () {
      state.backupQueued = false;
      if (state.projectLoadInProgress) {
        state.pendingAutomaticBackup = true;
        return;
      }
      // Failures already surface through the snapshot toast; this only avoids
      // an unhandled rejection on a fire-and-forget backup.
      createSnapshot(false, true).catch(function () {});
    });
  }

  function createSnapshot(showResult, automatic, options) {
    var reuse = Boolean(options && options.reuse);
    var isAutomatic = automatic !== false;
    // A pre-replace point may be requested for a project that is replaced
    // while the point is still pending. Pending work stays pinned to the
    // project it started for and is dropped once that project is gone.
    var pinned = options && options.project ? options.project : null;
    function projectGone() {
      return Boolean(pinned) && editor.project !== pinned;
    }
    if (state.snapshotPromise) {
      // A pre-replace request joins the build that is already running instead
      // of queueing a second one behind it. It reports "nothing new" only when
      // the running point covers the current content; an edit made after that
      // point started still gets its own point.
      if (!isAutomatic && reuse) {
        var joinRunning = function () {
          if (projectGone()) return null;
          if (unchangedSinceLastBackup()) return null;
          return createSnapshot(showResult, false, options);
        };
        return state.snapshotPromise.then(joinRunning, joinRunning);
      }
      // A manual request must not inherit the metadata and result UI of an
      // automatic snapshot already in flight. Queue one manual point behind
      // it; repeated clicks still join the same queued operation.
      if (!isAutomatic && state.snapshotAutomatic !== false) {
        if (!state.manualSnapshotPromise) {
          state.manualSnapshotRequest = { showResult: showResult, options: options };
          state.manualSnapshotPromise = state.snapshotPromise
            // A queued manual point must wait out the in-flight failure first.
            .catch(function () {})
            .then(function () {
              var request = state.manualSnapshotRequest;
              return createSnapshot(request.showResult, false, request.options);
            })
            .finally(function () {
              state.manualSnapshotPromise = null;
              state.manualSnapshotRequest = null;
            });
        } else {
          // An explicit Backup now upgrades a queued pre-replace request.
          state.manualSnapshotRequest = { showResult: showResult, options: options };
        }
        return state.manualSnapshotPromise;
      }
      return state.snapshotPromise;
    }

    var archiveResult = null;
    var supersededAutomatic = false;
    // Captured before serialization starts: an edit made while the archive is
    // being built must still count as a change for the next automatic check.
    var startKey = currentBackupKey();
    state.snapshotAutomatic = isAutomatic || reuse;
    var buildSnapshot = (async function () {
      // refreshSnapshots normally completes before this runs, but loading here
      // also covers a very fast startup timer or a delayed IndexedDB response.
      if (reuse || !state.snapshots.length) state.snapshots = await listSnapshots();
      // The project this build started for was replaced while it waited for
      // storage. Stop: the replacement must not get an archive of its own.
      if (projectGone()) return null;
      if (isAutomatic && await backedUpRecordVerified()) return null;
      // A backup that cannot improve the last point only adds serialization
      // and GC pressure. Defer automatic work while the heap is already under
      // pressure; a manual "Backup now" remains available.
      if (isAutomatic && !automaticBackupMemoryAvailable()) return null;
      // New restore points are one validated archive in one atomic record.
      // Split records from previous builds remain readable.
      await openDatabase();
      // The archive builder validates the project data first and only builds
      // the TAR when the content differs from the newest restore point.
      archiveResult = await projectFiles.createArchive(editor, {
        omitUnreadable: true,
        shouldSkip: function (fingerprint) {
          return (isAutomatic || reuse) && matchesSnapshot(state.snapshots[0] || null, fingerprint);
        },
      });
      if (archiveResult.skipped) {
        // The skip check compared the content with the newest stored point, so
        // that record is the one covering this content now. Its signature is
        // read from the stored entry, which the comparison already verified.
        var skippedRecord = knownBackupRecord(newestBackupRecordId());
        state.lastBackup = {
          ...startKey,
          recordId: newestBackupRecordId(),
          signature: skippedRecord ? backupSignature(skippedRecord) : null,
        };
        if (showResult) {
          showToast({ title: "No changes.", message: "Restore point not created." });
        }
        return null;
      }
      var record = {
        id: String(Date.now()) + "-" + Math.random().toString(36).slice(2),
        createdAt: Date.now(),
        projectName: archiveResult.projectName,
        size: archiveResult.blob.size,
        assetCount: archiveResult.assetCount,
        blob: archiveResult.blob,
        fingerprint: archiveResult.fingerprint,
        // Pre-replace points use retention. Only an explicit Backup now is
        // permanent; existing records are never reclassified.
        automatic: isAutomatic || reuse,
        owner: store.sessionId,
      };
      await saveSnapshot(record, undefined, { independent: reuse });
      var unreadableNames = (archiveResult.unreadableAssetNames || []).join(", ");
      var newlyUnreadable = unreadableNames && unreadableNames !== state.unreadableNames;
      state.unreadableNames = unreadableNames;
      if (newlyUnreadable) {
        var unreadableCount = archiveResult.unreadableAssetNames.length;
        showToast({
          title: unreadableCount === 1
            ? "Restore point saved without an unreadable file"
            : "Restore point saved without unreadable files",
          message: unreadableNames + (unreadableCount === 1
            ? " could not be read and was left out. Locate it in Assets to include it again."
            : " could not be read and were left out. Locate them in Assets to include them again."),
        });
      }
      state.lastBackup = {
        ...startKey,
        recordId: String(record.id),
        signature: backupSignature(record),
      };
      // Manual points are not counted toward the automatic retention limits,
      // but creating one still triggers cleanup of old automatic points.
      state.snapshots = await pruneAutomaticSnapshots({ ifAvailable: reuse });
      parts.panel.renderSnapshots();
      if (showResult) {
        showToast({ title: "Saved.", message: "Restore point created." });
      }
      return record;
    })();
    // No outer deadline: each step inside is bounded by its size, and an
    // outer one would let a second build start while this one still runs.
    state.snapshotPromise = buildSnapshot
      .catch(function (error) {
        var now = currentBackupKey();
        var changed = now.project !== startKey.project || now.revision !== startKey.revision || now.name !== startKey.name;
        // Archive validation deliberately rejects an obsolete project image.
        // Background work can be superseded by an edit/load; retain the last
        // verified point and retry later. Manual saves and real failures report.
        if (changed && error && /^The project changed while the archive was built\./.test(error.message || "")) {
          if (isAutomatic) {
            supersededAutomatic = true;
            return null;
          }
          // A pinned pre-replace point whose project was replaced has nothing
          // left to protect; the replacement reports the change itself.
          if (pinned) return null;
        }
        var download = null;
        if (archiveResult && archiveResult.blob) {
          download = function () {
            return projectFiles.triggerDownload(
              archiveResult.blob,
              projectFiles.fileNameForProject(archiveResult.projectName),
            );
          };
        }
        showProjectError({
          message: error && error.message ? error.message : "Could not create a restore point.",
          retry: function () {
            return createSnapshot(true, isAutomatic, options);
          },
          download: download,
        });
        throw error;
      })
      .finally(function () {
        state.snapshotPromise = null;
        state.snapshotAutomatic = null;
        if (supersededAutomatic && state.backupIntervalMs && !state.startupTimer) {
          state.startupTimer = global.setTimeout(function () {
            state.startupTimer = null;
            requestAutomaticBackup();
          }, 2500);
        }
      });
    return state.snapshotPromise;
  }

  async function findLatestValidSnapshot() {
    var records = await listSnapshots();
    for (var index = 0; index < records.length; index += 1) {
      var record = records[index];
      if (!record) continue;
      try { await store.verifySnapshot(record); }
      catch (_error) { continue; }
      if (record.blob) {
        if (isStaleFileReference(record.blob)) continue;
        try {
          await projectFiles.openValidatedArchive(record.blob, "restore");
          return record;
        } catch (_error) {
          // Keep looking for an older point that can still be read.
        }
      } else if (record.projectBlob && record.assetRefs) {
        try {
          var assets = await loadAssets(record.assetRefs);
          await restorePointToArchive(record, assets);
          return record;
        } catch (_splitError) {
          // Keep looking for an older point that can still be read.
        }
      }
    }
    return null;
  }

  async function recoverFromLatestBackup() {
    var record = await findLatestValidSnapshot();
    if (!record) {
      showProjectError({
        message: "No valid restore point is available to recover from.",
        retry: null,
        download: null,
      });
      return;
    }
    return restoreSnapshot(record);
  }

  // A click that a running project operation ignores must say what it is
  // waiting for instead of doing nothing visible.
  function runningProjectOperation() {
    var progress = editor._zoidiumTransitionProgress;
    return (progress && progress.title) || editor._zoidiumTransitionLabel || "A project operation";
  }

  function notifyProjectBusy(action) {
    showToast({
      title: "Already working",
      message: runningProjectOperation() + " is still running. Wait for it to finish, then " + action + ".",
    });
  }

  async function restoreSnapshot(snapshot) {
    if (!snapshot) return;
    if (snapshot.blob && isStaleFileReference(snapshot.blob)) {
      showProjectError({
        message: STALE_SNAPSHOT_MESSAGE,
        retry: null,
        download: null,
      });
      return;
    }
    if (projectFiles.refuseDuringExport(editor)) return;
    if (state.restoring || editor._zoidiumTransitionPromise) {
      notifyProjectBusy("restore a project");
      return;
    }
    if (!editor.confirmIfDirty()) return;
    state.restoring = true;
    editor._zoidiumTransitionLabel = "Restoring a project";
    var releaseTransition;
    editor._zoidiumTransitionPromise = new Promise(function (resolve) { releaseTransition = resolve; });

    try {
      var record = await loadSnapshotForAction(snapshot);
      var archive = null;
      if (record.blob) {
        if (isStaleFileReference(record.blob)) {
          throw new Error(STALE_SNAPSHOT_MESSAGE);
        }
        archive = await projectFiles.openValidatedArchive(record.blob, "restore");
      } else {
        var assets = await loadAssets(record.assetRefs);
        archive = await restorePointToArchive(record, assets);
      }
      var expected = await projectFiles.backupBeforeReplace(editor, "restoring a project");
      var restoredProject = await editor.loadProject(archive);
      projectFiles.assertProjectUnchanged(editor, expected);
      editor.project = restoredProject;
      editor._zoidiumSaveFileHandle = null;
      editor._zoidiumSaveFileName = null;
      global.dispatchEvent(new CustomEvent("zoidium:project-changed", {
        detail: { editor: editor, reason: "restore" },
      }));
      projectFiles.setProjectName(
        editor,
        projectFiles.displayNameForUi(record.projectName || "project"),
      );
      if (restoredProject.ui) restoredProject.ui.dirty = true;
      showToast({ title: "Restored.", message: snapshotDisplayName(record) });
    } catch (error) {
      if (!(error && error.zoidiumCancelled)) {
        showProjectError({
          message: error && error.message ? error.message : "Could not restore the project.",
          retry: function () {
            return restoreSnapshot(snapshot);
          },
          download: function () {
            return downloadSnapshot(snapshot);
          },
          recoverable: projectFiles.isProjectDataError(error),
        });
      }
    } finally {
      state.restoring = false;
      editor._zoidiumTransitionLabel = null;
      releaseTransition();
      editor._zoidiumTransitionPromise = null;
    }
  }

  async function removeSnapshot(snapshot) {
    if (!snapshot) return;
    var approved = await global.ZoidiumUI.confirm({
      title: "Delete restore point",
      message: "Delete this restore point?",
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      danger: true,
    });
    if (!approved) return;
    try {
      await deleteSnapshot(snapshot.id);
      forgetBackupRecord(snapshot.id);
      state.snapshots = state.snapshots.filter(function (item) {
        return item.id !== snapshot.id;
      });
      parts.panel.renderSnapshots();
    } catch (error) {
      showProjectError({
        message: error && error.message ? error.message : "Could not delete the restore point.",
        retry: function () {
          return removeSnapshot(snapshot);
        },
        download: function () {
          return downloadSnapshot(snapshot);
        },
      });
    }
  }

  async function removeAllSnapshots() {
    if (!state.snapshots.length) return;
    var approved = await global.ZoidiumUI.confirm({
      title: "Delete all restore points",
      message: "Delete all restore points?",
      confirmLabel: "Delete all",
      cancelLabel: "Cancel",
      danger: true,
    });
    if (!approved) return;
    var confirmed = await global.ZoidiumUI.confirm({
      title: "Delete all restore points",
      message: "This will permanently remove every restore point. Continue?",
      confirmLabel: "Delete everything",
      cancelLabel: "Cancel",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await deleteAllSnapshots();
      state.lastBackup = null;
      state.snapshots = [];
      parts.panel.renderSnapshots();
      showToast({ title: "Deleted.", message: "All restore points deleted." });
    } catch (error) {
      showProjectError({
        message: error && error.message ? error.message : "Could not delete the restore points.",
        retry: function () {
          return removeAllSnapshots();
        },
        download: null,
      });
    }
  }

  parts.actions = {
    currentBackupKey: currentBackupKey,
    unchangedSinceLastBackup: unchangedSinceLastBackup,
    backedUpRecordVerified: backedUpRecordVerified,
    requestAutomaticBackup: requestAutomaticBackup,
    createSnapshot: createSnapshot,
    findLatestValidSnapshot: findLatestValidSnapshot,
    recoverFromLatestBackup: recoverFromLatestBackup,
    restoreSnapshot: restoreSnapshot,
    removeSnapshot: removeSnapshot,
    removeAllSnapshots: removeAllSnapshots,
  };
  if (typeof module === "object" && module.exports) module.exports = parts.actions;
})(window);
