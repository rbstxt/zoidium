"use strict";

// Offers to import numbered PNG files as one image sequence. Every import path
// passes its files through `prepare` before it adds them to the project.

const { baseName, isZip, findSequences, sequenceName, readArchive, fileItem, itemFile, joinImages } = require("./sequence-files.js");

const NATIVE_ACCEPT = "video/*,audio/*,image/*,.pz";

function describe(entries) {
  return entries.map(({ sequence, archive }) => {
    const { members, missing } = sequence;
    const text = (archive ? baseName(archive.name) + ": " : "") + members.length + " numbered images, " + baseName(members[0].item.name) +
      " to " + baseName(members[members.length - 1].item.name) + ".";
    return missing ? text + " " + missing + (missing === 1 ? " number is" : " numbers are") + " missing. The image before a gap stays visible." : text;
  }).join("\n");
}

function install(context, PZ, records) {
  const host = context.window || globalThis;
  const document = context.document || host.document;
  const editor = () => host.CM || context.editor;
  const projectRate = () => Number(editor()?.project?.sequence?.properties?.rate?.get?.()) || 30;
  const notify = message => host.ZoidiumUI?.notify?.({ title: "Import", message });

  async function reencode(bytes) {
    const bitmap = await host.createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("An image of the sequence could not be converted.");
    return new Uint8Array(await blob.arrayBuffer());
  }

  // Resolves what `work` returns, "separate", or null after Cancel. The window
  // stays open while the images are joined, and shows the progress.
  function ask(entries, work) {
    const ui = host.ZoidiumUI;
    return new Promise((resolve, reject) => {
      const controller = new AbortController();
      let win = null, result = null, failure = null;
      win = ui.openWindow({
        id: "image-sequence-import", title: "Import image sequence", placement: "center",
        width: 420, height: 250, minWidth: 320, minHeight: 200, resizable: false, maximizable: false,
        collapsible: false, popout: false,
        mount(body, mounted) {
          const rate = ui.controls.number({ label: "Frame rate", value: projectRate(), min: 1, max: 240, step: 0.001, unit: "fps" });
          const status = ui.controls.note("");
          const description = ui.controls.note(describe(entries)).element;
          description.style.whiteSpace = "pre-line";
          body.append(description, rate.element, status.element);
          const cancel = { title: "Cancel", onClick: () => mounted.close() };
          mounted.setFooter([cancel,
            { title: "Separate images", onClick() { result = "separate"; mounted.close(); } },
            { title: "Import as sequence", variant: "primary", async onClick() {
              rate.input.blur();
              rate.setDisabled(true);
              mounted.setFooter([cancel]);
              try {
                result = await work(rate.get(), controller.signal, (done, total) => {
                  status.element.textContent = "Reading images: " + done + " / " + total;
                });
              } catch (error) { if (!controller.signal.aborted) failure = error; }
              if (!controller.signal.aborted) mounted.close();
            } },
          ]);
        },
        onClose() {
          controller.abort();
          if (failure) reject(failure); else resolve(result);
        },
      });
      if (!win) reject(new Error("The import window could not be opened."));
    });
  }

  function mayHoldSequence(files) {
    return Boolean(host.ZoidiumUI?.openWindow && host.createImageBitmap) &&
      (files.some(isZip) || findSequences(files.map(fileItem)).length > 0);
  }

  // Returns the files to import, or null when the user cancelled.
  async function prepare(input) {
    const files = Array.from(input || []);
    if (!mayHoldSequence(files)) return files;
    const entries = findSequences(files.map(fileItem)).map(sequence => ({ sequence, archive: null }));
    const archives = [];
    try {
      for (const file of files.filter(isZip)) {
        const items = await readArchive(file);
        const found = findSequences(items);
        if (!found.length) continue;
        archives.push({ file, items });
        entries.push(...found.map(sequence => ({ sequence, archive: file, many: found.length > 1 })));
      }
      if (!entries.length) return files;
      const answer = await ask(entries, async (rate, signal, onProgress) => {
        const joined = [];
        for (const { sequence, archive, many } of entries) {
          joined.push(await joinImages(sequence, { rate, signal, onProgress, reencode,
            name: sequenceName(sequence, many ? null : archive?.name) }));
        }
        return joined;
      });
      if (!answer) return null;
      const rest = files.filter(file => !archives.some(entry => entry.file === file));
      const items = archives.flatMap(entry => entry.items);
      if (answer === "separate") return [...rest, ...await Promise.all(items.map(itemFile))];
      const used = new Set(entries.flatMap(({ sequence }) => sequence.members.map(member => member.item.file || member.item)));
      return [...rest.filter(file => !used.has(file)),
        ...await Promise.all(items.filter(item => !used.has(item)).map(itemFile)), ...answer];
    } catch (error) {
      notify(error?.message || String(error));
      return null;
    }
  }

  const api = { prepare };
  host.ZoidiumImageSequences = api;
  context.lifecycle.onDispose(() => { if (host.ZoidiumImageSequences === api) delete host.ZoidiumImageSequences; });

  // The Import button of the Media panel hands its files to a native function
  // that adds them at once. Ask first, then use the shared import.
  const prototype = PZ.ui?.editor?.prototype, nativePicker = prototype?.showFilePicker;
  if (nativePicker) {
    const showFilePicker = function showFilePickerWithSequences(onPicked, accept, multiple) {
      if (accept !== NATIVE_ACCEPT || !multiple) return nativePicker.apply(this, arguments);
      return nativePicker.call(this, event => {
        const files = Array.from(event.currentTarget.files || []), assets = host.ZoidiumAssets;
        if (!assets?.import || !mayHoldSequence(files)) return onPicked(event);
        const project = this.project;
        void prepare(files).then(async prepared => {
          if (!prepared || this.project !== project) return;
          const archives = prepared.filter(file => /\.pz$/i.test(file.name));
          if (archives.length) onPicked({ currentTarget: { files: archives } });
          const result = await assets.import(prepared.filter(file => !archives.includes(file)));
          if (result?.errors?.length) notify(result.errors.map(error => error.message || String(error)).join(" "));
        }).catch(error => notify(error?.message || String(error)));
      }, accept + ",.zip", multiple);
    };
    prototype.showFilePicker = showFilePicker;
    context.lifecycle.onDispose(() => { if (prototype.showFilePicker === showFilePicker) prototype.showFilePicker = nativePicker; });
  }

  // CM3 gives every image five seconds. A sequence gets its own length.
  const media = PZ.ui?.media?.prototype, nativeLoad = media?.loadImage;
  if (nativeLoad) {
    const loadImage = async function loadImageSequence(asset) {
      const clip = await nativeLoad.apply(this, arguments);
      if (!clip || !records.isApngAsset(asset) || !asset.file) return clip;
      const seconds = await records.sequenceSeconds(asset.file).catch(() => 0);
      if (seconds) clip.length = Math.max(1, Math.round(seconds * projectRate()));
      return clip;
    };
    media.loadImage = loadImage;
    context.lifecycle.onDispose(() => { if (media.loadImage === loadImage) media.loadImage = nativeLoad; });
  }
}

module.exports = { install };
