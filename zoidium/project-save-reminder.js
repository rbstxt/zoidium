// Zoidium save reminder: a dot badge on the toolbar Save button.
// No dot when the project matches the file on disk, a muted dot when it has
// never been saved to a file or has unsaved changes, and an accent dot once
// unsaved changes are older than the configured threshold. The Save button's
// tooltip names the state ("Not saved to disk" or "Unsaved · N min") and
// explains that automatic restore points stay in this browser only. Restore
// points never count as a disk save.
// Loads after project-restore.js (see zoidium/runtime-config.js), which
// arranges the toolbar and owns the Restore panel that holds the setting.
(function installProjectSaveReminder(global) {
  "use strict";

  var STORAGE_KEY = "zoidium.save-reminder";
  var THRESHOLDS = [5, 10, 20, 30];
  var DEFAULT_THRESHOLD = 10;
  var REFRESH_MS = 30000;
  var RESTORE_NOTE = "Automatic restore points stay in this browser only.";

  var editor = global.CM;
  var actions = global.document.querySelector(".zoidium-project-actions");
  var note = global.document.querySelector(".zoidium-restore-note");
  // CM3 titles the toolbar button "save (ctrl-s)". A layout without it, or
  // without the Restore panel, gets no reminder.
  var saveButton = actions && Array.from(actions.querySelectorAll("button[title]"))
    .find(function (button) { return /^save(\s|\()/i.test(button.title); });
  if (!saveButton || !note) return;
  var files = global.PZ.zoidium.projectFiles;

  var baseTitle = saveButton.title;
  var threshold = readThreshold();
  var everSaved = false;
  var dirtySince = null;
  var watched = null;

  // Absolutely positioned inside the button (ui-overrides.css), so the toolbar
  // never moves and clicks reach Save.
  var badge = global.document.createElement("span");
  badge.className = "zoidium-save-reminder-dot";
  badge.setAttribute("aria-hidden", "true");
  saveButton.classList.add("zoidium-save-reminder-host");
  saveButton.appendChild(badge);

  function readThreshold() {
    var raw = null;
    try { raw = global.localStorage.getItem(STORAGE_KEY); }
    catch (_error) { /* Blocked storage keeps the default. */ }
    if (raw === null || !raw.trim()) return DEFAULT_THRESHOLD;
    var value = Number(raw);
    return value === 0 || THRESHOLDS.indexOf(value) >= 0 ? value : DEFAULT_THRESHOLD;
  }

  function thresholdLabel(value) {
    return value === 0 ? "Off" : value + " minutes";
  }

  // Writes only what changed, so the 30-second tick costs no DOM work.
  function render() {
    var visible = threshold > 0 && (!everSaved || dirtySince !== null);
    var age = dirtySince === null ? 0 : Date.now() - dirtySince;
    var title = baseTitle;
    if (visible) {
      var status = everSaved ? "Unsaved · " + Math.floor(age / 60000) + " min" : "Not saved to disk";
      title += "\n" + status + "\n" + RESTORE_NOTE;
    }
    if (saveButton.title !== title) saveButton.title = title;
    var display = visible ? "" : "none";
    if (badge.style.display !== display) badge.style.display = display;
    var overdue = visible && everSaved && age >= threshold * 60000;
    if (badge.classList.contains("is-overdue") !== overdue) badge.classList.toggle("is-overdue", overdue);
  }

  // The count starts at the first observed unsaved change and ends when the
  // project matches the disk file again. A failed save changes neither.
  function refresh() {
    var project = editor.project;
    if (project !== watched) {
      watched?.ui?.onChanged?.unwatch(refresh);
      watched = project;
      project?.ui?.onChanged?.watch(refresh);
    }
    // isProjectUnsaved answers null until this project has a disk file; after
    // a restore that means the restored content is not on disk.
    var unsaved = everSaved && (files.isProjectUnsaved(editor) ?? true);
    if (!unsaved) dirtySince = null;
    else if (dirtySince === null) dirtySince = Date.now();
    render();
  }

  function onEditorEvent(type, handler) {
    global.addEventListener(type, function (event) {
      if (event.detail.editor === editor) handler(event.detail);
    });
  }

  // New and opened projects start clean; a restore counts from the restore.
  onEditorEvent("zoidium:project-changed", function (detail) {
    everSaved = detail.reason === "open" || (detail.reason === "restore" && everSaved);
    dirtySince = null;
    refresh();
  });
  onEditorEvent("zoidium:project-saved", function (detail) {
    // A save that finished after its project was replaced says nothing about
    // the current one.
    if (detail.project !== editor.project) return;
    everSaved = true;
    refresh();
  });
  onEditorEvent("zoidium:project-dirty-changed", refresh);
  onEditorEvent("zoidium:project-name-changed", refresh);
  global.setInterval(refresh, REFRESH_MS);

  var label = global.document.createElement("label");
  label.className = "zoidium-save-reminder-setting";
  var caption = global.document.createElement("span");
  caption.textContent = "Save reminder";
  label.appendChild(caption);
  var select = global.document.createElement("select");
  select.className = "pz-inputbox zoidium-save-reminder-threshold";
  select.setAttribute("aria-label", "Save reminder");
  [0].concat(THRESHOLDS).forEach(function (value) {
    var option = global.document.createElement("option");
    option.value = String(value);
    option.textContent = thresholdLabel(value);
    select.appendChild(option);
  });
  select.value = String(threshold);
  select.addEventListener("change", function () {
    threshold = Number(select.value);
    try { global.localStorage.setItem(STORAGE_KEY, select.value); }
    catch (_error) { /* The setting still applies to this session. */ }
    global.__zoidiumRestoreParts.toasts.showToast({ title: "Saved.", message: "Save reminder: " + thresholdLabel(threshold) + "." });
    refresh();
  });
  label.appendChild(select);
  note.appendChild(label);

  refresh();
})(window);
