// Save-time handling for attached files whose disk bytes disappeared or changed.
// Loads after project-archive.js and before project-files.js.
(function installProjectUnreadableAssets(global) {
  "use strict";

  var PZ = global.PZ;
  var archiveIO = PZ && PZ.zoidiumProjectArchive;
  if (!PZ || !archiveIO) return;
  PZ.zoidium = PZ.zoidium || {};
  if (PZ.zoidium.projectUnreadableAssets) return;

  function keyOf(asset) {
    return String(asset && (asset.sha256 || asset.key) || "");
  }

  function nameOf(asset) {
    return String(asset && (asset.filename || (asset.file && asset.file.name) || keyOf(asset)) || "asset");
  }

  function isReadError(error) {
    return error && (error.name === "NotReadableError" || error.name === "NotFoundError");
  }

  async function probe(asset, onSlow) {
    var file = asset && asset.file;
    if (!file || typeof file.slice !== "function") return null;
    try {
      var label = "Asset \"" + nameOf(asset) + "\"";
      await archiveIO.bounded(file.slice(0, 1).arrayBuffer(), label, archiveIO.budget(1), undefined, onSlow);
      return null;
    } catch (error) {
      if (isReadError(error)) return asset;
      throw error;
    }
  }

  async function find(assets, onSlow, omitted) {
    var checks = (assets || []).map(function (asset) {
      return omitted.has(keyOf(asset)) ? null : probe(asset, onSlow);
    });
    return (await Promise.all(checks)).filter(Boolean);
  }

  function unreadableError(assets) {
    var error = new Error(assets.map(function (asset) {
      return nameOf(asset) + " can no longer be read.";
    }).join(" "));
    error.unreadableAssets = assets.slice();
    return error;
  }

  function cancelledError() {
    var error = new Error("Saving was cancelled.");
    error.zoidiumSaveCancelled = true;
    return error;
  }

  function detach(asset, omitted) {
    if (!asset) return;
    omitted.set(keyOf(asset), nameOf(asset));
    if (!asset.file) return;
    if (typeof asset.url === "string" && asset.url.startsWith("blob:") && global.URL && typeof global.URL.revokeObjectURL === "function") {
      try { global.URL.revokeObjectURL(asset.url); } catch (_error) { /* best effort */ }
    }
    asset.file = null;
    asset.url = undefined;
  }

  function detachAll(assets, omitted) {
    for (const asset of assets) detach(asset, omitted);
    if (assets.length) global.ZoidiumAssets?.refresh?.();
  }

  function pickFiles(multiple) {
    return new Promise(function (resolve) {
      var input = global.document.createElement("input");
      input.type = "file";
      input.multiple = !!multiple;
      input.addEventListener("change", function () { resolve(Array.from(input.files || [])); }, { once: true });
      input.addEventListener("cancel", function () { resolve([]); }, { once: true });
      input.click();
    });
  }

  function notifyWrongFiles(files) {
    if (!files.length) return;
    try {
      global.dispatchEvent(new global.CustomEvent("zoidium:notification", {
        detail: {
          title: "Locate",
          message: files.join(", ") + (files.length === 1 ? " is" : " are") + " a different file. Choose the original file.",
        },
      }));
    } catch (_error) { /* Reporting must not interrupt saving. */ }
  }

  async function locateFiles(project, assets, files) {
    var byKey = new Map(assets.map(function (asset) { return [keyOf(asset), asset]; }));
    var wrong = [];
    for (const file of files) {
      var key = await PZ.asset.hash(file);
      var asset = byKey.get(key);
      if (!asset || project.assets.list[key] !== asset) {
        wrong.push(file.name || "chosen file");
        continue;
      }
      await project.assets.locate(file);
      try { await global.ZoidiumAssets?.reload?.(key); } catch (_error) { /* Saving only needs the attached bytes. */ }
    }
    notifyWrongFiles(wrong);
  }

  async function resolveAssets(editor, assets, options, omitted) {
    assets = Array.from(new Set(assets)).filter(function (asset) { return asset && asset.file; });
    if (!assets.length) return true;
    if (options && options.omitUnreadable) {
      // A backup leaves the open project alone: the file may come back, for
      // example when its drive is connected again.
      for (const asset of assets) omitted.set(keyOf(asset), nameOf(asset));
      return true;
    }
    if (!options || !options.interactive || !global.ZoidiumUI || typeof global.ZoidiumUI.choose !== "function") {
      throw unreadableError(assets);
    }
    var names = assets.map(nameOf);
    var answer = await global.ZoidiumUI.choose({
      title: assets.length === 1 ? names[0] + " can no longer be read" : assets.length + " files can no longer be read",
      message: (assets.length === 1 ? "" : names.join("\n") + "\n") +
        "Choose Locate to attach the original " + (assets.length === 1 ? "file" : "files") +
        " again, Save without " + (assets.length === 1 ? "it" : "them") +
        " to keep " + (assets.length === 1 ? "it" : "them") + " missing, or Cancel to stop saving.",
      choices: [
        { id: "locate", label: "Locate", primary: true },
        { id: "save-without", label: assets.length === 1 ? "Save without it" : "Save without them" },
        { id: "cancel", label: "Cancel" },
      ],
    });
    if (answer === "save-without") {
      detachAll(assets, omitted);
      return true;
    }
    if (answer !== "locate") throw cancelledError();
    var files = await pickFiles(assets.length > 1);
    if (!files.length) throw cancelledError();
    await locateFiles(editor.project, assets, files);
    return true;
  }

  async function resolveError(editor, error, assets, options, omitted) {
    var data = error && error.unreadableData;
    if (!data) return false;
    var copies = global.__zoidiumPickedFileCopies;
    var copy = copies && typeof copies.get === "function" ? copies.get(data) : null;
    var asset = (assets || []).find(function (entry) {
      return entry && (entry.file === data || (copy && entry.file === copy));
    });
    if (!asset) return false;
    var detachedCopy = copy && asset.file === copy && asset.file !== data;
    if (detachedCopy && !(await probe(asset))) return true;
    return resolveAssets(editor, [asset], options, omitted);
  }

  PZ.zoidium.projectUnreadableAssets = {
    find: find,
    resolveAssets: resolveAssets,
    resolveError: resolveError,
    isCancelled: function (error) { return Boolean(error && error.zoidiumSaveCancelled); },
  };
})(window);
