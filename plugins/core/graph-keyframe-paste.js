(function installGraphKeyframePaste(global) {
  "use strict";

  const PATCH_MARKER = "__zoidiumGraphKeyframePaste";

  function install(PZ, host) {
    const prototype = PZ?.ui?.graph?.prototype;
    if (!prototype || prototype[PATCH_MARKER]) return false;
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
          for (let index = 2; index < this.svg.children.length - 1; index++) {
            const row = this.svg.children[index];
            const property = row.pz_object;
            if (!(property instanceof PZ.property.dynamic.keyframes)) continue;
            const selected = Array.from(row.children[1].getElementsByClassName("selected"));
            if (!selected.length) continue;
            const keyframes = selected.map(element => element.pz_object);
            const name = property.definition.name;
            if (!data[name]) data[name] = keyframes;
            tracks.push({ name, address: property.getAddress().join("."), keyframes });
          }
          const serialized = new PZ.package(data, "propertyList").toJSON();
          serialized.tracks = tracks;
          host.navigator.clipboard.writeText(JSON.stringify([serialized]));
          if (key === "x") {
            const selected = this.svg.querySelectorAll(".selected");
            this.editor.history.startOperation();
            this.deleteKeyframes(selected);
            this.editor.history.finishOperation();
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
        for (let index = 2; index < this.svg.children.length - 1; index++) {
          const property = this.svg.children[index].pz_object;
          if (property instanceof PZ.property.dynamic.keyframes) targetRows.push(property);
        }
        const currentFrame = this.editor.playback.currentFrame;
        this.editor.history.startOperation();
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
            for (const keyframe of entry.keyframes) {
              if (keyframe.frame < minFrame) minFrame = keyframe.frame;
            }
          }
          if (!Number.isFinite(minFrame)) continue;
          const pasted = new Set();
          const byAddress = new Map();
          for (const property of targetRows) byAddress.set(property.getAddress().join("."), property);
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
            const target = targetRows.find(property => !pasted.has(property) && property.definition.name === entry.name);
            if (!target) continue;
            this.propertyOps.pasteKeyframes(target, entry.keyframes, currentFrame - minFrame - target.frameOffset);
            entry.used = true;
            pasted.add(target);
          }
        }
        this.editor.history.finishOperation();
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
