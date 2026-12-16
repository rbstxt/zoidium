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

  // A Video material with a Start offset begins that many frames after its clip.
  // A cut or a start trim starts the wait again in the part that stays, so the
  // picture froze there. The material keeps the frames that were cut from the
  // clip start (clip-keyframe-shift.js), and the wait ends that much earlier.
  const shifted = new WeakMap();

  // The media time at a frame that counts from the end of the wait. A time row
  // without an animation has one key at each end of the clip and holds its value
  // outside them, so continue its line there. Frames of the wait show the first
  // frame of the media, as without a cut.
  function mediaTimeAfterWait(clip, material, at) {
    const source = clip.properties.time, frame = Math.max(at, -(material.properties.zoidiumClockOffset || 0));
    const keys = (frame < 0 || frame > clip.length) && timeLine(source);
    if (!keys || !(keys[1].frame > keys[0].frame)) return source.get(frame);
    return keys[0].value + (frame - keys[0].frame) * (keys[1].value - keys[0].value) / (keys[1].frame - keys[0].frame);
  }
  const timeLine = source => (source.animated === false && !source.expression && source.keyframes?.length === 2 ? source.keyframes : null);

  // The clip as this item reads it: its media time, `lead` frames earlier.
  function clipWithLead(clip, material, lead) {
    const known = shifted.get(material);
    // Schedules compare clips to keep their video element, so keep the object.
    if (known?.clip === clip && known.lead === lead) return known.view;
    const source = clip.properties.time;
    // The media frames between the end of the wait and the start of this item.
    const head = () => (material.properties.zoidiumClockOffset || 0) - lead;
    const read = at => mediaTimeAfterWait(clip, material, at - lead);
    const time = Object.create(source, {
      get: { value: read },
      keyframes: { get: () => (timeLine(source) ? [0, clip.length].map(frame => ({ frame, value: read(frame) })) : source.keyframes) },
    });
    // Time effects read frames outside the cut (temporal-layers.js).
    const { properties: list } = clip;
    const properties = Object.create(list, { time: { value: time }, zoidiumClockOffset: { get: head },
      zoidiumClockEnd: { get: () => list.zoidiumClockEnd && list.zoidiumClockEnd - (list.zoidiumClockOffset || 0) + head() } });
    const view = Object.create(clip, { properties: { value: properties }, zoidiumViewOf: { value: clip } });
    shifted.set(material, { clip, lead, view });
    return view;
  }

  // Precomp+ gives a clip in a composition to the schedules as a proxy in Main
  // time. The proxy shows a window of the clip, so its start is not the frame
  // from which the Start offset counts.
  function placeNestedItem(item) {
    const { clip: proxy, obj: material } = item, clip = proxy.path.at(-1), end = proxy.start + proxy.length;
    const wait = material.properties.startOffset?.value || 0;
    const start = Math.max(proxy.start, proxy.origin + Math.max(0, wait - (material.properties.zoidiumClockOffset || 0)));
    const sourceTime = frame => mediaTimeAfterWait(clip, material, frame - wait);
    const get = frame => sourceTime(frame + start - proxy.origin), length = end - start;
    const time = {
      get,
      // The playback clock reads the end keys of a row without an animation.
      get animated() { return !timeLine(clip.properties.time); },
      get keyframes() { return [0, length].map(frame => ({ frame, value: get(frame) })); },
    };
    item.start = start;
    item.length = length;
    item.clip = Object.create(proxy, { start: { value: start }, length: { value: length }, properties: { value: { time } },
      // Time effects read the media at a frame of the nested clip (temporal-layers.js).
      zoidiumSourceTime: { value: sourceTime } });
  }

  function installStartOffset(PZ) {
    const schedule = PZ?.schedule, scheduleItem = schedule?.scheduleItem;
    if (typeof scheduleItem !== "function" || scheduleItem.__zoidiumStartOffset) return false;
    schedule.scheduleItem = function scheduleItemAfterCut(_sequence, _schedules, item) {
      if (item?.clip?.path) {
        // The composition itself updates and prepares a clip without media.
        if (!item.media) return undefined;
        if (item.obj) placeNestedItem(item);
        if (!(item.length > 0)) return undefined;
      }
      const properties = item?.obj?.properties;
      const lead = Math.min(properties?.startOffset?.value || 0, properties?.zoidiumClockOffset || 0);
      if (lead && item.obj.tryGetParentOfType(PZ.clip) === item.clip) {
        item.start -= lead;
        item.length += lead;
        item.clip = clipWithLead(item.clip, item.obj, lead);
      }
      return scheduleItem.apply(this, arguments);
    };
    schedule.scheduleItem.__zoidiumStartOffset = true;
    return true;
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {
      installVideoMaterial,
      installStartOffset,
      PATCH_MARKER,
      collectVideoMaterials,
      compositeVideoMaterials,
      install,
    };
    return;
  }

  install(global && global.PZ);
  installVideoMaterial(global && global.PZ);
  installStartOffset(global && global.PZ);
})(typeof window !== "undefined" ? window : null);
