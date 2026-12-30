(function installProjectFiles(global) {
  "use strict";

  var PZ = global.PZ;
  var editorPrototype = PZ && PZ.ui && PZ.ui.editor && PZ.ui.editor.prototype;
  if (!editorPrototype) return;

  var PATCH_MARKER = "__zoidiumProjectFilesPatch";
  var archiveIO = PZ.zoidiumProjectArchive;
  if (!archiveIO) throw new Error("Project archive support is unavailable.");

  // Naming and error helpers live in the project-files-shared core script,
  // which always runs first. Bind them here so the rest of this file is
  // unchanged.
  var shared = PZ.zoidium && PZ.zoidium.projectFilesShared;
  var unreadableSupport = PZ.zoidium && PZ.zoidium.projectUnreadableAssets;
  if (!shared || !unreadableSupport) throw new Error("Project file naming support is unavailable.");
  var DEFAULT_PROJECT_NAME = shared.DEFAULT_PROJECT_NAME;
  var normalizeProjectName = shared.normalizeProjectName;
  var fileNameForProject = shared.fileNameForProject;
  var projectNameFromFileName = shared.projectNameFromFileName;
  var displayNameForUi = shared.displayNameForUi;
  var fileDiagnostics = shared.fileDiagnostics;
  var errorMessage = shared.errorMessage;
  var isPlainObject = shared.isPlainObject;
  var isProjectDataError = shared.isProjectDataError;
  var projectDataError = shared.projectDataError;

  if (editorPrototype[PATCH_MARKER]) return;
  editorPrototype[PATCH_MARKER] = true;

  PZ.zoidium = PZ.zoidium || {};

  function dispatch(type, detail) {
    try {
      global.dispatchEvent(new CustomEvent(type, { detail: detail || {} }));
    } catch (_error) {
      // Status notifications must never interrupt file operations.
    }
  }

  // An interrupted save must never strand the user on a blank page without
  // warning: while editor._zoidiumSavePromise is pending the browser asks
  // before closing or reloading. Installed once per save in saveProject and
  // removed when the save settles.
  function saveGuardHandler(event) {
    event.preventDefault();
    event.returnValue = "";
  }

  function addSaveGuard() {
    try {
      if (typeof global.addEventListener === "function") {
        global.addEventListener("beforeunload", saveGuardHandler);
      }
    } catch (_error) {
      // A missing event target must never break saving.
    }
  }

  function removeSaveGuard() {
    try {
      if (typeof global.removeEventListener === "function") {
        global.removeEventListener("beforeunload", saveGuardHandler);
      }
    } catch (_error) {
      // A missing event target must never break saving.
    }
  }

  function getProjectName(editor) {
    return normalizeProjectName(editor && editor._zoidiumProjectName);
  }

  function setProjectName(editor, value) {
    if (!editor) return DEFAULT_PROJECT_NAME;
    var name = normalizeProjectName(value);
    editor._zoidiumProjectName = name;
    shared.updateProjectDirty(editor, false);
    dispatch("zoidium:project-name-changed", { editor: editor, name: name });
    return name;
  }

  function setRawProjectName(editor, value) {
    if (!editor) return;
    editor._zoidiumProjectName = String(value == null ? "" : value);
    shared.updateProjectDirty(editor, false);
    dispatch("zoidium:project-name-changed", {
      editor: editor,
      name: getProjectName(editor),
    });
  }

  function getProjectRevision(editor) {
    var project = editor && editor.project;
    if (!editor) return 0;
    if (!editor._zoidiumRevisionAttached && editor.onProjectChanged?.watch) {
      editor._zoidiumRevisionAttached = true;
      editor.onProjectChanged.watch(function () { getProjectRevision(editor); });
    }
    if (editor._zoidiumRevisionProject === project) {
      return editor._zoidiumProjectRevision || 0;
    }

    var previousProject = editor._zoidiumRevisionProject;
    var previousWatcher = editor._zoidiumRevisionWatcher;
    if (
      previousProject &&
      previousProject.ui &&
      previousProject.ui.onChanged &&
      typeof previousProject.ui.onChanged.unwatch === "function" &&
      previousWatcher
    ) {
      previousProject.ui.onChanged.unwatch(previousWatcher);
    }

    editor._zoidiumRevisionProject = project;
    editor._zoidiumProjectRevision = 0;
    if (!project) { editor._zoidiumRevisionWatcher = null; return 0; }
    editor._zoidiumRevisionWatcher = function () {
      if (editor._zoidiumRevisionProject === project) {
        editor._zoidiumProjectRevision += 1;
        shared.projectEdited(editor);
      }
    };
    if (
      project.ui &&
      project.ui.onChanged &&
      typeof project.ui.onChanged.watch === "function"
    ) {
      project.ui.onChanged.watch(editor._zoidiumRevisionWatcher);
    }
    return 0;
  }

  function decodeArchiveMetadata(archive) {
    if (!archive || typeof archive.peekFile !== "function") return null;
    var entry = archive.peekFile("zoidium.json");
    if (!entry || entry.data == null) return null;

    try {
      var data = entry.data;
      if (data instanceof ArrayBuffer) data = new Uint8Array(data);
      if (ArrayBuffer.isView(data)) {
        data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      }
      var text = new TextDecoder().decode(data);
      var metadata = JSON.parse(text);
      return metadata && typeof metadata.name === "string" ? metadata : null;
    } catch (_error) {
      // Entries without readable metadata simply carry no display name.
      return null;
    }
  }

  function listAssets(project) {
    var list = project && project.assets && project.assets.list;
    return list && typeof list === "object" ? Object.keys(list).map(function (key) {
      return list[key];
    }) : [];
  }

  function bytesForData(data) {
    return archiveIO.bytes(data, "Project entry");
  }

  var PROJECT_ENTRY = "project";
  var META_ENTRY = "meta";
  var openedShapeProjects = new WeakMap();

  // Shape+ projects can pick up current plugin versions during serialization.
  // Keep the original validated bytes when only these descriptors changed.
  function comparableShapeDocument(document) {
    for (var plugin of Array.isArray(document?.plugins) ? document.plugins : []) {
      if (["shape-plus", "expressions-plus", "shader-plus"].includes(plugin?.id)) delete plugin.version;
    }
    return JSON.stringify(document, function (_key, value) {
      if (!isPlainObject(value)) return value;
      return Object.fromEntries(Object.keys(value).sort().map(function (key) { return [key, value[key]]; }));
    });
  }
  async function preserveUnchangedShapeDocument(archive, project) {
    var original = openedShapeProjects.get(project);
    if (!original) return;
    var projectEntry = archive.peekFile(PROJECT_ENTRY);
    var metaEntry = archive.peekFile(META_ENTRY);
    if (!projectEntry || !metaEntry || original.meta !== await decodeEntryText(metaEntry.data)) return;
    var current = await readJsonEntry(archive, PROJECT_ENTRY, "save", "The project data");
    if (comparableShapeDocument(current) === original.comparable) projectEntry.data = original.data;
  }

  // Reads an archive entry without removing it. CM3's getFile() splices the
  // entry out of the archive, so the validator must never use it.
  async function decodeEntryText(data) {
    if (typeof data === "string") return data;
    return new TextDecoder().decode(await bytesForData(data));
  }

  async function readJsonEntry(archive, name, mode, label) {
    var entry = archive.peekFile(name);
    if (!entry || entry.data == null) {
      throw projectDataError(mode, label + " is missing from the archive");
    }
    var text;
    try {
      text = await decodeEntryText(entry.data);
    } catch (_error) {
      throw projectDataError(mode, label + " could not be read");
    }
    var trimmed = String(text).trim();
    if (!trimmed) throw projectDataError(mode, label + " is empty");
    // JSON.stringify(undefined) is undefined, and a Blob built from it holds
    // the text "undefined". Name that cause instead of a parser message.
    if (trimmed === "undefined") {
      throw projectDataError(mode, label + " contains the placeholder text \"undefined\" instead of JSON");
    }
    try {
      return JSON.parse(trimmed);
    } catch (_error) {
      throw projectDataError(mode, label + " is not valid JSON");
    }
  }

  // Archives written by the pre-Gen3 CM2 and BG4 builds have their own layout
  // and are handled by CM3's compatibility loaders, so the Gen3 structure
  // checks do not apply to them.
  function isLegacyArchive(archive) {
    var compatibility = PZ.compatibility;
    if (!compatibility) return false;
    return Boolean(
      (compatibility.CM2 && compatibility.CM2.check(archive)) ||
        (compatibility.BG4 && compatibility.BG4.check(archive)),
    );
  }

  // Asset references whose asset is not in the project are reported, not
  // fatal (see archiveIO.danglingAssetReferences).
  var reportedDangling = new Set();
  function checkAssetReferences(document, mode) {
    var dangling = archiveIO.danglingAssetReferences(document, function (message) {
      throw projectDataError(mode, message);
    });
    // Save, validation, restore points and open all check the same document:
    // report each reference once per session.
    var fresh = dangling.filter(function (reference) { return !reportedDangling.has(reference); });
    fresh.forEach(function (reference) { reportedDangling.add(reference); });
    if (fresh.length && global.console && typeof global.console.warn === "function") {
      global.console.warn("[Zoidium] " + fresh.length + " asset reference(s) point to assets that are not in the project and were kept as they are: " +
        fresh.slice(0, 5).join(", ") + (fresh.length > 5 ? ", ..." : ""));
    }
    return dangling;
  }

  // Checks that an archive holds the project document CM3 would parse. The
  // "save" mode runs before anything is written; "open" and "restore" run
  // before the document is handed to the loader, so damaged files fail with a
  // clear message instead of a JSON.parse error.
  async function validateProjectArchive(archive, mode) {
    return archiveIO.span("validate", async () => {
      if (!archive || typeof archive.peekFile !== "function") {
        throw projectDataError(mode, "The project archive is not available");
      }
      if (mode !== "save" && isLegacyArchive(archive)) {
        return { legacy: true, mediaCount: 0 };
      }

      var document = await readJsonEntry(archive, PROJECT_ENTRY, mode, "The project data");
      // Shape of PZ.project.prototype.toJSON: { assets, media, sequence }. A
      // saved file only needs one of its lists: project-repair.js adds the others.
      var sequence = isPlainObject(document) && isPlainObject(document.sequence) ? document.sequence : null;
      if (!sequence || (mode === "save"
        ? !Array.isArray(document.media) || !isPlainObject(document.assets)
        : ![document.media, sequence.videoTracks, sequence.audioTracks].some(Array.isArray))) {
        throw projectDataError(mode, "The project data has no sequence or media list");
      }

      if (mode === "save" || archive.peekFile(META_ENTRY)) {
        var meta = await readJsonEntry(archive, META_ENTRY, mode, "The project metadata");
        // Saves always write a version; older files opened by CM3 may not have one.
        if (!isPlainObject(meta) || (mode === "save" && meta.version == null)) {
          throw projectDataError(mode, "The project metadata has no version");
        }
      }
      var danglingAssets = checkAssetReferences(document, mode);
      // zoidium.json holds the display name, integrity and missing footage. Older
      // builds could save it empty; such files must still open, unchecked.
      var metadata = archive.peekFile("zoidium.json") ? await readJsonEntry(archive, "zoidium.json", mode, "The Zoidium metadata")
        .then(function (value) { return isPlainObject(value) ? value : null; }, function (error) {
          if (mode === "save" || !isProjectDataError(error)) throw error;
          if (global.console) global.console.warn("[Zoidium] Ignored unreadable project metadata: " + error.message);
          return null;
        }) : null;
      await archiveIO.checkAssets(archive, document, metadata, mode);
      return { legacy: false, mediaCount: document.media?.length || 0, danglingAssets: danglingAssets };
    });
  }

  // CM3 gives a media item's thumbnail to URL.createObjectURL unless it is a
  // string, and a thumbnail only exists at runtime (CM3 never writes one). An
  // older build saved a Blob thumbnail as {}, which then broke every reopen.
  // Drop any non-string thumbnail so CM3 falls back to the media icon. Only the
  // in-memory "project" entry is rewritten; a saved file on disk is untouched.
  // Returns the number of thumbnails removed.
  async function sanitizeProjectArchive(archive) {
    var entry = archive.peekFile(PROJECT_ENTRY);
    if (!entry || entry.data == null || isLegacyArchive(archive)) return 0;
    var document;
    try {
      document = JSON.parse(String(await decodeEntryText(entry.data)).trim());
    } catch (_error) {
      // Unreadable project data is reported by validation, not repaired here.
      return 0;
    }
    if (!isPlainObject(document) || !Array.isArray(document.media)) return 0;

    var removed = 0;
    document.media.forEach(function (media) {
      if (isPlainObject(media) && "thumbnail" in media && typeof media.thumbnail !== "string") {
        delete media.thumbnail;
        removed += 1;
      }
    });
    if (removed === 0) return 0;

    // Store the entry as bytes, as CM3's addFileString does. PZ.project.load
    // reads it with getFileString, which yields nothing from a Blob.
    var index = archive.files.indexOf(entry);
    archive.files[index] = {
      name: PROJECT_ENTRY,
      data: new TextEncoder().encode(JSON.stringify(document)),
    };
    return removed;
  }

  // Unpacks a saved project (or restore point) and checks its project data
  // before anything is loaded from it. Every failure is a ProjectDataError with
  // an English message.
  // onSlow (see slowStepQuestion) lets a user-started open or save keep
  // waiting on a slow disk instead of failing at the size-scaled deadline.
  async function openValidatedArchive(source, mode, onSlow) {
    return archiveIO.span("open archive", async () => {
      if (!(Number(source && source.size) > 0)) {
        // A 0-byte file is usually a save that was interrupted after the
        // picker truncated the chosen file. Point at the restore points.
        throw projectDataError(mode, mode === "open"
          ? "The file is empty. A save into this file was probably interrupted. Recent versions may be in the RESTORE POINTS panel"
          : "The archive is empty");
      }
      var archive;
      try {
        archive = await archiveIO.bounded(archiveIO.decode(source, PZ.archive, onSlow), "Decoding the project file",
          archiveIO.budget(source.size, 60000), undefined, onSlow);
      } catch (error) {
        throw projectDataError(mode, errorMessage(error, "The archive is not readable"));
      }
      await archiveIO.bounded(validateProjectArchive(archive, mode), "Validating the project file",
        archiveIO.budget(source.size, 60000), undefined, onSlow);
      await sanitizeProjectArchive(archive);
      return archive;
    });
  }

  // Runs CM3's project serializer and turns a thrown error (for example a
  // plugin toJSON that throws) into a save failure with a clear cause.
  async function serializeProject(archive, project) {
    return archiveIO.span("serialize", async () => {
      try {
        await archiveIO.bounded(PZ.project.save(archive, project), "Project serialization");
      } catch (error) {
        throw projectDataError(
          "save",
          "The project could not be serialized (" + errorMessage(error, "unknown error") + ")",
        );
      }
    });
  }

  async function fingerprintBytes(bytes) {
    return "sha256:" + await archiveIO.hash(bytes);
  }

  async function fingerprintArchive(archive) {
    return archiveIO.span("fingerprint", async () => {
      var entries = archive.files.slice().sort(function (left, right) {
        return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
      });
      var encoder = new TextEncoder();
      var summaries = [];
      for (var index = 0; index < entries.length; index += 1) {
        var entry = entries[index];
        var size = entry.data.size ?? entry.data.byteLength;
        summaries.push([entry.name, size, "sha256:" + await archiveIO.hash(entry.data)]);
      }
      // Version the algorithm. Restore points with an older fingerprint can cause
      // only one extra automatic snapshot.
      return "entries-v4:" + await fingerprintBytes(encoder.encode(JSON.stringify(summaries)));
    });
  }

  // options.shouldSkip(fingerprint) lets automatic backups stop before the
  // TAR is produced when the content is already stored. The result then has
  // skipped: true and no blob.
  async function createArchiveUnlocked(editor, options, omitted) {
    return archiveIO.span("backup archive build", async () => {
      if (!editor || !editor.project) {
        throw new Error("There is no project to save.");
      }
      omitted = omitted || new Map();

      var sourceProject = editor.project;
      var sourceRevision = getProjectRevision(editor);
      var archive = new PZ.archive();
      var onSlow = options && options.interactive ? slowStepQuestion("saving") : undefined;

      // Await serialized object/plugin initialization, not preview decoders.
      // Otherwise a still-loading object can serialize its default properties.
      await prepareProject(sourceProject, saveReadinessWait(Boolean(options && options.interactive)));
      var diskState = options && options.diskBaseline ? shared.captureDiskState(editor) : null;
      await serializeProject(archive, editor.project);
      // Runtime-only media thumbnails must never reach a saved file.
      await sanitizeProjectArchive(archive);
      await preserveUnchangedShapeDocument(archive, sourceProject);
      // Refuse to continue with a missing, empty, or "undefined" project entry.
      // Nothing has been written to disk or to a restore point at this point.
      var projectName = getProjectName(editor);
      if (diskState) diskState.name = projectName;
      var assets = listAssets(editor.project);
      var unreadable = (await unreadableSupport.find(assets, onSlow)).filter(function (asset) {
        return !omitted.has(asset.sha256 || asset.key);
      });
      if (unreadable.length && await unreadableSupport.resolveAssets(editor, unreadable, options, omitted)) return createArchiveUnlocked(editor, options, omitted);
      archive.files = archive.files.filter(function (entry) { return !omitted.has(entry.name); });
      var assetLabels = Object.create(null);
      var fileNames = new Set(archive.files.map(function (entry) { return entry.name; }));

      var packagedAssetCount = 0;
      for (var index = 0; index < assets.length; index += 1) {
        var asset = assets[index];
        if (!asset || !asset.file) continue;

        var assetName = asset.sha256 || asset.key;
        if (!assetName || omitted.has(assetName)) continue;
        assetLabels[assetName] = asset.filename;
        if (fileNames.has(assetName)) continue;
        fileNames.add(assetName);
        archive.addFile(assetName, asset.file);
        packagedAssetCount += 1;
      }

      // Materialize every local asset before hashing. Preview font/texture
      // decoders are irrelevant to saving attached bytes and are never awaited.
      var totalBytes = archive.files.reduce(function (total, entry) {
        return total + Number(entry.data && (entry.data.size || entry.data.byteLength) || 0);
      }, 0);
      if (totalBytes > archiveIO.MAX_BYTES) throw new Error("The project exceeds the " + archiveIO.LIMIT_LABEL + " safety limit. Nothing was replaced.");
      for (var fileIndex = 0; fileIndex < archive.files.length; fileIndex += 1) {
        var fileEntry = archive.files[fileIndex];
        var label = "Entry " + fileEntry.name + (assetLabels[fileEntry.name] ? " (" + assetLabels[fileEntry.name] + ")" : "");
        try {
          fileEntry.data = new Blob([await archiveIO.bytes(fileEntry.data, label, onSlow)]);
        } catch (error) {
          if (await unreadableSupport.resolveError(editor, error, assets, options, omitted)) return createArchiveUnlocked(editor, options, omitted);
          throw error;
        }
      }
      var missingAssets = Array.from(new Set([...global.ZoidiumAssets?.missingFiles?.(sourceProject) || [], ...omitted.keys()]));
      archive.addFileString("zoidium.json", JSON.stringify({
        version: 1, name: projectName, integrity: await archiveIO.integrity(archive),
        ...(missingAssets.length ? { missingAssets: missingAssets } : {}),
      }));
      await validateProjectArchive(archive, "save");
      var fingerprint = await fingerprintArchive(archive);

      var result = {
        blob: null,
        skipped: false,
        projectName: projectName,
        assetCount: assets.length,
        packagedAssetCount: packagedAssetCount,
        fingerprint: fingerprint,
        diskState: diskState,
        unreadableAssetNames: Array.from(omitted.values()),
      };
      if (options && typeof options.shouldSkip === "function" && await options.shouldSkip(fingerprint)) {
        assertProjectUnchanged(editor, { project: sourceProject, revision: sourceRevision, name: projectName });
        result.skipped = true;
        return result;
      }

      var blob = await archiveIO.bounded(archiveIO.encode(archive, onSlow), "Project archive creation",
        archiveIO.budget(totalBytes), undefined, onSlow);
      // Decode the finished bytes using exactly the open validator. Only this
      // verified, memory-backed Blob may reach a writer or download link.
      await openValidatedArchive(blob, "save", onSlow);
      if (editor.project !== sourceProject || getProjectRevision(editor) !== sourceRevision || getProjectName(editor) !== projectName) {
        throw new Error("The project changed while the archive was built. Nothing was replaced. Retry saving the current project.");
      }
      result.blob = blob;
      return result;
    });
  }

  function createArchive(editor, options) {
    // Project TAR now uses page memory, so saving never queues behind a
    // pending video export or a lease held by another tab. Every step inside
    // has its own size-scaled deadline; an outer fixed deadline would fail
    // large valid projects and leave the build running in the background.
    return createArchiveUnlocked(editor, options);
  }

  async function triggerDownload(blob, filename) {
    await openValidatedArchive(blob, "restore");
    if (!blob || !(Number(blob.size) > 0)) {
      throw new Error("No project archive is available to download.");
    }

    var url = URL.createObjectURL(blob);
    var link = global.document.createElement("a");
    link.href = url;
    link.download = filename || fileNameForProject(DEFAULT_PROJECT_NAME);
    link.rel = "noopener";
    link.style.display = "none";
    global.document.body.appendChild(link);
    link.click();
    link.remove();
    global.setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 60000);
  }

  // The picker truncates a newly chosen file before the archive is built,
  // so a later failure may leave that file empty. Say so and point at the
  // retry that replaces it. Re-saves through a remembered handle keep their
  // current message.
  function withEmptyTargetNote(error, archiveResult) {
    var note = "The chosen file may now be empty. Save again" +
      (archiveResult && archiveResult.blob ? " or use Download" : "") +
      " to replace it.";
    var annotated = new Error(errorMessage(error, "Could not save the project.") + " " + note);
    if (error && typeof error.name === "string" && error.name) annotated.name = error.name;
    return annotated;
  }

  function emitError(editor, error, archiveResult, retry) {
    var filename = fileNameForProject(getProjectName(editor));
    dispatch("zoidium:project-error", {
      editor: editor,
      error: error,
      message: errorMessage(error, "Could not save the project."),
      blob: archiveResult && archiveResult.blob,
      filename: filename,
      retry: retry,
      recoverable: false,
      download: archiveResult && archiveResult.blob
        ? function () {
            return triggerDownload(archiveResult.blob, filename);
          }
      : null,
    });
  }

  function isUserGesturePickerError(error) {
    if (!error || error.name !== "SecurityError") return false;
    return /showSaveFilePicker|user gesture|user activation/i.test(
      String(error.message || ""),
    );
  }

  async function saveAsDownloadFallback(
    editor,
    archiveResult,
    filename,
    savedProject,
    savedRevision,
    savedState,
  ) {
    await triggerDownload(archiveResult.blob, filename);
    shared.recordDiskSave(editor, savedState);
    dispatch("zoidium:project-saved", {
      editor: editor,
      project: savedProject,
      revision: savedRevision,
      name: archiveResult.projectName,
      filename: filename,
      size: archiveResult.blob.size,
      assetCount: archiveResult.assetCount,
      delivery: "download",
    });
    return archiveResult;
  }

  async function runSaveProject(editor) {
    var projectName = getProjectName(editor);
    var filename = fileNameForProject(projectName);
    var handle = editor._zoidiumSaveFileHandle || null;
    var pickerError = null;
    var pickedHandle = null;

    // The picker must be called before the first await so browsers can use the
    // user gesture which initiated Ctrl+S or the toolbar button.
    if (!handle) {
      if (typeof global.showSaveFilePicker !== "function") {
        pickerError = new Error("File System Access is unavailable in this browser.");
      } else {
        try {
          pickedHandle = await global.showSaveFilePicker({
            suggestedName: filename,
            types: [{
              description: "Panzoid project",
              accept: { "application/octet-stream": [".pz"] },
            }],
          });
        } catch (error) {
          if (error && error.name === "AbortError") return null;
          pickerError = error;
        }
      }
    }

    // File System Access returns the actual name selected in the picker. Keep
    // the project metadata and the toolbar field in sync when that name was
    // changed by the user.
    if (pickedHandle && typeof pickedHandle.name === "string" && pickedHandle.name.trim()) {
      projectName = projectNameFromFileName(pickedHandle.name);
      setProjectName(editor, projectName);
      filename = pickedHandle.name.trim();
    }

    var savedState = null, savedProject = editor.project;
    var savedRevision = getProjectRevision(editor);
    var archiveResult = null;
    // The picker already truncated a newly chosen file, and a re-save will
    // overwrite the remembered one. Warn once against leaving the page while
    // the archive is built and written; completion still toasts "Saved."
    if (handle || pickedHandle) {
      dispatch("zoidium:notification", {
        title: "Saving...",
        message: "Keep this page open until saving finishes.",
      });
    }
    try {
      archiveResult = await createArchive(editor, { interactive: true, diskBaseline: true });
      savedState = archiveResult.diskState;
    } catch (error) {
      if (unreadableSupport.isCancelled(error)) return null;
      emitError(editor, pickedHandle ? withEmptyTargetNote(error, null) : error, null, function () {
        return saveProject(editor);
      });
      return null;
    }

    // Browsers without the File System Access picker (and picker calls the
    // browser refuses without a user gesture) save through a download instead.
    var pickerUnavailable = typeof global.showSaveFilePicker !== "function";
    if (pickerError && (pickerUnavailable || isUserGesturePickerError(pickerError))) {
      try {
        return await saveAsDownloadFallback(
          editor,
          archiveResult,
          filename,
          savedProject,
          savedRevision,
          savedState,
        );
      } catch (error) {
        emitError(editor, error, archiveResult, function () {
          return saveProject(editor);
        });
        return null;
      }
    }

    if (pickerError) {
      emitError(editor, pickerError, archiveResult, function () {
        return saveProject(editor);
      });
      return null;
    }

    var targetHandle = handle || pickedHandle;
    if (!targetHandle) {
      emitError(
        editor,
        new Error("No writable project file was selected."),
        archiveResult,
        function () {
          return saveProject(editor);
        },
      );
      return null;
    }

    var writable = null;
    var onSlowWrite = slowStepQuestion("saving");
    try {
      var opening = targetHandle.createWritable();
      writable = await archiveIO.bounded(opening, "Opening the writable project file", 10000, function () {
        // A late handle still owns a staged file. Abort it even though the
        // caller has already received the timeout and may have retried.
        Promise.resolve(opening).then(function (lateWritable) {
          if (lateWritable && typeof lateWritable.abort === "function") return lateWritable.abort();
        }).catch(function () {});
      }, onSlowWrite);
      var writeBudget = archiveIO.budget(archiveResult.blob.size);
      await archiveIO.bounded(writable.write(archiveResult.blob), "Writing the project file", writeBudget, undefined, onSlowWrite);
      await archiveIO.bounded(writable.close(), "Committing the project file", writeBudget, undefined, onSlowWrite);
      if (editor.project === savedProject) {
        editor._zoidiumSaveFileHandle = targetHandle;
        editor._zoidiumSaveFileName = filename;
      }
      shared.recordDiskSave(editor, savedState);
      dispatch("zoidium:project-saved", {
        editor: editor,
        project: savedProject,
        revision: savedRevision,
        name: archiveResult.projectName,
        filename: filename,
        size: archiveResult.blob.size,
        assetCount: archiveResult.assetCount,
      });
      return archiveResult;
    } catch (error) {
      if (writable && typeof writable.abort === "function") {
        try {
          await archiveIO.bounded(writable.abort(), "Aborting the failed project write");
        } catch (_abortError) {
          // Keep the original write error for the user.
        }
      }
      emitError(editor, pickedHandle ? withEmptyTargetNote(error, archiveResult) : error, archiveResult, function () {
        return saveProject(editor);
      });
      return null;
    }
  }

  function saveProject(editor) {
    if (editor._zoidiumSavePromise) return editor._zoidiumSavePromise;

    // runSaveProject reaches showSaveFilePicker before its first await. Keep
    // this wrapper synchronous so the initiating click or Ctrl+S retains its
    // transient user activation.
    var operation = runSaveProject(editor);
    editor._zoidiumSavePromise = operation;
    addSaveGuard();
    operation.then(
      function () {
        if (editor._zoidiumSavePromise === operation) {
          editor._zoidiumSavePromise = null;
        }
        removeSaveGuard();
      },
      function () {
        if (editor._zoidiumSavePromise === operation) {
          editor._zoidiumSavePromise = null;
        }
        removeSaveGuard();
      },
    );
    return operation;
  }

  // CM3's toolbar calls editor.save(). Route that action through the
  // File System Access path so the selected file can be overwritten later.
  if (typeof editorPrototype.save === "function") {
    editorPrototype.save = function () {
      return saveProject(this);
    };
  }

  // The restore-point rules live in project-replace-backup.js: skip a point
  // when nothing would be lost, join a running one, and bound the wait.
  var replaceBackup = PZ.zoidium.projectReplaceBackup && PZ.zoidium.projectReplaceBackup.create({
    getProjectRevision: getProjectRevision,
    getProjectName: getProjectName,
    diskUnsaved: shared.diskUnsaved,
    errorMessage: errorMessage,
    assertProjectUnchanged: assertProjectUnchanged,
  });

  async function backupBeforeReplace(editor, reason) {
    if (!replaceBackup) throw new Error("Restore-point backup support is unavailable.");
    return replaceBackup.backupBeforeReplace(editor, reason);
  }

  function assertProjectUnchanged(editor, expected) {
    // Loading takes time, so an export can start after the first check.
    if (shared.isExportBusy(editor)) throw new Error(shared.EXPORT_BUSY_MESSAGE);
    if (editor.project !== expected.project || getProjectRevision(editor) !== expected.revision || getProjectName(editor) !== expected.name) {
      throw new Error("The current project changed during the operation. It was kept. Retry after editing has finished.");
    }
  }

  var originalNew = editorPrototype.new;
  if (typeof originalNew === "function") {
    editorPrototype.new = function () {
      if (!this.project) return originalNew.apply(this, arguments);
      if (shared.refuseDuringExport(this)) return;
      return newProjectWithBackup.call(this, arguments);
    };
    async function newProjectWithBackup(args) {
      if (shared.transitionBusy(this, "create a new project")) return this._zoidiumTransitionPromise;
      if (!this.confirmIfDirty()) return;
      var editor = this;
      var previousProject = editor.project;
      var progress = shared.transitionProgress(editor, "Creating a new project");
      var operation = (async function () {
        await backupBeforeReplace(editor, "creating a new project");
        var confirm = editor.confirmIfDirty;
        try {
          editor.confirmIfDirty = function () { return true; };
          originalNew.apply(editor, args);
        } finally {
          editor.confirmIfDirty = confirm;
        }
        if (editor.project && editor.project !== previousProject) {
          editor._zoidiumSaveFileHandle = null;
          editor._zoidiumSaveFileName = null;
          setProjectName(editor, DEFAULT_PROJECT_NAME);
          dispatch("zoidium:project-changed", { editor: editor, reason: "new" });
        }
      })();
      editor._zoidiumTransitionPromise = operation;
      try { await operation; }
      catch (error) {
        if (!shared.replacementCancelled(error)) emitError(editor, error, null, function () { return editor.new(); });
      }
      finally { editor._zoidiumTransitionPromise = null; progress.finish(); }
    }
  }

  var prepareProject = shared.prepareProject;
  var slowStepQuestion = shared.slowStepQuestion;
  var saveReadinessWait = shared.saveReadinessWait;

  var originalLoadProject = editorPrototype.loadProject;
  if (typeof originalLoadProject === "function") {
    editorPrototype.loadProject = async function () {
      var editor = this, args = arguments;
      var project = await archiveIO.span("loadProject", function () { return originalLoadProject.apply(editor, args); });
      PZ.zoidium.projectLoadGuard?.addRepairs(project, PZ.zoidium.projectRepair?.repairCount(args[0]));
      await prepareProject(project);
      // Loading promises do not start native text font or particle texture
      // preparation; warm every clip before the viewport sees the project.
      await archiveIO.span("warm clips", function () { return shared.warmProjectClips(project); });
      return project;
    };
  }

  editorPrototype.open = function (selectedFile) {
    var editor = this;
    if (shared.refuseDuringExport(editor)) return;
    if (shared.transitionBusy(editor, "open another project")) return editor._zoidiumTransitionPromise;
    if (!editor.confirmIfDirty()) return;

    async function loadFile(file) {
      if (!file) return;
      if (shared.transitionBusy(editor, "open another project")) return editor._zoidiumTransitionPromise;
      var releaseTransition;
      editor._zoidiumTransitionPromise = new Promise(function (resolve) { releaseTransition = resolve; });
      var progress = shared.transitionProgress(editor, "Opening project");
      progress.update("Reading and validating the project file.");
      var originalFilename = typeof file.name === "string" ? file.name : "";
      try {
        // Toolbar and desktop opens share validation, plugin activation,
        // assets, project naming, and error/recovery notifications.
        var archive;
        try { archive = await openValidatedArchive(file, "open", slowStepQuestion("opening")); }
        catch (error) {
          if (!error.partialArchive || !global.ZoidiumUI) throw error;
          var approved = await global.ZoidiumUI.confirm({
            title: "Damaged project assets",
            message: error.message + "\nOpen the readable project data? Missing assets remain unavailable until attached again. Restore points are available in Restore.",
            confirmLabel: "Open readable parts", cancelLabel: "Keep current project",
          });
          if (!approved) throw error;
          archive = error.partialArchive;
          await sanitizeProjectArchive(archive);
          dispatch("zoidium:notification", { title: "Opened readable parts", message: error.message.replace(" Nothing was replaced.", "") + " Reattach the unavailable assets before saving. The source file and previous restore points are unchanged." });
        }
        var metadata = decodeArchiveMetadata(archive);
        var originalDocument = metadata?.version === 1 && metadata.integrity?.project
          ? archive.peekFile(PROJECT_ENTRY)?.data : null;
        var originalMeta = originalDocument && archive.peekFile(META_ENTRY)?.data;
        progress.update("Saving a restore point before replacing the current project.");
        var expected = await backupBeforeReplace(editor, "opening another project");
        progress.update("Loading project objects, plugins, and clip resources.");
        var project = await editor.loadProject(archive);
        if (originalMeta && project._zoidiumProjectPlugins?.some(plugin => plugin.id === "shape-plus")) {
          var originalText = await decodeEntryText(originalDocument);
          openedShapeProjects.set(project, { data: originalDocument, meta: await decodeEntryText(originalMeta),
            comparable: comparableShapeDocument(JSON.parse(originalText)) });
        }
        assertProjectUnchanged(editor, expected);
        editor.project = project;
        editor._zoidiumSaveFileHandle = null;
        editor._zoidiumSaveFileName = null;
        setProjectName(
          editor,
          metadata && metadata.name
            ? metadata.name
            : projectNameFromFileName(originalFilename),
        );
        dispatch("zoidium:project-changed", { editor: editor, reason: "open" });
        dispatch("zoidium:project-opened", {
          editor: editor,
          ...fileDiagnostics(file),
        });
      } catch (error) {
        if (!shared.replacementCancelled(error)) {
          dispatch("zoidium:project-error", {
            editor: editor,
            error: error,
            message: errorMessage(error, "Could not open the project."),
            ...fileDiagnostics(file),
            retry: function () { return editor.open(selectedFile); },
            recoverable: isProjectDataError(error),
            download: null,
          });
        }
      } finally {
        releaseTransition();
        editor._zoidiumTransitionPromise = null;
        progress.finish();
      }
    }

    // The desktop bridge supplies a browser File, never a filesystem path.
    if (global.Blob && selectedFile instanceof global.Blob) return loadFile(selectedFile);
    editor.showFilePicker(function (event) {
      var fileInput = event.currentTarget;
      var file = fileInput && fileInput.files && fileInput.files[0];
      // Remove the filename from the live native control on macOS/Electron.
      try { if (fileInput) fileInput.value = ""; } catch (_error) { /* best effort */ }
      return loadFile(file);
    }, ".pz");
  };

  var desktopProjects = global.ZoidiumDesktopProjects;
  if (desktopProjects) {
    desktopProjects.onFile(async function (message) {
      var editor = global.CM;
      try {
        if (shared.refuseDuringExport(editor)) return;
        if (editor._zoidiumSavePromise) {
          try {
            await archiveIO.bounded(Promise.resolve(editor._zoidiumSavePromise).catch(function () {}),
              "Waiting for the current save", 60000);
          } catch (_error) {
            dispatch("zoidium:notification", {
              title: "Save still in progress",
              message: "Opening the project after waiting 60 seconds. The file may not include the pending save.",
            });
          }
        }
        var response = await archiveIO.bounded(global.fetch(message.url), "Desktop project read");
        if (!response.ok) throw new Error("The project file is no longer available.");
        var length = response.headers && response.headers.get ? response.headers.get("content-length") : 0;
        var file = new global.File([await archiveIO.bounded(response.blob(), "Desktop project transfer",
          archiveIO.budget(length, 60000), undefined, slowStepQuestion("opening"))], message.name);
        if (editor._zoidiumTransitionPromise) {
          await archiveIO.bounded(editor._zoidiumTransitionPromise, "Waiting for the current project operation", 60000);
        }
        await editor.open(file);
      } catch (error) {
        dispatch("zoidium:project-error", {
          editor: editor, error: error,
          message: errorMessage(error, "Could not open the project."),
        });
      } finally {
        desktopProjects.complete(message.id);
      }
    });
    // initTool and post-init extensions finish before this event. DOM load
    // alone does not mean CM3 or the project/plugin loader is usable.
    global.addEventListener("zoidium:ready", function () {
      if (global.CM && PZ.zoidium.projectFiles) desktopProjects.ready();
    }, { once: true });
  }

  PZ.zoidium.define("projectFiles", {
    defaultProjectName: DEFAULT_PROJECT_NAME,
    getProjectName: getProjectName,
    setProjectName: setProjectName,
    setRawProjectName: setRawProjectName,
    fileNameForProject: fileNameForProject,
    displayNameForUi: displayNameForUi,
    createArchive: createArchive,
    prepareProject: prepareProject,
    backupBeforeReplace: backupBeforeReplace,
    assertProjectUnchanged: assertProjectUnchanged,
    refuseDuringExport: shared.refuseDuringExport,
    fingerprintArchive: fingerprintArchive,
    getProjectRevision: getProjectRevision,
    isProjectUnsaved: shared.diskUnsaved,
    validateProjectArchive: validateProjectArchive,
    sanitizeProjectArchive: sanitizeProjectArchive,
    openValidatedArchive: openValidatedArchive,
    isProjectDataError: isProjectDataError,
    triggerDownload: triggerDownload,
    saveProject: saveProject,
  }, "core/project-files");
})(window);
