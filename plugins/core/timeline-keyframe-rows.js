(function installTimelineKeyframeRows(global) {
  "use strict";

  const PATCH_MARKER = "__zoidiumTimelineKeyframeRowsPatch";

  function syncDiamondFrame(node) {
    if (node.pz_object && typeof node.pz_object.absoluteFrame === "number") {
      return (node.pz_frame = node.pz_object.absoluteFrame);
    }
    if (node.pz_children?.length) {
      return (node.pz_frame = syncDiamondFrame(node.pz_children[0]));
    }
    return node.pz_frame;
  }

  function syncSubtree(element) {
    if (element.classList.contains("keyframe")) syncDiamondFrame(element);
    for (const node of element.getElementsByClassName("keyframe")) syncDiamondFrame(node);
  }

  function install(PZ, scope) {
    const prototype = PZ?.ui?.timeline?.keyframes?.prototype;
    if (!prototype || prototype[PATCH_MARKER]) return false;
    const host = scope || global;

    // Watch clip roots directly (tryGetParentOfType skips self) and scope
    // offset updates to each root's rows using absolute keyframe frames.
    if (typeof prototype.objectsChanged === "function") {
      const originalObjectsChanged = prototype.objectsChanged;
      prototype.objectsChanged = function () {
        const result = originalObjectsChanged.apply(this, arguments);
        const onClipMoved = this.timeline?.sequence?.ui?.onClipMoved;
        if (onClipMoved && PZ.clip) {
          for (const node of this.container.children) {
            if (!node.classList.contains("kftrack") || node.pz_offsetChanged) continue;
            if (!(node.pz_object instanceof PZ.clip)) continue;
            node.pz_offset = node.pz_object.start;
            node.pz_offsetChanged = this.objectOffsetChanged.bind(this, node, node.pz_object);
            onClipMoved.watch(node.pz_offsetChanged);
          }
        }
        return result;
      };
    }

    if (typeof prototype.objectOffsetChanged === "function") {
      prototype.objectOffsetChanged = function (root, clip) {
        if (!root || !clip || clip.start === root.pz_offset) return;
        root.pz_offset = clip.start;
        syncSubtree(root);
        for (let next = root.nextElementSibling; next && !next.classList.contains("kftrack"); next = next.nextElementSibling) {
          syncSubtree(next);
        }
        this.zoom();
      };
    }

    // Static property onChanged emits the old value, and unloadKeyframeTrack
    // never unwatches the label name listener.
    if (typeof prototype.createKeyframeTrack === "function" &&
        typeof prototype.unloadKeyframeTrack === "function") {
      const originalCreate = prototype.createKeyframeTrack;
      const originalUnload = prototype.unloadKeyframeTrack;
      prototype.createKeyframeTrack = function (parent, object) {
        const track = originalCreate.apply(this, arguments);
        const label = track?.pz_label;
        const nameProp = object?.properties?.name;
        if (label?.pz_nameChanged && nameProp?.onChanged) {
          const nativeWatcher = label.pz_nameChanged;
          nameProp.onChanged.unwatch(nativeWatcher);
          label.pz_nameChanged = () => nativeWatcher("");
          nameProp.onChanged.watch(label.pz_nameChanged);
        }
        return track;
      };
      prototype.unloadKeyframeTrack = function (track) {
        const watcher = track?.pz_label?.pz_nameChanged;
        const nameProp = track?.pz_object?.properties?.name;
        if (watcher && nameProp?.onChanged) nameProp.onChanged.unwatch(watcher);
        return originalUnload.apply(this, arguments);
      };
    }

    // Record source property addresses on keyframe copy so paste targets the
    // originating row first and retains name matching for other targets.
    if (typeof prototype.keydown === "function") {
      const originalKeydown = prototype.keydown;
      prototype.keydown = async function (event) {
        const mod = Boolean(event?.ctrlKey || event?.metaKey);
        const key = event?.key?.toLowerCase();
        if (!mod || (key !== "c" && key !== "x" && key !== "v")) {
          return originalKeydown.apply(this, arguments);
        }
        event.stopPropagation();
        if (key === "c" || key === "x") {
          const data = {};
          const tracks = [];
          for (const row of this.container.getElementsByClassName("kftrack")) {
            const prop = row.pz_object;
            if (!(prop instanceof PZ.property.dynamic.keyframes)) continue;
            const selected = Array.from(row.getElementsByClassName("kfobject selected"));
            if (!selected.length) continue;
            const keyframes = selected.map(el => el.pz_object);
            const name = prop.definition.name;
            if (!data[name]) data[name] = keyframes;
            tracks.push({ name, address: prop.getAddress().join("."), keyframes });
          }
          const serialized = new PZ.package(data, "propertyList").toJSON();
          serialized.tracks = tracks;
          host.navigator.clipboard.writeText(JSON.stringify([serialized]));
          if (key === "x") {
            const selected = this.container.querySelectorAll(".kfobject.selected");
            this.timeline.editor.history.startOperation();
            this.deleteKeyframes(selected);
            this.timeline.editor.history.finishOperation();
          }
          return;
        }
        const text = await host.navigator.clipboard.readText();
        let packages = [];
        try { packages = JSON.parse(text); } catch { /* Invalid clipboard JSON. */ }
        if (!Array.isArray(packages) || !packages.length) return;
        for (const pkg of packages) {
          if (pkg?.baseType !== "propertyList") return;
        }
        const targetRows = [];
        for (const row of this.container.getElementsByClassName("kftrack")) {
          if (row.pz_object instanceof PZ.property.dynamic.keyframes && row.style.display !== "none") {
            targetRows.push(row.pz_object);
          }
        }
        const currentFrame = this.timeline.editor.playback.currentFrame;
        this.timeline.editor.history.startOperation();
        for (const pkg of packages) {
          const entries = Array.isArray(pkg.tracks)
            ? pkg.tracks.map(entry => ({
              name: entry.name,
              address: typeof entry.address === "string" ? entry.address : null,
              keyframes: Array.isArray(entry.keyframes) ? entry.keyframes : [],
              used: false,
            }))
            : Object.entries(pkg.data || {}).map(([name, keyframes]) => ({
              name,
              address: null,
              keyframes: Array.isArray(keyframes) ? keyframes : [],
              used: false,
            }));
          let minFrame = Number.POSITIVE_INFINITY;
          for (const entry of entries) {
            for (const kf of entry.keyframes) {
              if (kf.frame < minFrame) minFrame = kf.frame;
            }
          }
          if (!Number.isFinite(minFrame)) continue;
          const pasted = new Set();
          const byAddress = new Map();
          for (const prop of targetRows) byAddress.set(prop.getAddress().join("."), prop);
          for (const entry of entries) {
            if (!entry.keyframes.length || !entry.address) continue;
            const target = byAddress.get(entry.address);
            if (!target || pasted.has(target)) continue;
            this.propertyOps.pasteKeyframes(target, entry.keyframes, currentFrame - minFrame - target.frameOffset);
            entry.used = true;
            pasted.add(target);
          }
          for (const entry of entries) {
            if (entry.used || !entry.keyframes.length) continue;
            const target = targetRows.find(prop => !pasted.has(prop) && prop.definition.name === entry.name);
            if (!target) continue;
            this.propertyOps.pasteKeyframes(target, entry.keyframes, currentFrame - minFrame - target.frameOffset);
            entry.used = true;
            pasted.add(target);
          }
        }
        this.timeline.editor.history.finishOperation();
      };
    }

    prototype[PATCH_MARKER] = true;
    return true;
  }

  if (typeof module === "object" && module.exports) {
    module.exports = { PATCH_MARKER, install };
    return;
  }
  install(global?.PZ, global);
})(typeof window !== "undefined" ? window : null);
