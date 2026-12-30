"use strict";

// Imported overlay footage (for example shockwave .mov files) is accepted by
// the native media import, but the probe in PZ.ui.media.prototype.loadVideo
// cannot decode every codec the container allows: ProRes 4444 with alpha and
// HEVC with alpha fail in Chrome/Brave/Windows builds, so the media item
// stays on "Loading..." with no explanation. The native probe has two gaps:
// it trusts canPlayType (which answers "" for video/quicktime even when the
// contained H.264 stream is playable, so playable .mov files never import),
// and it never listens for decode errors or bounds the wait, so an
// undecodable file either hangs the import promise forever or resolves to
// null and crashes PZ.media.load with a TypeError.
//
// This module wraps only loadVideo. The success path keeps the native probe
// sequence byte for byte (metadata, seek to 10% duration, thumbnail, clip
// fields), so supported videos load and render exactly as before. The only
// behavioral changes are: every video/* file is actually probed instead of
// trusting canPlayType, and a probe that fails with an element error warns
// once per asset through ZoidiumUI.notify and settles as an empty
// (audio-style) result so the import can continue. A probe still silent after
// a bounded time warns too but keeps waiting, so a slow valid file loads. Audio files
// passed to loadVideo resolve through the normal zero-dimension path and
// never warn. Video textures picked in a property play through PZ.schedule
// elements and fail silently, so a file chosen there runs the same probe once.
// When neither probe finds a stream, importAV returns null and PZ.media.load
// throws with its tile stuck on "Loading...". The import then yields an empty
// entry named after the file, so its tile can be deleted and undone as usual.
// The native audio probe has no error handler, so an undecodable file whose type
// passes canPlayType, such as HEVC .mp4, never settled. It settles empty now.
// The native probe also reports success for a video-only file, because an
// audio element accepts the container and stays silent. It now reads the
// container first and creates no audio clip for a file with no audio track.
// The native image probe has no error handler either. An image that the browser
// cannot decode, such as HEIC or TIFF, kept the tile on "Loading...", and a
// dropped one blocked every later drop. The Import button also passed files
// with an empty or unsupported type on as nothing, which threw. Both now warn
// and settle as the same empty entry.
const DEFAULT_PROBE_TIMEOUT_MS = 15000;

// A file recorded by MediaRecorder (browser screen and camera recorders save
// WebM this way) has no duration in its header, so Chrome reports Infinity
// until it has read to the end. The probes below compute the clip length from
// the duration and seek to a share of it, and a non-finite currentTime throws,
// so such a file stayed on "Loading..." forever (or, as audio, became a clip
// of infinite length). Seek far past the end to make the element read there,
// then continue once the duration is known. A file with a duration is
// unchanged.
const SEEK_PAST_END = 1e101;
function whenDurationKnown(element, next) {
  if (Number.isFinite(element.duration)) {
    next();
    return;
  }
  let done = false;
  const ready = function onDurationKnown() {
    if (done || !Number.isFinite(element.duration)) return;
    done = true;
    element.ondurationchange = null;
    element.onseeked = null;
    next();
  };
  element.ondurationchange = ready;
  element.onseeked = ready;
  element.currentTime = SEEK_PAST_END;
}

function buildDecodeWarning(filename) {
  return {
    title: "Video cannot be decoded",
    message: "This browser cannot decode \"" + filename +
      "\" (for example ProRes or HEVC .mov). Convert it to WebM (VP9, keeps transparency)" +
      " or MP4 (H.264) and import it again.",
  };
}

function buildImageWarning(filename) {
  return {
    title: "Image cannot be decoded",
    message: "This browser cannot decode \"" + filename + "\" (for example HEIC or TIFF)." +
      " Convert it to PNG or JPEG and import it again.",
  };
}

function buildFileWarning(filename) {
  return {
    title: "File cannot be imported",
    message: "\"" + filename + "\" is not a video, audio, image or .pz file.",
  };
}

function buildFailedImportEntry(file, asset) {
  return {
    properties: { name: file.name, icon: "wave" },
    data: [],
    baseType: "track",
    assets: asset ? [asset.key] : [],
  };
}

// Keeps the native audio probe's gate and clip fields, and adds the error path.
// probeAudioTrack(file) answers true/false/null for the container's audio
// stream; a false answer means the file is video-only, so the import creates
// no audio clip. Unknown answers keep the native element probe unchanged, so a
// readable audio stream is never dropped on a parse failure.
function createLoadAudio(document, probeAudioTrack) {
  return function loadAudioWithError(asset) {
    if (!asset || !asset.file || !asset.url) return undefined;
    const audio = document.createElement("audio");
    const support = audio.canPlayType(asset.file.type);
    if (support === "" || support === "no") return undefined;
    const probe = function probeWithElement() {
      return new Promise((resolve) => {
        audio.onloadeddata = function onAudioLoaded() {
          audio.onloadeddata = null;
          whenDurationKnown(audio, () => {
            const frames = Math.floor(30 * audio.duration);
            asset.length = audio.duration;
            audio.onerror = null;
            resolve({
              type: 1,
              start: 0,
              length: frames,
              offset: 0,
              properties: { name: asset.filename, media: asset.key },
            });
          });
        };
        audio.onerror = function onAudioError() {
          audio.onloadeddata = null;
          audio.ondurationchange = null;
          audio.onseeked = null;
          audio.onerror = null;
          audio.removeAttribute("src");
          audio.load();
          resolve(undefined);
        };
        audio.preload = "metadata";
        audio.src = asset.url;
      });
    };
    if (typeof probeAudioTrack !== "function") return probe();
    return Promise.resolve()
      .then(() => probeAudioTrack(asset.file))
      .then((hasAudio) => {
        if (hasAudio !== false) return probe();
        // A video-only container never needs an audio element; release the
        // gate element without touching the shared asset URL.
        try {
          audio.removeAttribute("src");
          audio.load();
        } catch (_error) {
          // Releasing an unused element cannot change the import.
        }
        return undefined;
      }, () => probe());
  };
}

// Keeps the native image import and settles it when the image fails.
function createLoadImage(createImage, original, onFailure) {
  return function loadImageWithError(asset) {
    const image = createImage();
    const failed = new Promise((resolve) => {
      image.onerror = function onImageError() {
        onFailure(asset);
        resolve(undefined);
      };
    });
    image.src = asset.url;
    return Promise.race([original.apply(this, arguments), failed]);
  };
}

// The native import returns nothing for a file it does not support.
function createImportFile(typed, original, onUnsupported) {
  return async function importFileWithFailedEntry(input) {
    const file = typed(input);
    const entry = await original.call(this, file);
    if (entry) return entry;
    onUnsupported(file);
    return buildFailedImportEntry(file);
  };
}

// Adding an Image layer opens its own file picker, and CM3 then waits only for
// the image to load. Try the file first: one that the browser cannot decode
// gives a warning, adds no asset, and leaves the list open for another choice.
function createImportImageLayer(original, decodes, onFailure) {
  return function importReadableImage() {
    const editor = this.editor;
    const picker = Object.create(editor, { showFilePicker: { value(onPicked, ...options) {
      editor.showFilePicker(async (event) => {
        const files = Array.from(event.currentTarget.files || []);
        if (!files.length) return;
        if (await decodes(files[0])) onPicked({ currentTarget: { files } });
        else onFailure(files[0]);
      }, ...options);
    } } });
    return original.call(Object.create(this, { editor: { value: picker } }));
  };
}

function canDecodeImage(host, file) {
  return new Promise((resolve) => {
    const image = new host.Image(), url = host.URL.createObjectURL(file);
    const finish = (readable) => {
      image.onload = image.onerror = null;
      host.URL.revokeObjectURL(url);
      resolve(readable);
    };
    image.onload = () => finish(image.width > 0 && image.height > 0);
    image.onerror = () => finish(false);
    image.src = url;
  });
}

function isAudioAsset(asset) {
  return Boolean(asset && asset.file && typeof asset.file.type === "string" &&
    asset.file.type.indexOf("audio/") === 0);
}

function warningKey(asset, filename) {
  if (asset && typeof asset.key === "string" && asset.key) return "key:" + asset.key;
  return "file:" + filename;
}

function displayName(asset) {
  if (asset && typeof asset.filename === "string" && asset.filename) return asset.filename;
  if (asset && typeof asset.key === "string" && asset.key) return asset.key;
  return "Unnamed video";
}

// Creates the loadVideo replacement. Dependencies are injected so node tests
// can drive the probe with a fake video element and fake timers:
// - document: needs createElement("video").
// - schedule/unschedule: setTimeout/clearTimeout equivalents.
// - generateThumbnail: (element, width, height) => Promise<blob>.
// - notify: (detail) => void, the ZoidiumUI.notify path.
// - probeTimeoutMs: bound for a local file that never reports metadata.
function createLoadVideoWithDecodeHint(dependencies) {
  const document = dependencies.document;
  const schedule = dependencies.schedule;
  const unschedule = dependencies.unschedule;
  const generateThumbnail = dependencies.generateThumbnail;
  const notify = dependencies.notify;
  const probeTimeoutMs = dependencies.probeTimeoutMs || DEFAULT_PROBE_TIMEOUT_MS;
  const warned = new Set();
  const onStatus = dependencies.onStatus || (() => {});
  let disposed = false;

  function markDisposed() {
    disposed = true;
  }

  async function onSeeked(video, asset, finish) {
    const duration = video.duration;
    const frames = Math.floor(30 * duration);
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (width !== 0 && height !== 0) {
      onStatus(asset, "ready");
      asset.length = duration;
      const scale = Math.min(330 / width, 186 / height);
      const thumbnail = await generateThumbnail(video, Math.round(width * scale), Math.round(height * scale));
      video.onseeked = null;
      finish({
        type: 0,
        start: 0,
        length: frames,
        offset: 0,
        properties: { name: asset.filename, media: asset.key },
        object: { type: 0, effects: [], properties: { resolution: [width, height] } },
        thumbnail,
      });
    } else {
      // Metadata arrived but there are no video dimensions: an audio file
      // offered to the video probe. Not a decode failure, so stay silent.
      onStatus(asset, "unknown");
      finish(undefined);
    }
  }

  function loadVideoWithDecodeHint(asset) {
    if (!asset || !asset.file || !asset.url) return undefined;
    return new Promise((resolve) => {
      const filename = displayName(asset);
      const key = warningKey(asset, filename);
      const audio = isAudioAsset(asset);
      const video = document.createElement("video");
      if (!audio) onStatus(asset, "loading");
      let settled = false;
      let timer = null;

      function cleanup() {
        if (timer !== null) {
          unschedule(timer);
          timer = null;
        }
        video.onerror = null;
        video.onloadedmetadata = null;
        video.onloadeddata = null;
        video.onseeked = null;
        video.ondurationchange = null;
        try {
          video.removeAttribute("src");
          if (typeof video.load === "function") video.load();
        } catch (_error) {
          // Releasing the probe must not change the settled result.
        }
      }

      function finish(value) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      }

      function warnOnce() {
        if (settled || disposed || audio || warned.has(key)) return;
        warned.add(key);
        try {
          notify(buildDecodeWarning(filename));
        } catch (_error) {
          // Reporting must not interrupt the import.
        }
      }

      video.onerror = function onVideoError() {
        if (!audio) onStatus(asset, "failed");
        warnOnce();
        finish(undefined);
      };
      const onMetadata = function onVideoMetadata() {
        video.onloadedmetadata = null;
        video.onloadeddata = null;
        whenDurationKnown(video, () => {
          if (settled) return;
          video.onseeked = function seeked() {
            onSeeked(video, asset, finish);
          };
          video.currentTime = 0.1 * video.duration;
        });
      };
      video.onloadedmetadata = onMetadata;
      video.onloadeddata = onMetadata;
      timer = schedule(function onProbeTimeout() {
        timer = null;
        // Metadata already arrived (dimensions known or readyState past
        // HAVE_NOTHING): the native seek path owns the outcome from here, so
        // neither warn nor settle and leave the load unchanged.
        if (video.videoWidth || video.videoHeight || video.readyState >= 1) return;
        // A slow but valid file may still load: warn, keep waiting, and let
        // the element's error or metadata decide the import.
        warnOnce();
      }, probeTimeoutMs);
      video.preload = "metadata";
      video.src = asset.url;
    });
  }

  // Choosing the file again is a new attempt, so a failure is reported again.
  function forgetWarning(asset) {
    warned.delete(warningKey(asset, displayName(asset)));
  }

  return { loadVideoWithDecodeHint, markDisposed, forgetWarning, warned };
}

const PICKED_FILE_COPY_LIMIT = 256 * 1024 * 1024;

// A picker File is a live handle to the disk path in Chromium. Read it once
// in the background and replace it with a detached File when that read is
// done; the asset can already be used from the original handle meanwhile.
function schedulePickedFileCopy(asset, file, host) {
  if (!asset || !file || !(file.size <= PICKED_FILE_COPY_LIMIT) ||
      typeof file.stream !== "function" || host.__zoidiumDisablePickedFileCopy === true ||
      typeof host.Response !== "function" || typeof host.File !== "function" ||
      !host.URL || typeof host.URL.createObjectURL !== "function") {
    return Promise.resolve(null);
  }
  return Promise.resolve().then(async () => {
    const blob = await new host.Response(file.stream()).blob();
    if (blob.size !== file.size) throw new Error("The picked file changed while it was copied.");
    const copy = new host.File([blob], file.name, { type: file.type, lastModified: file.lastModified });
    const copies = host.__zoidiumPickedFileCopies || (host.__zoidiumPickedFileCopies = new WeakMap());
    copies.set(file, copy);
    if (asset.file !== file) return null;
    const previousUrl = asset.url;
    asset.file = copy;
    asset.size = copy.size;
    asset.filename = copy.name;
    asset.url = host.URL.createObjectURL(copy);
    if (previousUrl && previousUrl !== asset.url && typeof host.URL.revokeObjectURL === "function") {
      host.URL.revokeObjectURL(previousUrl);
    }
    return copy;
  }).catch(() => null);
}

module.exports = {
  DEFAULT_PROBE_TIMEOUT_MS,
  SEEK_PAST_END,
  PICKED_FILE_COPY_LIMIT,
  whenDurationKnown,
  buildDecodeWarning,
  buildFailedImportEntry,
  createLoadAudio,
  createLoadImage,
  createImportFile,
  createImportImageLayer,
  isAudioAsset,
  createLoadVideoWithDecodeHint,
  schedulePickedFileCopy,
  activate(context) {
    const prototype = context.PZ && context.PZ.ui && context.PZ.ui.media && context.PZ.ui.media.prototype;
    const host = context.window;
    if (!prototype || typeof prototype.loadVideo !== "function" || !host || !host.document) return;
    const original = prototype.loadVideo;
    const generateThumbnail = prototype.generateThumbnail;
    const statuses = new WeakMap();
    const previousStatus = host.ZoidiumVideoDecodeStatus;
    const statusApi = { get: asset => statuses.get(asset), set(asset, status) {
      statuses.set(asset, status);
      if (host.dispatchEvent && host.CustomEvent) host.dispatchEvent(new host.CustomEvent("zoidium:asset-status", { detail: asset }));
    } };
    host.ZoidiumVideoDecodeStatus = statusApi;
    const installed = createLoadVideoWithDecodeHint({
      document: host.document,
      schedule: host.setTimeout.bind(host),
      unschedule: host.clearTimeout.bind(host),
      generateThumbnail: (element, width, height) => generateThumbnail.call(prototype, element, width, height),
      notify: (detail) => host.ZoidiumUI && host.ZoidiumUI.notify && host.ZoidiumUI.notify(detail),
      probeTimeoutMs: DEFAULT_PROBE_TIMEOUT_MS,
      onStatus(asset, status) {
        statuses.set(asset, status);
        if (host.dispatchEvent && host.CustomEvent) host.dispatchEvent(new host.CustomEvent("zoidium:asset-status", { detail: asset }));
      },
    });
    const probedAssets = new WeakMap();
    const importingFiles = new WeakSet();
    const replacement = function replacementLoadVideo(asset) {
      if (asset && asset.file) probedAssets.set(asset.file, asset);
      return installed.loadVideoWithDecodeHint(asset);
    };
    prototype.loadVideo = replacement;
    const originalLoadAudio = prototype.loadAudio;
    const loadAudio = createLoadAudio(host.document, host.ZoidiumVideoSeekPolicy && host.ZoidiumVideoSeekPolicy.probeAudioTrack);
    if (typeof originalLoadAudio === "function") prototype.loadAudio = loadAudio;
    const originalImportAV = prototype.importAV;
    const importAV = async function importAVWithFailedEntry(file) {
      importingFiles.add(file);
      const entry = await originalImportAV.apply(this, arguments);
      return entry || buildFailedImportEntry(file, probedAssets.get(file));
    };
    if (typeof originalImportAV === "function") prototype.importAV = importAV;
    const notify = detail => { try { host.ZoidiumUI?.notify?.(detail); } catch (_error) { /* Reporting must not interrupt the import. */ } };
    const originalLoadImage = prototype.loadImage;
    const loadImage = createLoadImage(() => new host.Image(), originalLoadImage,
      asset => notify(buildImageWarning(displayName(asset))));
    if (typeof originalLoadImage === "function") prototype.loadImage = loadImage;
    const originalImportImage = prototype.importImage;
    const importImage = async function importImageWithFailedEntry(file) {
      const entry = await originalImportImage.apply(this, arguments);
      return entry || buildFailedImportEntry(file, probedAssets.get(file));
    };
    if (typeof originalImportImage === "function") prototype.importImage = importImage;
    const originalImportFile = prototype.importFile;
    const importFile = createImportFile(file => host.ZoidiumAssetRegistryParts?.typedMediaFile?.(file) || file,
      originalImportFile, file => notify(buildFileWarning(file.name)));
    if (typeof originalImportFile === "function") prototype.importFile = importFile;
    const edit = context.PZ.ui.edit;
    const originalImageLayer = edit && edit.importImage;
    const imageLayer = createImportImageLayer(originalImageLayer, file => canDecodeImage(host, file),
      file => notify(buildImageWarning(file.name)));
    // The list of layer types holds its own reference to the native function.
    const replaceImageLayer = (from, to) => {
      if (typeof from !== "function" || edit.importImage !== from) return;
      edit.importImage = to;
      for (const entry of context.PZ.ui.objectTypes?.get(context.PZ.layer) || []) if (entry.data === from) entry.data = to;
    };
    replaceImageLayer(originalImageLayer, imageLayer);
    const assetList = context.PZ.assetList && context.PZ.assetList.prototype;
    const originalCreate = assetList && assetList.createFromFile;
    const createFromFile = async function createFromFileWithProbe(type, file) {
      const asset = await originalCreate.apply(this, arguments);
      // The list returns its existing asset for identical bytes, and that
      // asset keeps the file from the first import, so key by this file.
      if (file && asset) {
        probedAssets.set(file, asset);
        if (asset.file === file) schedulePickedFileCopy(asset, file, host);
      }
      if (type === context.PZ.asset.type.AV && file && asset) {
        installed.forgetWarning(asset);
        if (/^video\//.test(file.type || "") && !importingFiles.has(file)) installed.loadVideoWithDecodeHint(asset);
      }
      return asset;
    };
    if (typeof originalCreate === "function") assetList.createFromFile = createFromFile;
    const originalLocate = assetList && assetList.locate;
    const locate = async function locateWithCopy(file) {
      const result = await originalLocate.apply(this, arguments);
      const list = this && this.list;
      if (file && list) {
        for (const key of Object.keys(list)) {
          if (list[key] && list[key].file === file) {
            schedulePickedFileCopy(list[key], file, host);
            break;
          }
        }
      }
      return result;
    };
    if (typeof originalLocate === "function") assetList.locate = locate;
    context.lifecycle.onDispose(() => {
      installed.markDisposed();
      if (prototype.loadVideo === replacement) prototype.loadVideo = original;
      if (prototype.loadAudio === loadAudio) prototype.loadAudio = originalLoadAudio;
      if (prototype.importAV === importAV) prototype.importAV = originalImportAV;
      if (prototype.loadImage === loadImage) prototype.loadImage = originalLoadImage;
      if (prototype.importImage === importImage) prototype.importImage = originalImportImage;
      if (prototype.importFile === importFile) prototype.importFile = originalImportFile;
      if (originalImageLayer) replaceImageLayer(imageLayer, originalImageLayer);
      if (assetList && assetList.createFromFile === createFromFile) assetList.createFromFile = originalCreate;
      if (assetList && assetList.locate === locate) assetList.locate = originalLocate;
      if (host.ZoidiumVideoDecodeStatus === statusApi) {
        if (previousStatus) host.ZoidiumVideoDecodeStatus = previousStatus;
        else delete host.ZoidiumVideoDecodeStatus;
      }
    });
  },
};
