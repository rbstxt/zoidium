(function installCompositeVideoMaterialsPatch(global) {
  "use strict";

  const PATCH_MARKER = "__zoidiumCompositeVideoMaterialsPatch";
  const MAX_DEPTH = 64;

  // CM3 schedules video playback from PZ.schedule.updateSchedules, which only
  // reads clip.object.videoMaterials for the clip's own layer. PZ.layer.scene
  // owns that array; PZ.layer.composite holds child layers but has no
  // videoMaterials of its own, so a Video material on an object inside a Scene
  // nested in a Composite is registered on the inner Scene and never reaches
  // the scheduler. This patch aggregates descendant video materials onto the
  // composite so the existing scheduler finds them through the composite clip.

  function collectVideoMaterials(container, PZ, out, depth) {
    if (!container || depth > MAX_DEPTH) return out;
    const list = container.objects;
    if (!list) return out;

    for (let index = 0; index < list.length; index += 1) {
      const layer = list[index];
      if (!layer) continue;

      if (PZ && PZ.layer && PZ.layer.composite && layer instanceof PZ.layer.composite) {
        collectVideoMaterials(layer, PZ, out, depth + 1);
        continue;
      }

      const materials = layer.videoMaterials;
      if (!Array.isArray(materials)) continue;
      for (let material = 0; material < materials.length; material += 1) {
        if (materials[material]) out.push(materials[material]);
      }
    }

    return out;
  }

  function compositeVideoMaterials(composite, PZ) {
    return collectVideoMaterials(composite, PZ, [], 0);
  }

  function install(PZ) {
    const composite = PZ && PZ.layer && PZ.layer.composite;
    if (!composite || !composite.prototype) return false;
    if (composite.prototype[PATCH_MARKER]) return false;

    const existing = Object.getOwnPropertyDescriptor(composite.prototype, "videoMaterials");
    if (existing && !existing.configurable) return false;

    Object.defineProperty(composite.prototype, "videoMaterials", {
      configurable: true,
      enumerable: false,
      get: function getCompositeVideoMaterials() {
        return compositeVideoMaterials(this, PZ);
      },
    });
    composite.prototype[PATCH_MARKER] = true;
    return true;
  }

  // CM3 passes the previous parent to videoParentChanged. That is the object's
  // material list, which has no parentLayer, and a removed material has no
  // project either. Both reads throw, so a Video material could not be replaced,
  // deleted or undone.
  function videoParentChanged(PZ, material, previous) {
    const layerOf = object => object?.tryGetParentOfType?.(PZ.layer) || null;
    const owner = previous instanceof PZ.object ? previous : previous?.parentObject;
    const before = layerOf(owner), after = material.parent ? layerOf(material) : null;
    const known = before?.videoMaterials;
    const index = Array.isArray(known) ? known.indexOf(material) : -1;
    if (index >= 0) known.splice(index, 1);
    const list = after?.videoMaterials;
    if (Array.isArray(list) && !list.includes(material)) {
      // Deleting an object keeps its materials attached to it, so they report
      // no change here. Drop the ones that no longer belong to this layer.
      for (let i = list.length - 1; i >= 0; i -= 1) if (layerOf(list[i]) !== after) list.splice(i, 1);
      list.push(material);
    }
    const sequence = (after || before)?.tryGetParentOfType(PZ.project)?.sequence;
    if (sequence) PZ.schedule.analyzeSequence(sequence);
  }

  function installVideoMaterial(PZ) {
    const prototype = PZ?.material?.prototype;
    if (!prototype || Object.getOwnPropertyDescriptor(prototype, "videoParentChanged")) return false;
    // The material file assigns its own handler to each instance and binds it in
    // load(). This setter puts the corrected one in its place.
    Object.defineProperty(prototype, "videoParentChanged", {
      configurable: true,
      set() {
        Object.defineProperty(this, "videoParentChanged", {
          configurable: true, writable: true,
          value(previous) { videoParentChanged(PZ, this, previous); },
        });
      },
    });
    return true;
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {
      installVideoMaterial,
      PATCH_MARKER,
      collectVideoMaterials,
      compositeVideoMaterials,
      install,
    };
    return;
  }

  install(global && global.PZ);
  installVideoMaterial(global && global.PZ);
})(typeof window !== "undefined" ? window : null);
