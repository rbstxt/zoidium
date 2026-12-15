(function installObjectHistoryRepair(global) {
  "use strict";

  const PZ = global.PZ;
  if (typeof PZ?.clipLinks === "function" && !PZ.clipLinks.__zoidiumValidClipLinks) {
    const ClipLinks = PZ.clipLinks;
    function loadClipLinks(sequence, data) {
      let repaired = data;
      if (data?.links) {
        const members = new Set();
        for (const track of [...sequence.videoTracks, ...sequence.audioTracks]) {
          for (const clip of track.clips) members.add(clip);
        }
        const links = {};
        let changed = false;
        for (const [key, link] of Object.entries(data.links)) {
          const clips = link.clips.filter(address => {
            if (!Array.isArray(address)) return false;
            // A deleted clip serializes as [], which resolves to the project.
            // Missing tracks can also throw during the native address walk.
            try { return members.has(sequence.parent.addressLookup(address)); }
            catch { return false; }
          });
          if (clips.length > 1) {
            links[key] = clips.length === link.clips.length ? link : { ...link, clips };
          } else {
            // Clip.load keeps nonzero serialized link keys until this
            // constructor replaces them. Removed singletons need null too.
            for (const address of clips) sequence.parent.addressLookup(address).link = null;
          }
          if (clips.length < 2 || clips.length !== link.clips.length) changed = true;
        }
        // Keep valid data and its member order intact. Loading must never use
        // the timeline unlink commands, which record undo operations.
        if (changed) repaired = { ...data, links };
      }
      return new ClipLinks(sequence, repaired);
    }
    loadClipLinks.prototype = ClipLinks.prototype;
    loadClipLinks.__zoidiumValidClipLinks = true;
    PZ.clipLinks = loadClipLinks;
  }
  // Effect and material files assign unload() to each instance, and some of them
  // expect the pass that their load() creates later. An error there stopped the
  // deletion halfway, so an object that was still loading could not be deleted
  // or undone, nor the clip that holds it.
  function keepDeletionGoing(type, release) {
    const prototype = type?.prototype;
    if (!prototype || Object.getOwnPropertyDescriptor(prototype, "unload")?.set) return;
    const inherited = prototype.unload;
    Object.defineProperty(prototype, "unload", {
      configurable: true,
      get() { return inherited; },
      set(unload) {
        const value = this === prototype || typeof unload !== "function" ? unload : function unloadObject() {
          try { return unload.apply(this, arguments); }
          catch (error) {
            console.warn("[Zoidium] An object was deleted before all of it could be released:", error);
            return undefined;
          } finally { release?.(this); }
        };
        Object.defineProperty(this, "unload", { configurable: true, enumerable: true, writable: true, value });
      },
    });
  }
  keepDeletionGoing(PZ?.effect, effect => PZ.zoidium?.releaseEffectPass?.(effect));
  keepDeletionGoing(PZ?.material);
  // Effect and material files arrive after the object is created, and the object
  // reads its settings later still. Until then the object has only defaults, so
  // deleting, copying or saving it lost its settings. Give out the data that it
  // is still going to read.
  const unreadSettings = new WeakMap(), loadingObjects = new Set();
  let servedUnread = false;
  const isPlain = value => {
    const prototype = value && typeof value === "object" ? Object.getPrototypeOf(value) : undefined;
    return prototype === null || prototype !== undefined && Object.getPrototypeOf(prototype) === null;
  };
  // A clip can be cut or stretched before the object reads its settings, which
  // moves the keyframes in them. The caller can use its data again, for example
  // a preset, so the object gets a copy. Undo can pass a deleted object instead.
  function ownSettings(data) {
    if (typeof data?.toJSON === "function") {
      try { return JSON.parse(JSON.stringify(data)); } catch { return data; }
    }
    const copy = value => Array.isArray(value) ? value.map(copy)
      : isPlain(value) ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, copy(child)])) : value;
    return copy(data);
  }
  function eachKeyframe(value, visit) {
    if (!Array.isArray(value) && !isPlain(value)) return;
    if (Array.isArray(value.keyframes)) {
      for (const key of value.keyframes) if (typeof key?.frame === "number") visit(key);
    }
    for (const child of Object.values(value)) eachKeyframe(child, visit);
  }
  const inProject = object => {
    let root = object;
    while (root?.parent) root = root.parent;
    return typeof PZ.project === "function" && root instanceof PZ.project;
  };
  function keepUnreadSettings(type) {
    const prototype = type?.prototype;
    if (typeof prototype?.load !== "function" || prototype.load.__zoidiumKeepsSettings) return;
    const { load, toJSON } = prototype;
    prototype.load = function loadKeepingSettings(source) {
      const list = this.properties, data = ownSettings(source), used = inProject(this);
      unreadSettings.set(this, data);
      const read = () => {
        unreadSettings.delete(this);
        if (list && Object.hasOwn(list, "load")) delete list.load;
      };
      // Not enumerable: a property list treats its own keys as properties.
      if (typeof list?.load === "function") Object.defineProperty(list, "load", {
        configurable: true, writable: true,
        value() { read(); return this.load.apply(this, arguments); },
      });
      const removed = () => used && !inProject(this);
      const loading = load.call(this, data);
      if (typeof loading?.then !== "function") { read(); return loading; }
      loadingObjects.add(this);
      return loading.then(result => {
        loadingObjects.delete(this);
        // An object that was deleted in the meantime can stop before it reads
        // its settings. They stay unread, because undo can still ask for them.
        if (!removed()) read();
        return result;
      }, error => {
        loadingObjects.delete(this);
        // Other objects look for their project and fail. Nothing waits for a
        // deleted object any more.
        if (removed()) return undefined;
        // After another failure the settings stay unread, and stay in the project.
        throw error;
      });
    };
    prototype.load.__zoidiumKeepsSettings = true;
    Object.defineProperty(prototype, "zoidiumEachUnreadKeyframe", { configurable: true, writable: true,
      value(visit) { eachKeyframe(unreadSettings.get(this), visit); } });
    function unreadFirst(toJSON) {
      return function toJSONWithUnreadSettings() {
        if (!unreadSettings.has(this)) return toJSON?.apply(this, arguments);
        servedUnread = true;
        const data = unreadSettings.get(this);
        return data && typeof data === "object" ? { ...data, type: this.type } : { type: this.type, properties: {} };
      };
    }
    const inherited = unreadFirst(toJSON);
    // The file of the type assigns its own toJSON() to each instance.
    Object.defineProperty(prototype, "toJSON", {
      configurable: true,
      get() { return inherited; },
      set(value) {
        Object.defineProperty(this, "toJSON", { configurable: true, enumerable: true, writable: true,
          value: this === prototype || typeof value !== "function" ? value : unreadFirst(value) });
      },
    });
  }
  keepUnreadSettings(PZ?.effect);
  keepUnreadSettings(PZ?.material);
  // Tells undo and redo that a step can fail because an object has no properties yet.
  if (PZ?.ui?.history?.prototype) PZ.ui.history.prototype.zoidiumIsLoading = () => Array.from(loadingObjects).some(inProject);
  // A clip move also has to move the keyframes in that data.
  if (PZ) (PZ.zoidium = PZ.zoidium || {}).unreadSettings = object => unreadSettings.get(object);
  const tracks = PZ?.ui?.timeline?.tracks?.prototype;
  if (tracks?.deleteClip && !tracks.deleteClip.__zoidiumReleasesRenderLists) {
    const deleteClip = tracks.deleteClip;
    const wrapped = function deleteClipAndReleaseRenderLists() {
      // Track deletion calls deleteClip directly, unlike Delete and Cut.
      // Unlink before removal so selection never follows a detached clip.
      // The native helper records inverses that restore the link on undo.
      if (typeof this.unlinkBeforeDeletion === "function") this.unlinkBeforeDeletion(arguments[0]);
      const result = deleteClip.apply(this, arguments);
      // r91 keeps render lists and a separate light/shadow state per scene
      // and camera pair. Either cache can retain an entire deleted scene.
      const viewport = this.timeline?.editor?.mainViewport;
      if (viewport?.__zoidiumReleaseRenderState) viewport.__zoidiumReleaseRenderState();
      else viewport?.renderer?.renderLists?.dispose?.();
      return result;
    };
    wrapped.__zoidiumReleasesRenderLists = true;
    tracks.deleteClip = wrapped;
  }
  // Undo of a moved start or a stretch shifts or scales each keyframe frame back,
  // and the rounding can leave 7.000000000000001 for 7. No edit finds that
  // keyframe on its frame afterwards. Keep the frames with the inverse command.
  if (tracks?.moveClip && !tracks.moveClip.__zoidiumExactFrames) {
    const moveClip = tracks.moveClip;
    tracks.moveClip = function moveClipWithExactFrames(params) {
      const { frames, offset, scale } = params;
      if (!offset && (scale === undefined || scale === 1)) {
        const result = moveClip.apply(this, arguments);
        // CM3 measures the project only when the clip arrives at the end of a
        // track, not when it leaves one. Undo then kept the longer length.
        this.updateSequenceLength();
        return result;
      }
      const sequence = this.timeline.sequence, operation = this.timeline.editor.history.operation;
      const clip = (params.type === 0 ? sequence.videoTracks : sequence.audioTracks)[params.oldTrackIdx].clips[params.oldIdx];
      // Settings that an object has not read yet hold keyframes too.
      const visitKeys = visit => {
        clip.forEachItemOfType(PZ.property.dynamic.keyframes, property => {
          for (const key of property.keyframes) visit(key, property);
        });
        clip.object?.traverse?.(node => node.zoidiumEachUnreadKeyframe?.(visit));
      };
      const before = new Set();
      visitKeys(key => before.add(key.frame));
      const result = moveClip.apply(this, arguments);
      if (frames) visitKeys((key, property) => {
        if (frames.has(key.frame)) return;
        for (const frame of frames) {
          if (Math.abs(frame - key.frame) > 1e-6) continue;
          key.frame = frame;
          property?.onKeyframeMoved.update(null, key);
          return;
        }
      });
      const inverse = operation?.[operation.length - 1]?.params;
      if (inverse) inverse.frames = before;
      this.updateSequenceLength();
      return result;
    };
    tracks.moveClip.__zoidiumExactFrames = true;
  }
  const prototype = PZ?.ui?.edit?.prototype;
  if (!prototype?.deleteObject || prototype.__zoidiumObjectHistoryRepair) return;
  const assetList = PZ.assetList?.prototype, editor = PZ.ui.editor?.prototype;
  if (assetList?.removeIfUnused && editor?.assetRemoved) {
    const owners = new WeakMap(), remove = assetList.removeIfUnused, removed = editor.assetRemoved;
    assetList.removeIfUnused = function (asset) {
      const previous = owners.get(asset);
      owners.set(asset, this);
      try { return remove.apply(this, arguments); }
      finally {
        if (previous) owners.set(asset, previous);
        else owners.delete(asset);
      }
    };
    editor.assetRemoved = function (asset) {
      // Native editor listeners can outlive their project. Retired cleanup
      // must not write asset inverses into the current project's history.
      const owner = owners.get(asset);
      if (!this.history?.operation || owner && owner !== this.project?.assets) return;
      return removed.apply(this, arguments);
    };
  }
  function restoreAssetsFirst(operation, start) {
    if (!operation || typeof PZ.asset !== "function") return;
    const assetRestores = [];
    for (let index = start; index < operation.length; index++) {
      if (operation[index].params instanceof PZ.asset) assetRestores.push(operation.splice(index--, 1)[0]);
    }
    // Undo runs commands in reverse. Restore removed assets before the JSON
    // loader acquires them, so native restore() cannot overwrite a new live
    // asset with the zero-reference instance removed during unload().
    operation.push(...assetRestores);
  }
  const original = prototype.deleteObject;
  prototype.deleteObject = function deleteObject(params) {
    const list = this.editor.project.addressLookup(params.oldParentAddress);
    const object = list[params.oldIdx];
    // Native history retains the unloaded object, including CPU geometry and
    // plugin caches. Store the same data used to reopen a saved 3D object.
    // Capture before unload, since plugins can release their serializable state.
    // A material resets some settings in unload(), so it needs the same.
    let data = null, stored = null;
    servedUnread = false;
    // A type with no project JSON keeps native undo data, so Delete still works.
    try { stored = JSON.parse(JSON.stringify(object)); } catch { stored = null; }
    const typed = Type => typeof Type === "function" && object instanceof Type;
    if (servedUnread || typed(PZ.object3d) || typed(PZ.material)) data = stored;
    const operation = this.editor.history.operation;
    const start = operation?.length || 0;
    const result = original.apply(this, arguments);
    if (data && operation) {
      for (let index = start; index < operation.length; index++) {
        if (operation[index].params?.data === object) operation[index].params.data = data;
      }
      restoreAssetsFirst(operation, start);
    }
    return result;
  };
  if (typeof tracks?.deleteClip === "function") {
    const deleteClip = tracks.deleteClip;
    tracks.deleteClip = function () {
      const operation = this.timeline.editor.history.operation;
      const start = operation?.length || 0;
      const result = deleteClip.apply(this, arguments);
      restoreAssetsFirst(operation, start);
      return result;
    };
  }
  const keydown = prototype.keydown;
  if (typeof keydown === "function") {
    prototype.keydown = function (event) {
      if (event.isComposing || event.keyCode === 229) return;
      const key = event.key.toLowerCase();
      const removes = ["delete", "del", "backspace"].includes(key);
      const copies = event.ctrlKey && ["c", "x"].includes(key);
      if ((removes || copies) && !PZ.ui.toolbar.prototype.shouldIgnoreKeydown(event.target, event.key)) {
        const rows = Array.from(this.el.querySelectorAll(".selected"));
        const selected = new Set(rows.map(row => row.pz_object));
        let changed = false;
        for (const row of rows) {
          for (let parent = row.pz_object.parent; parent; parent = parent.parent) {
            if (!selected.has(parent)) continue;
            // The parent already owns this subtree. Deleting the child again
            // resolves a detached address; copying it again duplicates it.
            row.classList.remove("selected");
            changed = true;
            break;
          }
        }
        if (changed) this.selectItems();
      }
      return keydown.apply(this, arguments);
    };
  }
  prototype.__zoidiumObjectHistoryRepair = true;
})(typeof window !== "undefined" ? window : globalThis);
