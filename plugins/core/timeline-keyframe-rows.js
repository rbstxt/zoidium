(function installTimelineKeyframeRows(global) {
  "use strict";

  const PATCH_MARKER = "__zoidiumTimelineKeyframeRowsPatch";
  const keyframeClipboard = typeof module === "object" && module.exports
    ? require("./graph-keyframe-paste.js")
    : global.ZoidiumKeyframeClipboard;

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
      keyframeClipboard.installKeyframeClipboard(prototype, PZ, host, {
        editor: panel => panel.timeline.editor,
        sourceRows(panel) {
          return Array.from(panel.container.getElementsByClassName("kftrack"), row => ({
            property: row.pz_object,
            selected: () => Array.from(row.getElementsByClassName("kfobject selected")),
          }));
        },
        selection: panel => panel.container.querySelectorAll(".kfobject.selected"),
        pasteTargets(panel) {
          const targets = [];
          for (const row of panel.container.getElementsByClassName("kftrack")) {
            if (row.pz_object instanceof PZ.property.dynamic.keyframes && row.style.display !== "none") {
              targets.push(row.pz_object);
            }
          }
          return targets;
        },
      });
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
