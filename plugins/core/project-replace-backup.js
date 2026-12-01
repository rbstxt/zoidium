// Restore points for project replacement (Open, New, Restore, plugin
// disabling). A replacement must not wait on a point that would keep nothing,
// must not queue a second build behind a running one, and must not appear to
// hang while a large point is written. Loads after project-files-shared.js and
// before project-files.js (see the Core manifest).
(function installProjectReplaceBackup(global) {
  "use strict";

  var PZ = global.PZ;
  if (!PZ) return;
  PZ.zoidium = PZ.zoidium || {};
  if (PZ.zoidium.projectReplaceBackup) return;

  var FIRST_WAIT_MS = 8000;
  var NEXT_WAIT_MS = 20000;

  function settledWithin(promise, milliseconds) {
    var timer;
    return Promise.race([
      Promise.resolve(promise).then(function () { return true; }, function () { return true; }),
      new Promise(function (resolve) { timer = global.setTimeout(function () { resolve(false); }, milliseconds); }),
    ]).finally(function () { global.clearTimeout(timer); });
  }

  function restorePanel() {
    var parts = global.__zoidiumRestoreParts;
    return parts && parts.panel ? parts.panel : null;
  }

  // The wait is bounded by asking, never by aborting: a restore point that is
  // already being written may finish in the background.
  function waitForBackup(backup, reason) {
    var status = { settled: false };
    backup.then(function () { status.settled = true; }, function () { status.settled = true; });
    var wait = FIRST_WAIT_MS;
    async function waitOnce() {
      if (await settledWithin(backup, wait)) return true;
      var controller = null;
      try {
        if (typeof global.AbortController === "function") controller = new global.AbortController();
      } catch (_error) {
        controller = null;
      }
      // The question closes itself when the point finishes meanwhile.
      var close = function () {
        try { if (controller) controller.abort(); } catch (_error) { /* already closed */ }
      };
      backup.then(close, close);
      var proceed = false;
      if (global.ZoidiumUI && typeof global.ZoidiumUI.confirm === "function") {
        proceed = await global.ZoidiumUI.confirm({
          title: "Saving a restore point is taking longer than usual.",
          message: "The restore point for the current project is still being saved. " +
            "The backup finishes in the background either way.\n" +
            "Continue without a backup, or keep waiting before " + reason + "?",
          confirmLabel: "Continue without backup",
          cancelLabel: "Keep waiting",
          signal: controller ? controller.signal : undefined,
        });
      }
      if (status.settled) return true;
      if (proceed) return false;
      wait = NEXT_WAIT_MS;
      return waitOnce();
    }
    return waitOnce();
  }

  function create(deps) {
    function capture(editor) {
      return {
        project: editor.project,
        revision: deps.getProjectRevision(editor),
        name: deps.getProjectName(editor),
      };
    }

    function hasAssets(project) {
      var list = project && project.assets && project.assets.list;
      return Boolean(list && typeof list === "object" && Object.keys(list).length > 0);
    }

    // Nothing would be lost by replacing this project when it was never
    // edited, was saved or opened without later edits, or is already covered
    // by the newest restore point.
    function nothingToLose(editor) {
      var project = editor.project;
      if (!project) return true;
      if (deps.diskUnsaved(editor) === false) return true;
      if (
        deps.getProjectRevision(editor) === 0 &&
        project.ui &&
        project.ui.dirty !== true &&
        !hasAssets(project)
      ) {
        return true;
      }
      var panel = restorePanel();
      if (!panel || typeof panel.isCurrentProjectBackedUp !== "function") return false;
      try {
        return panel.isCurrentProjectBackedUp();
      } catch (_error) {
        return false;
      }
    }

    async function backupBeforeReplace(editor, reason) {
      var expected = capture(editor);
      if (nothingToLose(editor)) return expected;
      var panel = restorePanel();
      try {
        if (!panel || typeof panel.createSnapshot !== "function") {
          throw new Error("restore-point storage is not ready");
        }
        var backup = Promise.resolve(panel.createSnapshot(false, false, { reuse: true }));
        // A replacement may continue without the point, so its failure is
        // reported only when the wait is allowed to finish.
        backup.catch(function () {});
        if (await waitForBackup(backup, reason)) await backup;
      } catch (error) {
        // A full storage quota, a project too large for restore points or a
        // Restore panel that failed to load must not lock the user into the
        // current project. Ask instead.
        if (!global.ZoidiumUI || typeof global.ZoidiumUI.confirm !== "function") throw error;
        var proceed = await global.ZoidiumUI.confirm({
          title: "Backup failed",
          message: "The current project could not be backed up before " + reason + " (" +
            deps.errorMessage(error, "unknown error") + ").\nContinue without a backup?",
          confirmLabel: "Continue without backup",
          cancelLabel: "Keep current project",
        });
        if (!proceed) throw error;
      }
      deps.assertProjectUnchanged(editor, expected);
      return expected;
    }

    return { backupBeforeReplace: backupBeforeReplace };
  }

  PZ.zoidium.projectReplaceBackup = { create: create };
})(window);
