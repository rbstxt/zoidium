"use strict";

// Animated GIF support for Zoidium.
//
// Decoder design is a port of the gif.js decoder from DaviFX's OpenZoid
// (https://www.youtube.com/@davifxarts): GIF87a/89a, LZW, interlace,
// palettes, transparency and disposal modes 0-3 composited on a scratch
// buffer, per-frame canvases, 0-1 cs delays replaced by 100 ms, and caps
// of 512 frames / 64 megapixels. The integration below is a Zoidium rewrite:
// instead of seeking every GIF by project-global time, each consumer texture
// is driven by the time local to the clip that uses it.
//
// Time base: the shown frame is a pure function of media time. For a texture
// used inside a clip, media time is clip.properties.time.get(localFrame),
// where localFrame is the frame already relative to the clip start that CM3
// passes down through layer/object/material update() (the same mapping CM3
// expressions use). This includes the clip offset, trims and retime
// keyframes. Where no clip ancestor exists, media time falls back to project
// time (project frame / sequence rate). GIFs loop. No wall clock, no frame
// counters and no Math.random are involved, so seeking any frame in any
// order renders the same image.
//
// Export safety: decoding replaces data.loading with the decode promise, so
// the existing material/layer prepare() chains await the decoded frames and
// an exported frame never contains the 1x1 placeholder.
//
// Image sequences are stored as one animated PNG (apng.js). Their frames are
// decoded when they are needed (sequence-record.js). An export waits for each
// frame: layer.prepare() decodes the frame of its clock, and a render that drew
// another one, as a shutter sample can, reports it and is drawn again.

const GifSupport = (() => {
  const directRequire = typeof require === "function" ? require : null;
  let decoder = null, sequences = null, frameCaches = null, sequenceImport = null;

  function loadDecoder(context) {
    const createRequire = context?.apis?.modules?.createRequire || globalThis.ZoidiumPluginApis?.modules?.createRequire;
    const load = typeof createRequire === "function" && typeof context?.getAsset === "function"
      ? createRequire(context.getAsset, { root: "./plugins/gif-support/" }) : decoder ? null : directRequire;
    if (load) {
      decoder = load("./gif-decoder.js");
      sequences = load("./sequence-record.js");
      frameCaches = load("./frame-cache.js");
      sequenceImport = load("./sequence-import.js");
    }
    if (!decoder) throw new Error("Animated GIF needs its decoder module.");
    return decoder;
  }

  const DEFAULT_RATE = 30;
  // three.js ClampToEdgeWrapping and LinearFilter.
  const CLAMP = 1001, LINEAR = 1006;

  // Assets and undo history own decoded data. Iteration must not keep a
  // removed asset, layer, or texture consumer alive.
  function weakEntries() {
    let references = new WeakMap();
    const entries = new Set();
    return {
      add(value) { if (!references.has(value)) { const ref = new WeakRef(value); references.set(value, ref); entries.add(ref); } },
      has(value) { return references.has(value); },
      delete(value) { entries.delete(references.get(value)); references.delete(value); },
      clear() { entries.clear(); references = new WeakMap(); },
      hasAny() {
        for (const ref of entries) {
          if (ref.deref()) return true;
          entries.delete(ref);
        }
        return false;
      },
      *[Symbol.iterator]() {
        for (const ref of entries) { const value = ref.deref(); if (value) yield value; else entries.delete(ref); }
      },
    };
  }

  const state = {
    active: false,
    installation: null,
    PZ: null,
    ImageAsset: null,
    Layer: null,
    Clip: null,
    cache: null,
    exporting: new WeakSet(),
    missing: null,
    originals: null,
    patched: null,
    records: weakEntries(),
    wrappers: weakEntries(),
    consumers: new WeakMap(),
    consumerEntries: weakEntries(),
    epoch: 0,
    project: null,
    projectHooks: [],
    editor: null,
    clock: null,
  };

  function defaultCreateCanvas(width, height, doc) {
    return loadDecoder().defaultCreateCanvas(width, height, doc);
  }

  function hasCanvas2D(doc) {
    try {
      const canvas = defaultCreateCanvas(1, 1, doc);
      const ctx = canvas && canvas.getContext && canvas.getContext("2d");
      return Boolean(ctx && typeof ctx.createImageData === "function" && typeof ctx.putImageData === "function");
    } catch (_error) {
      return false;
    }
  }

  function decode(buffer, createCanvas) {
    return loadDecoder().decode(buffer, createCanvas);
  }

  function pickFrameIndex(cumulative, total, time) {
    return loadDecoder().pickFrameIndex(cumulative, total, time);
  }

  function isGifAsset(asset) {
    return loadDecoder().isGifAsset(asset);
  }

  // Same URL adjustment the stock image decoder uses for hosted assets.
  function assetURL(asset) {
    const url = asset.url;
    if (typeof url !== "string" || !url) return null;
    return url.startsWith("/assets") ? url.substring(1) : url;
  }

  function fetchBytes(url, asset) {
    const io = globalThis.ZoidiumAssetRegistryParts?.fetch;
    if (io && asset?.source === (state.PZ.asset.source.PRESET ?? 3)) {
      return io.retry(() => io.response(asset));
    }
    if (typeof fetch === "function") {
      return fetch(url).then((response) => {
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.arrayBuffer();
      });
    }
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("GET", url);
      request.responseType = "arraybuffer";
      request.onload = () => {
        if (request.status !== 0 && (request.status < 200 || request.status >= 300)) {
          reject(new Error("HTTP " + request.status));
          return;
        }
        resolve(request.response);
      };
      request.onerror = () => reject(new Error("network error"));
      request.send();
    });
  }

  function currentFrameIndex(wrapper) {
    return typeof wrapper.__gifFrame === "number" ? wrapper.__gifFrame : 0;
  }

  // With a mipmap filter, three.js shrinks each frame to a power of two. Only
  // textures that repeat need such a size in WebGL 1. Give those the nearest
  // size, drawn smoothly, and keep the exact pixels for the others.
  const repeated = new WeakMap();
  function sequenceImage(texture, frame) {
    texture.minFilter = LINEAR;
    if (texture.wrapS === CLAMP && texture.wrapT === CLAMP) return frame;
    const [width, height] = [frame.width, frame.height].map(size => Math.min(4096, 2 ** Math.round(Math.log2(size))));
    if (width === frame.width && height === frame.height) return frame;
    let canvas = repeated.get(texture);
    if (canvas?.width !== width || canvas.height !== height) {
      canvas = defaultCreateCanvas(width, height, state.PZ?.__gifDocument);
      repeated.set(texture, canvas);
    }
    const context = canvas.getContext("2d");
    context.imageSmoothingQuality = "high";
    context.clearRect(0, 0, width, height);
    context.drawImage(frame, 0, 0, width, height);
    return canvas;
  }

  function applyFrameToWrapper(wrapper, index) {
    const record = wrapper.data && wrapper.data.gif;
    if (!record || !record.frames || index < 0 || index >= record.frames.length) return;
    const ready = !record.lazy || record.has(index);
    if (wrapper.__gifFrame === index && wrapper.__gifApplied) {
      // Keep the visible frame in the cache, and the next ones ready.
      if (record.lazy) void record.frames[index].canvas;
      return;
    }
    const canvas = record.frames[index].canvas;
    const textures = wrapper.__gifTextures;
    const missing = ready ? null : state.missing;
    const same = !ready && !missing && wrapper.__gifShown === canvas;
    wrapper.__gifFrame = index;
    wrapper.__gifApplied = ready;
    wrapper.__gifShown = canvas;
    if (!textures || same) return;
    for (let i = textures.length - 1; i >= 0; i--) {
      try {
        // three.js calls onUpdate after the upload, so only for a texture
        // that the render draws.
        if (record.lazy) {
          textures[i].onUpdate = missing ? () => missing.push(() => record.ensure(index)) : null;
          textures[i].image = sequenceImage(textures[i], canvas);
        } else textures[i].image = canvas;
        textures[i].needsUpdate = true;
      } catch (_error) {
        textures.splice(i, 1);
      }
    }
  }

  function refreshWrappersForRecord(record) {
    for (const wrapper of state.wrappers) {
      try {
        if (wrapper.data && wrapper.data.gif === record) {
          wrapper.__gifApplied = false;
          wrapper.__gifShown = null;
          applyFrameToWrapper(wrapper, Math.min(currentFrameIndex(wrapper), record.frames.length - 1));
        }
      } catch (_error) {
        // A dead consumer must never break decoding for the rest.
      }
    }
  }

  function dataInCurrentProject(data) {
    if (!state.editor) return true;
    const list = state.editor.project?.assets?.list;
    if (!list) return false;
    for (const asset of Object.values(list)) {
      if (asset?.data?.get?.(state.ImageAsset) === data) return true;
    }
    return false;
  }

  // A frame that the preview shows late arrived. Draw it.
  function frameArrived() {
    globalThis.ZoidiumFramePacing?.invalidate?.(null, "image-sequence");
  }

  async function decodeRecord(url, asset, doc) {
    const createCanvas = (width, height) => defaultCreateCanvas(width, height, doc);
    if (!sequences.isApngAsset(asset)) return decode(await fetchBytes(url, asset), createCanvas);
    const file = asset.file && typeof asset.file.slice === "function" ? asset.file : new Blob([await fetchBytes(url, asset)]);
    state.cache ||= frameCaches.createFrameCache({ onReady: frameArrived });
    return sequences.loadSequence(globalThis, file, state.cache, createCanvas);
  }

  function decodeGifBrowser() {
    const source = this;
    const data = this.data;
    const doc = state.PZ && state.PZ.__gifDocument ? state.PZ.__gifDocument : undefined;
    const placeholder = defaultCreateCanvas(1, 1, doc);
    for (const previous of state.records) if (previous.data === data) state.records.delete(previous);
    const record = { data, frames: null, cumulative: null, total: 0 };
    data.image = placeholder;
    data.gif = record;
    data.loading = new Promise((resolve) => {
      const finishEmpty = (message) => {
        if (message) console.warn(message);
        resolve();
      };
      const asset = source.asset || {};
      const kind = sequences.isApngAsset(asset) ? "image sequence" : "GIF";
      const url = assetURL(asset);
      if (!url) {
        finishEmpty("Missing texture asset: " + (asset.filename || asset.sha256 || "unknown"));
        return;
      }
      decodeRecord(url, asset, doc).then(
        (decoded) => {
          if (data.gif !== record) { resolve(); return; }
          if (!decoded) {
            finishEmpty("Failed to decode " + kind + ": " + (asset.filename || asset.sha256 || "unknown"));
            return;
          }
          for (const key of ["frames", "cumulative", "total", "lazy", "pick", "has", "ensure", "prepare", "warm"]) record[key] = decoded[key];
          data.image = decoded.frames[0].canvas;
          if (dataInCurrentProject(data)) {
            state.records.add(record);
            state.epoch++;
            refreshWrappersForRecord(record);
          }
          resolve();
        },
        () => finishEmpty("Failed to load " + kind + ": " + (asset.filename || asset.sha256 || "unknown"))
      );
    });
  }

  // Warn-once trackers for per-frame hot paths below (WeakSets so dead
  // wrappers and records never pin memory); each failure still recovers.
  const warnedSeekWrappers = new WeakSet();
  const warnedRenderRecords = new WeakSet();

  // Following a parent would visit the whole project and use up the budget
  // before the images of this layer.
  const SKIP_KEYS = {
    parent: true,
    _parent: true,
    parentObject: true,
    parentProject: true,
    parentLayer: true,
    threeObj: true,
    composite: true,
    pass: true,
    __gifTextures: true,
  };

  // Collects every live PZ.asset.image wrapper under a layer without any
  // per-material-type knowledge. Bounded (depth + node budget) and skips
  // host back-pointers and THREE subtrees.
  function collectImageWrappers(root, consumer) {
    const found = [];
    if (!root || !state.ImageAsset) return found;
    const seen = new Set();
    const stack = [{ value: root, depth: 0, nested: false }];
    let budget = 5000;
    while (stack.length && budget > 0) {
      const { value, depth, nested: inside } = stack.pop();
      if (!value || (typeof value !== "object" && typeof value !== "function")) continue;
      if (seen.has(value)) continue;
      seen.add(value);
      budget--;
      // A layer inside this one updates its own images with its own clock.
      const nested = inside || value !== root && typeof state.Layer === "function" && value instanceof state.Layer;
      for (const key of ["onListChanged", "onParentChanged", "onChanged", "onExpressionChanged", "onAnimatedChanged"]) {
        const signal = value[key];
        if (!signal?.watch || !signal?.unwatch || consumer.hooks.has(signal)) continue;
        signal.watch(consumer.invalidate);
        consumer.hooks.add(signal);
      }
      if (value instanceof state.ImageAsset) {
        if (value.data?.gif) {
          found.push(value);
          if (!nested && value.data.gif.lazy) consumer.own.add(value);
          if (value.__gifTextures?.length) state.wrappers.add(value);
        }
        continue;
      }
      if (depth >= 16) continue;
      if (ArrayBuffer.isView(value)) continue;
      // three.js geometry never holds an image wrapper, and reading the
      // deprecated BufferAttribute.length getter logs a warning per call.
      if (value.isBufferAttribute || value.isInterleavedBufferAttribute || value.isBufferGeometry || value.isGeometry) continue;
      if (typeof value.length === "number" && typeof value !== "string") {
        // Array or array-like list (PZ.objectList included).
        const length = value.length;
        if (length >= 0 && length <= 100000) {
          for (let i = length - 1; i >= 0; i--) {
            try {
              stack.push({ value: value[i], depth: depth + 1, nested });
            } catch (_error) {
              // An unreadable index ends this list; other branches still scan.
              break;
            }
          }
        }
        continue;
      }
      if (value instanceof Map || value instanceof Set || value instanceof Promise) continue;
      const isPlainish = value.constructor === Object || value.constructor === undefined;
      if (!isPlainish && typeof value !== "function") {
        // Still descend into CM3 host objects (layers, materials, effects,
        // property lists) but never into DOM nodes or canvases.
        const tag = typeof value.nodeType === "number" ? value.nodeType : -1;
        if (tag >= 0) continue;
      }
      let keys = null;
      try {
        keys = Object.keys(value);
      } catch (_error) {
        // An unreadable object is skipped; the walk continues.
        continue;
      }
      for (let i = keys.length - 1; i >= 0; i--) {
        const key = keys[i];
        if (SKIP_KEYS[key]) continue;
        let child = null;
        try {
          child = value[key];
        } catch (_error) {
          // A throwing host getter is skipped; the walk continues.
          continue;
        }
        if (child && (typeof child === "object" || typeof child === "function")) {
          stack.push({ value: child, depth: depth + 1, nested });
        }
      }
    }
    return found;
  }

  function projectMediaTime() {
    const clock = state.clock;
    if (!clock || !(clock.rate > 0) || typeof clock.frame !== "number") return null;
    return clock.frame / clock.rate;
  }

  function layerMediaTime(layer, localFrame) {
    try {
      if (state.Clip && typeof layer.tryGetParentOfType === "function") {
        const clip = layer.tryGetParentOfType(state.Clip);
        if (clip && clip.properties && clip.properties.time && typeof clip.properties.time.get === "function") {
          const mediaTime = clip.properties.time.get(localFrame);
          if (typeof mediaTime === "number" && isFinite(mediaTime)) return mediaTime;
        }
      }
    } catch (_error) {
      // Fall through to project time.
    }
    return projectMediaTime();
  }

  function clearConsumers() {
    for (const consumer of state.consumerEntries) {
      for (const signal of consumer.hooks) signal.unwatch(consumer.invalidate);
    }
    state.consumerEntries.clear();
    state.consumers = new WeakMap();
  }

  function syncProject() {
    const project = state.editor?.project || null;
    if (state.project === project) return;
    for (const [signal, callback] of state.projectHooks) signal.unwatch(callback);
    state.projectHooks = [];
    clearConsumers();
    state.cache?.clear();
    state.project = project;
    state.epoch++;
    const invalidate = () => { state.epoch++; };
    for (const signal of [project?.ui?.onChanged, project?.assets?.onAssetCreated, project?.assets?.onAssetRemoved]) {
      if (!signal?.watch || !signal?.unwatch) continue;
      signal.watch(invalidate); state.projectHooks.push([signal, invalidate]);
    }
    // Old projects still own their data, but no longer take part in rendering.
    const data = new Set();
    if (project?.assets?.list) {
      for (const asset of Object.values(project.assets.list)) {
        const item = asset?.data?.get?.(state.ImageAsset);
        if (item) data.add(item);
      }
    }
    for (const record of state.records) if (!data.has(record.data)) state.records.delete(record);
    for (const wrapper of state.wrappers) if (!data.has(wrapper.data)) state.wrappers.delete(wrapper);
    for (const item of data) if (item?.gif?.frames) state.records.add(item.gif);
  }

  function consumerOf(layer) {
    syncProject();
    // Texture registration invalidates the ownership cache synchronously.
    // Ordinary frame evaluation only visits this layer's registered consumers.
    if (!state.records.hasAny()) return null;
    let consumer = state.consumers.get(layer);
    if (!consumer) {
      consumer = { epoch: -1, dirty: true, hooks: new Set(), wrappers: [], own: new Set() };
      consumer.invalidate = () => { consumer.dirty = true; };
      state.consumers.set(layer, consumer); state.consumerEntries.add(consumer);
    }
    if (consumer.dirty || consumer.epoch !== state.epoch) {
      for (const signal of consumer.hooks) signal.unwatch(consumer.invalidate);
      consumer.hooks.clear();
      consumer.own.clear();
      consumer.wrappers = collectImageWrappers(layer, consumer);
      consumer.epoch = state.epoch; consumer.dirty = false;
    }
    return consumer.wrappers.length ? consumer : null;
  }

  async function prepareLayerWrappers(layer, localFrame) {
    if (!state.cache) return;
    const consumer = consumerOf(layer);
    if (!consumer || !consumer.own.size) return;
    const mediaTime = layerMediaTime(layer, localFrame);
    if (!Number.isFinite(mediaTime)) return;
    await Promise.all(Array.from(consumer.own, wrapper => wrapper.data.gif.prepare(mediaTime)));
  }

  function seekLayerWrappers(layer, localFrame) {
    const consumer = consumerOf(layer);
    if (!consumer) return;
    const mediaTime = layerMediaTime(layer, localFrame);
    if (mediaTime === null || mediaTime === undefined || !isFinite(mediaTime)) return;
    const wrappers = consumer.wrappers;
    for (const wrapper of wrappers) {
      try {
        const record = wrapper.data && wrapper.data.gif;
        if (!record || !record.frames || record.frames.length < 2 || !(record.total > 0)) continue;
        if (!record.lazy) applyFrameToWrapper(wrapper, pickFrameIndex(record.cumulative, record.total, mediaTime));
        else if (consumer.own.has(wrapper)) {
          const index = record.pick(mediaTime);
          applyFrameToWrapper(wrapper, index);
          if (index === 0 && !state.missing) record.warm?.();
        }
      } catch (_error) {
        // One bad consumer must never break the frame.
        if (!warnedSeekWrappers.has(wrapper)) {
          warnedSeekWrappers.add(wrapper);
          console.warn("[Zoidium] gif-support: skipping an unreadable image consumer", _error);
        }
      }
    }
  }

  function readRate(sequence) {
    try {
      const rate = sequence.properties.rate.get();
      if (typeof rate === "number" && rate > 0 && isFinite(rate)) return rate;
    } catch (_error) {
      // Use the default below.
    }
    return DEFAULT_RATE;
  }

  function restoreOriginals() {
    const originals = state.originals;
    const patched = state.patched;
    if (!originals || !patched) return;
    try {
      if (originals.ImageAsset && state.ImageAsset === originals.ImageAsset) {
        const prototype = originals.ImageAsset.prototype;
        if (prototype.decodeBrowser === patched.decodeBrowser) {
          prototype.decodeBrowser = originals.decodeBrowser;
        }
        if (prototype.getTexture === patched.getTexture) {
          prototype.getTexture = originals.getTexture;
        }
      }
      if (originals.Layer && originals.Layer.prototype.update === patched.layerUpdate) {
        originals.Layer.prototype.update = originals.layerUpdate;
      }
      if (patched.layerPrepare && originals.Layer.prototype.prepare === patched.layerPrepare) {
        originals.Layer.prototype.prepare = originals.layerPrepare;
      }
      if (originals.compositor && originals.compositor.prototype.renderSequence === patched.renderSequence) {
        originals.compositor.prototype.renderSequence = originals.renderSequence;
      }
    } catch (_error) {
      // Restore is best-effort; the host keeps working either way.
    }
  }

  async function activate(context) {
    if (state.active) return;
    loadDecoder(context);
    const host = (context.PZ || (typeof window !== "undefined" ? window.PZ : null) || {});
    const doc = context.document || (typeof document !== "undefined" ? document : null);

    const ImageAsset = host.asset && host.asset.image;
    if (!ImageAsset || !ImageAsset.prototype ||
        typeof ImageAsset.prototype.decodeBrowser !== "function" ||
        typeof ImageAsset.prototype.getTexture !== "function") {
      throw new Error("Animated GIF requires PZ.asset.image with decodeBrowser/getTexture.");
    }
    if (!hasCanvas2D(doc)) {
      throw new Error("Animated GIF requires a 2D canvas context.");
    }
    const Layer = host.layer;
    if (!Layer || !Layer.prototype || typeof Layer.prototype.update !== "function") {
      throw new Error("Animated GIF requires PZ.layer with update().");
    }
    const compositor = host.compositor;
    const hasRenderSequence = Boolean(
      compositor && compositor.prototype && typeof compositor.prototype.renderSequence === "function"
    );

    const installation = { active: true };
    state.installation = installation;
    context.lifecycle.onDispose(() => {
      if (state.installation === installation) deactivate();
    });
    state.PZ = host;
    state.editor = context.editor || context.window?.CM || null;
    try {
      host.__gifDocument = doc;
    } catch (_error) {
      // Non-extensible host; fall back to the global document at call time.
    }

    state.ImageAsset = ImageAsset;
    state.Clip = host.clip || null;
    state.Layer = Layer;
    state.originals = {
      ImageAsset,
      Layer,
      compositor: hasRenderSequence ? compositor : null,
      decodeBrowser: ImageAsset.prototype.decodeBrowser,
      getTexture: ImageAsset.prototype.getTexture,
      layerUpdate: Layer.prototype.update,
      layerPrepare: typeof Layer.prototype.prepare === "function" ? Layer.prototype.prepare : null,
      renderSequence: hasRenderSequence ? compositor.prototype.renderSequence : null,
    };
    state.patched = {};

    const originalDecodeBrowser = state.originals.decodeBrowser;
    const originalGetTexture = state.originals.getTexture;
    const originalLayerUpdate = state.originals.layerUpdate;
    const originalLayerPrepare = state.originals.layerPrepare;
    const originalRenderSequence = state.originals.renderSequence;

    function patchedDecodeBrowser() {
      if (!installation.active) {
        return originalDecodeBrowser.apply(this, arguments);
      }
      let asset = null;
      try {
        asset = this.asset;
      } catch (_error) {
        asset = null;
      }
      if (!isGifAsset(asset) && !sequences.isApngAsset(asset)) {
        return originalDecodeBrowser.apply(this, arguments);
      }
      return decodeGifBrowser.call(this);
    }

    function patchedGetTexture() {
      const texture = originalGetTexture.apply(this, arguments);
      if (!installation.active) return texture;
      try {
        const record = this.data && this.data.gif;
        if (!record) return texture;
        if (!this.__gifTextures) this.__gifTextures = [];
        if (this.__gifTextures.indexOf(texture) < 0) { this.__gifTextures.push(texture); state.epoch++; }
        state.wrappers.add(this);
        if (record.frames) state.records.add(record);
        if (record.frames && record.frames.length) {
          const index = Math.min(currentFrameIndex(this), record.frames.length - 1);
          this.__gifApplied = false;
          this.__gifShown = null;
          applyFrameToWrapper(this, index);
          // The caller chooses the wrap mode next. Apply the frame again then.
          if (record.lazy) this.__gifApplied = false;
        }
        if (texture && typeof texture.addEventListener === "function") {
          const wrapper = this;
          texture.addEventListener("dispose", function onGifTextureDispose() {
            try {
              const list = wrapper.__gifTextures;
              if (list) {
                const at = list.indexOf(texture);
                if (at >= 0) list.splice(at, 1);
                if (list.length === 0) {
                  state.wrappers.delete(wrapper);
                  state.epoch++;
                  let live = false;
                  for (const item of state.wrappers) if (item.data?.gif === record) { live = true; break; }
                  if (!live) state.records.delete(record);
                }
              }
            } catch (_error) {
              // Disposal cleanup is best-effort.
            }
          });
        }
      } catch (_error) {
        // Texture bookkeeping must never break material creation.
        console.warn("[Zoidium] gif-support: GIF texture bookkeeping failed", _error);
      }
      return texture;
    }

    function patchedLayerUpdate() {
      const frame = arguments.length ? arguments[0] : undefined;
      const result = originalLayerUpdate.apply(this, arguments);
      if (!installation.active) return result;
      try {
        if (typeof frame === "number" && isFinite(frame)) seekLayerWrappers(this, frame);
      } catch (_error) {
        // Seeking must never break layer updates.
      }
      return result;
    }

    async function patchedLayerPrepare(frame, context) {
      const result = await originalLayerPrepare.apply(this, arguments);
      if (!installation.active || !Number.isFinite(frame)) return result;
      const strict = Boolean(context?.exportPolicy);
      if (strict && context.compositor) state.exporting.add(context.compositor);
      try {
        await prepareLayerWrappers(this, frame);
      } catch (error) {
        // The preview keeps the last readable image. An export must not.
        if (strict) throw new Error("An image of a sequence could not be decoded: " + (error?.message || error));
      }
      return result;
    }

    // Core draws an export frame again after this promise settles.
    function drawWithFrames(compositor, args) {
      const missing = state.exporting.has(compositor) ? [] : null;
      const outer = state.missing;
      state.missing = missing;
      compositor.zoidiumMissingInputs = null;
      try { return originalRenderSequence.apply(compositor, args); } finally {
        state.missing = outer;
        if (missing?.length) compositor.zoidiumMissingInputs = Promise.all(missing.map(load => load()));
        else state.cache?.endRender();
      }
    }

    function patchedRenderSequence() {
      if (installation.active) {
        try {
          syncProject();
          const sequence = this._sequence;
          if (sequence) {
            const rate = readRate(sequence);
            const frame = arguments.length ? arguments[0] : NaN;
            if (typeof frame === "number" && isFinite(frame)) {
              state.clock = { frame, rate };
              // Fallback for direct data.image readers (no clip context):
              // project-time frame, deterministic per exported frame.
              const mediaTime = frame / rate;
              for (const record of state.records) {
                if (record.data.gif !== record) { state.records.delete(record); continue; }
                try {
                  if (!record.lazy && record.frames && record.frames.length > 1 && record.total > 0) {
                    const canvas = record.frames[pickFrameIndex(record.cumulative, record.total, mediaTime)].canvas;
                    if (record.data.image !== canvas) record.data.image = canvas;
                  }
                } catch (_error) {
                  // One bad record must never break the render.
                  if (!warnedRenderRecords.has(record)) {
                    warnedRenderRecords.add(record);
                    console.warn("[Zoidium] gif-support: skipping an unreadable GIF record during render", _error);
                  }
                }
              }
            }
          }
        } catch (_error) {
          // Clock capture must never break rendering.
        }
      }
      return installation.active ? drawWithFrames(this, arguments) : originalRenderSequence.apply(this, arguments);
    }

    state.patched.decodeBrowser = patchedDecodeBrowser;
    state.patched.getTexture = patchedGetTexture;
    state.patched.layerUpdate = patchedLayerUpdate;
    state.patched.layerPrepare = originalLayerPrepare ? patchedLayerPrepare : null;
    state.patched.renderSequence = hasRenderSequence ? patchedRenderSequence : null;

    try {
      ImageAsset.prototype.decodeBrowser = patchedDecodeBrowser;
      ImageAsset.prototype.getTexture = patchedGetTexture;
      Layer.prototype.update = patchedLayerUpdate;
      if (originalLayerPrepare) Layer.prototype.prepare = patchedLayerPrepare;
      if (hasRenderSequence) compositor.prototype.renderSequence = patchedRenderSequence;
    } catch (error) {
      deactivate();
      throw error;
    }
    state.active = true;
    syncProject();
    sequenceImport.install(context, host, sequences);
    const assets = context.apis?.assets || context.window?.ZoidiumAssets || globalThis.ZoidiumAssets;
    if (assets?.registerReloader) context.lifecycle.onDispose(assets.registerReloader({
      id: "gif-support/frames",
      async reload(_key, asset) {
        state.epoch++;
        const data = asset.data?.get(ImageAsset);
        for (const record of state.records) if (record.data === data && data.gif !== record) state.records.delete(record);
        if (data?.gif?.frames?.length) refreshWrappersForRecord(data.gif);
      },
    }));
  }

  function deactivate() {
    if (!state.active && !state.originals) return;
    state.active = false;
    if (state.installation) state.installation.active = false;
    restoreOriginals();
    clearConsumers();
    for (const [signal, callback] of state.projectHooks) signal.unwatch(callback);
    state.projectHooks = []; state.project = null; state.editor = null;
    state.records.clear();
    state.wrappers.clear();
    state.clock = null;
    state.cache?.clear();
    state.cache = null;
    state.missing = null;
    state.originals = null;
    state.patched = null;
    state.ImageAsset = null;
    state.Layer = null;
    state.Clip = null;
    if (state.PZ) {
      try {
        if (state.PZ.__gifDocument) delete state.PZ.__gifDocument;
      } catch (_error) {
        // Best-effort host cleanup.
      }
    }
    state.PZ = null;
  }

  return {
    activate,
    deactivate,
    get MAX_FRAMES() { return loadDecoder().MAX_FRAMES; },
    get MAX_PIXELS() { return loadDecoder().MAX_PIXELS; },
    decode,
    pickFrameIndex,
    isGifAsset,
  };
})();

module.exports = GifSupport;
