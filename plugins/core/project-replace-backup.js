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

  function confirmAvailable() {
    return Boolean(global.ZoidiumUI && typeof global.ZoidiumUI.confirm === "function");
  }

  function choiceAvailable() {
    return Boolean(global.ZoidiumUI && typeof global.ZoidiumUI.choose === "function");
  }

  // Cancelling a replacement keeps the current project, so the user asked for
  // that result and no error follows. The replacement paths test this flag
  // instead of reporting a failure.
  function cancelledError(reason) {
    var error = new Error("The current project was kept. " + reason.charAt(0).toUpperCase() + reason.slice(1) + " was cancelled.");
    error.zoidiumCancelled = true;
    error.zoidiumReason = reason;
    return error;
  }

  // The slow prompt offers the three answers the user needs: keep the current
  // project (cancel), continue without the point, or keep waiting. The shared
  // dialog has one button per choice, so all three appear at once. Resolves
  // "skip", "keep-waiting" or "cancel"; a dismissed dialog counts as waiting.
  async function askSlowBackup(reason, signal) {
    var answer = await global.ZoidiumUI.choose({
      title: "Saving a restore point is taking longer than usual.",
      message: "The restore point for the current project is still being saved. " +
        "The save finishes in the background either way.\n" +
        "Continue without a backup, keep waiting before " + reason + ", or cancel " +
        "and keep the current project?",
      choices: [
        { id: "cancel", label: "Cancel" },
        { id: "skip", label: "Continue without backup" },
        { id: "keep-waiting", label: "Keep waiting", primary: true },
      ],
      signal: signal,
    });
    if (answer === "skip" || answer === "cancel") return answer;
    return "keep-waiting";
  }

  // The wait is bounded by asking, never by aborting: a restore point that is
  // already being written may finish in the background. Resolves "settled"
  // when the write finished, "skip" when the user continues without it, and
  // "cancelled" when the user keeps the current project.
  function waitForBackup(backup, reason) {
    var status = { settled: false };
    backup.then(function () { status.settled = true; }, function () { status.settled = true; });
    var wait = FIRST_WAIT_MS;
    async function waitOnce() {
      if (await settledWithin(backup, wait)) return "settled";
      // Without the choice dialog there is no question to ask, so the
      // replacement keeps waiting as it did before.
      if (!choiceAvailable()) {
        wait = NEXT_WAIT_MS;
        return waitOnce();
      }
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
      var answer = await askSlowBackup(reason, controller ? controller.signal : undefined);
      if (status.settled) return "settled";
      if (answer === "skip") return "skip";
      if (answer === "cancel") return "cancelled";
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

    // Why nothing would be lost by replacing this project, or null when a
    // point is needed. "backed-up" is the only answer that depends on stored
    // state, so the caller verifies it against storage before trusting it.
    function nothingToLoseReason(editor) {
      var project = editor.project;
      if (!project) return "empty";
      if (deps.diskUnsaved(editor) === false) return "saved";
      if (
        deps.getProjectRevision(editor) === 0 &&
        project.ui &&
        project.ui.dirty !== true &&
        !hasAssets(project)
      ) {
        return "untouched";
      }
      var panel = restorePanel();
      if (!panel || typeof panel.isCurrentProjectBackedUp !== "function") return null;
      try { return panel.isCurrentProjectBackedUp() ? "backed-up" : null; }
      catch (_error) { return null; }
    }

    // The recorded answer is only trusted while the stored record still exists,
    // so a deleted point can never suppress the backup for a dirty project.
    async function backedUpInStorage() {
      var panel = restorePanel();
      if (!panel || typeof panel.isBackupVerified !== "function") return false;
      try { return Boolean(await panel.isBackupVerified()); }
      catch (_error) { return false; }
    }

    // The decision plus the wait. The quick answers (empty, saved, untouched)
    // need no storage read, so the backup request still starts in the same
    // task as the click; only a claimed existing point is re-verified.
    async function backupBeforeReplace(editor, reason) {
      var expected = capture(editor);
      var reasonNow = nothingToLoseReason(editor);
      if (reasonNow && reasonNow !== "backed-up") return expected;
      if (reasonNow === "backed-up" && await backedUpInStorage()) return expected;
      var panel = restorePanel();
      try {
        if (!panel || typeof panel.createSnapshot !== "function") {
          throw new Error("restore-point storage is not ready");
        }
        // The write is pinned to the project it started for. A replacement
        // that switched the editor to another project while this point was
        // pending must not produce a second archive for the replacement.
        var backup = Promise.resolve(panel.createSnapshot(false, false, {
          reuse: true,
          project: expected.project,
        }));
        // A replacement may continue without the point, so its failure is
        // reported only when the wait is allowed to finish.
        backup.catch(function () {});
        var outcome = await waitForBackup(backup, reason);
        if (outcome === "cancelled") throw cancelledError(reason);
        if (outcome === "settled") await backup;
      } catch (error) {
        if (error && error.zoidiumCancelled) throw error;
        // A full storage quota, a project too large for restore points or a
        // Restore panel that failed to load must not lock the user into the
        // current project. Ask instead.
        if (!confirmAvailable()) throw error;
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
