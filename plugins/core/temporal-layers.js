// Zoidium Core — temporal layers (split from temporal-render.js).
// Clip/layer/operator mapping. Loads after temporal-math.js.
(function temporalLayersPart(global) {
  "use strict";

  var registry = global.__zoidiumTemporalParts || (global.__zoidiumTemporalParts = {});

  var math = registry.math;
  if (!math && typeof module === "object" && module.exports) {
    math = require("./temporal-math.js");
    registry.math = math;
  }
  if (!math) throw new Error("[Zoidium] temporal-math.js must load before temporal-layers.js.");
  var EFFECT_UPDATE_MARKER = math.EFFECT_UPDATE_MARKER;
  var finiteNumber = math.finiteNumber;
  var mapTemporalFrameWithScopes = math.mapTemporalFrameWithScopes;

  function getSequenceForLayer(layer) {
    try {
      return layer?.getParentOfType?.(PZ.sequence) || layer?.parentProject?.sequence || null;
    } catch (_error) {
      // Detached layers resolve against no sequence.
      return null;
    }
  }

  function getClipForLayer(layer) {
    try {
      return layer?.tryGetParentOfType?.(PZ.clip) || null;
    } catch (_error) {
      // Detached layers belong to no clip.
      return null;
    }
  }

  function getSequenceForClip(clip) {
    try {
      if (clip?.parentProject?.sequence) return clip.parentProject.sequence;
    } catch (_error) {
      // Detached clips have no project link; fall through to the safe lookup.
    }
    try {
      return clip?.tryGetParentOfType?.(PZ.sequence) || null;
    } catch (_error) {
      // Detached clips belong to no sequence.
      return null;
    }
  }

  // The frames that a time effect can read. Normally this is the clip. A cut
  // clip also keeps the frames that the cut removed (clip-keyframe-shift.js):
  // `head` frames before its start, and those up to `length` after its end.
  function getClipRange(clip) {
    const length = finiteNumber(clip?.length, 0);
    const offset = finiteNumber(clip?.properties?.zoidiumClockOffset, 0);
    const end = finiteNumber(clip?.properties?.zoidiumClockEnd, 0);
    return { head: Math.max(0, offset), length: end ? Math.max(length, end - offset) : length };
  }

  // The media time of a frame in that range. A time row without an animation
  // has one key at each end of the clip and holds its value outside them.
  function getClipMediaTime(clip, frame) {
    const time = clip.properties.time, range = getClipRange(clip);
    const keys = time.animated === false && !time.expression && (frame < 0 || frame > clip.length) &&
      (range.head || range.length !== clip.length) ? time.keyframes : null;
    if (keys?.length !== 2 || !(keys[1].frame > keys[0].frame)) return time.get(frame);
    const [first, last] = keys;
    const local = Math.min(range.length, Math.max(-range.head, frame));
    return first.value + (local - first.frame) * (last.value - first.value) / (last.frame - first.frame);
  }

  // The clip of the timeline that a schedule item belongs to. A cut Video
  // material reads its clip through a view (composite-video-materials.js).
  function getItemClip(item) {
    return item?.clip?.zoidiumViewOf || item?.clip;
  }

  // True when the item belongs to a cut clip and the project frame lies outside
  // its window. A schedule lookup at that frame would find a neighbour clip.
  function readsPastCut(item, projectFrame) {
    const range = getClipRange(item?.clip);
    return Boolean(item) && (range.head > 0 || range.length !== finiteNumber(item.clip?.length, 0)) &&
      (projectFrame < item.start || projectFrame >= item.start + item.length);
  }

  function getItemMediaTime(item, projectFrame) {
    const { clip } = item, past = getClipRange(clip).length - finiteNumber(clip.length, 0);
    return getClipMediaTime(clip, math.holdLastMediaFrame(projectFrame - item.start, item.length + past));
  }

  // The media time of an item in a composition, at a frame of its nested clip.
  function getNestedMediaTime(item, source) {
    return item.clip.zoidiumSourceTime ? item.clip.zoidiumSourceTime(source) : getClipMediaTime(item.clip.path.at(-1), source);
  }

  function isTopLevelClipLayer(layer, clip) {
    return Boolean(layer && clip && clip.object === layer);
  }

  function getProjectRate(layer, sequence) {
    const value = sequence?.properties?.rate?.get?.();
    return finiteNumber(value, 30);
  }

  function isAdjustmentLayer(layer) {
    const AdjustmentLayer = typeof PZ !== "undefined" ? PZ.layer?.adjustment : null;
    return Boolean(AdjustmentLayer && layer instanceof AdjustmentLayer);
  }

  function isSceneLayer(layer) {
    const SceneLayer = typeof PZ !== "undefined" ? PZ.layer?.scene : null;
    return Boolean(SceneLayer && layer instanceof SceneLayer);
  }

  function isExtrapolatableLayer(layer) {
    // Procedural layers (Scene, Adjustment) can evaluate beyond their clip
    // out-point: shader time keeps running and keyframed properties hold
    // their end values. Media-backed content still clamps (freeze) because
    // there are no frames beyond the media duration. Video texture seeks
    // clamp independently in video-frame-export.js.
    return isSceneLayer(layer) || isAdjustmentLayer(layer);
  }

  function findScheduleItemAtFrame(schedule, projectFrame) {
    const items = schedule?.items;
    if (!items || typeof items.length !== "number") return null;
    if (!Number.isFinite(projectFrame)) return null;
    const padding = finiteNumber(schedule?.padding, 0);
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (!item) continue;
      const start = finiteNumber(item.start, 0);
      const length = finiteNumber(item.length, 0);
      if (projectFrame >= start - padding && projectFrame < start + length) {
        return { item, index };
      }
    }
    return null;
  }

  // Only authored membership is cached. Active clips, enabled state, clip
  // timing, sampler scope and operator values remain live reads.
  const structuralEvents = new WeakSet();
  const sequenceStructures = new WeakMap();
  let structureRevision = 0;
  const invalidateStructure = () => { structureRevision += 1; };
  let observedPrototype = null;
  if (typeof window !== "undefined") window.ZoidiumEditSignals?.subscribe(reason => {
    if (reason === "api.effect-bypass") invalidateStructure();
  });

  function observeStructure(event) {
    const prototype = typeof PZ !== "undefined" ? PZ.observable?.prototype : null;
    if (!event || !prototype || typeof prototype.update !== "function" || !(event instanceof PZ.observable)) return false;
    if (observedPrototype !== prototype) {
      const original = prototype.update;
      prototype.update = function temporalStructureChanged() {
        if (structuralEvents.has(this)) invalidateStructure();
        return original.apply(this, arguments);
      };
      observedPrototype = prototype;
    }
    structuralEvents.add(event);
    return true;
  }

  if (typeof document !== "undefined") {
    for (const name of ["zoidium:plugin-state-change", "zoidium:project-load-start"]) {
      document.addEventListener?.(name, invalidateStructure);
    }
  }

  // Precomp+ owns its nested tracks in a plain array without a change
  // notification. It replaces that array when a composition changes, so
  // compare the array and its tracks on every read.
  function nestedTracksUnchanged({ layer, tracks, items }) {
    const current = layer.nestedTracks?.();
    return current === tracks && (tracks?.length || 0) === items.length &&
      items.every((track, index) => track === tracks[index]);
  }

  function getSequenceStructure(sequence) {
    if (!sequence) return null;
    const previous = sequenceStructures.get(sequence);
    if (previous?.cacheable && previous.revision === structureRevision && previous.tracks === sequence.videoTracks &&
        previous.nested.every(nestedTracksUnchanged)) return previous;
    const result = { tracks: sequence.videoTracks, indexes: new WeakMap(), adjustments: [], nested: [],
      temporal: false, sampler: false, cacheable: true, revision: structureRevision };
    const visited = new WeakSet();
    function list(items) {
      if (items && !observeStructure(items.onListChanged)) result.cacheable = false;
      return items || [];
    }
    function visit(layer) {
      if (!layer || visited.has(layer)) return;
      visited.add(layer);
      observeStructure(layer.onParentChanged);
      for (const effect of list(layer.effects)) {
        // Effect scripts install descriptors before addAll() publishes their
        // property definitions. The effect may already be in its owner list.
        observeStructure(effect?.properties?.onListChanged);
        observeStructure(effect?.customProperties?.onListChanged);
        if (typeof PZ !== "undefined" && PZ.zoidium?.effectBypass?.bypassed(effect)) continue;
        result.temporal ||= Boolean(effect?._zoidiumTemporal);
        result.sampler ||= Boolean(effect?._zoidiumFrameSampler);
      }
      if (layer.nestedTracks) {
        const tracks = layer.nestedTracks(), items = Array.from(tracks || []);
        result.nested.push({ layer, tracks, items });
        for (const track of items) {
          for (const clip of list(track.clips)) visit(clip.object);
        }
      }
      if (layer instanceof PZ.layer.composite) {
        for (const child of list(layer.objects)) visit(child);
      }
    }
    let index = 0;
    for (const track of list(sequence.videoTracks)) {
      let adjustment = false;
      for (const clip of list(track.clips)) {
        const layer = clip.object;
        if (layer) {
          const indexes = result.indexes.get(layer) || [];
          indexes.push(index);
          result.indexes.set(layer, indexes);
          visit(layer);
          adjustment ||= isAdjustmentLayer(layer) && Array.from(layer.effects || [])
            .some(effect => Boolean(effect?._zoidiumTemporal) &&
              !(typeof PZ !== "undefined" && PZ.zoidium?.effectBypass?.bypassed(effect)));
        }
      }
      if (adjustment) result.adjustments.push(index);
      observeStructure(track.onEnabledChanged);
      index += 1;
    }
    observeStructure(sequence.parentProject?.ui?.onChanged);
    sequenceStructures.set(sequence, result);
    return result;
  }

  function getVideoTrackIndex(sequence, layer) {
    const tracks = sequence?.videoTracks;
    if (!tracks || !layer) return -1;
    const structure = getSequenceStructure(sequence);
    if (structure?.cacheable) {
      for (const index of structure.indexes.get(layer) || []) {
        if (tracks[index]?.layer === layer) return index;
      }
      return -1;
    }
    for (let index = 0; index < tracks.length; index += 1) {
      if (tracks[index]?.layer === layer) return index;
    }
    return -1;
  }

  function isClipActiveAtProjectFrame(clip, projectFrame) {
    const start = finiteNumber(clip?.start, 0);
    const length = finiteNumber(clip?.length, 0);
    return projectFrame >= start && projectFrame < start + length;
  }

  // `anchor` is the frame offset of the clock the operators are applied to.
  // Clip-local operators use 0. Operators read from an adjustment layer are
  // applied to project time, so they carry that layer's clip start and a remap
  // reads its curve in the adjustment's own local frames. A cut does not move
  // project time, so steps in project time ignore the adjustment's clock offset.
  function readTemporalOperatorsInRange(layer, start, end, controlFrame, anchor) {
    const effects = layer?.effects;
    if (!effects || typeof effects.length !== "number") return [];
    const operators = [];
    for (let index = start; index < Math.min(end, effects.length); index += 1) {
      const effect = effects[index];
      const descriptor = effect?._zoidiumTemporal;
      if (typeof PZ !== "undefined" && PZ.zoidium?.effectBypass?.bypassed(effect)) continue;
      if (!descriptor || typeof descriptor.getOperator !== "function") continue;
      try {
        const operator = descriptor.getOperator(effect, controlFrame);
        if (operator) operators.push(anchor === undefined ? operator : Object.assign({}, operator, { anchor, clockOffset: 0 }));
      } catch (error) {
        console.error("[Zoidium] temporal effect evaluation failed:", error);
      }
    }
    return operators;
  }

  function readTemporalOperators(layer, controlFrame, anchor) {
    return readTemporalOperatorsInRange(layer, 0, Infinity, controlFrame, anchor);
  }

  function readTemporalOperatorsBeforeIndex(layer, index, controlFrame, anchor) {
    return readTemporalOperatorsInRange(layer, 0, index, controlFrame, anchor);
  }

  function readTemporalOperatorsAfterIndex(layer, index, controlFrame, anchor) {
    return readTemporalOperatorsInRange(layer, index + 1, Infinity, controlFrame, anchor);
  }

  function getFrameSamplerScope() {
    const contexts = typeof PZ !== "undefined" ? PZ.zoidium?.temporal?.contexts : null;
    return contexts?.[contexts.length - 1]?.frameSamplerScope;
  }

  function getAdjustmentEffectFrame(layer, effect, frame) {
    if (!isAdjustmentLayer(layer) || getFrameSamplerScope()?.layer === layer) return frame;

    const effects = layer?.effects;
    const index = effects?.indexOf?.(effect) ?? -1;
    if (index < 0) return frame;

    const clip = getClipForLayer(layer);
    const start = finiteNumber(clip?.start, 0);
    const scopeOperators = readTemporalOperatorsAfterIndex(layer, index, frame, start);
    if (scopeOperators.length === 0) return frame;

    const sequence = getSequenceForLayer(layer);
    return mapTemporalFrameWithScopes(
      frame,
      getProjectRate(layer, sequence),
      [],
      scopeOperators,
      finiteNumber(clip?.length, 0),
      start,
      true,
    );
  }

  function installEffectUpdatePatches(state, layer) {
    const effects = layer?.effects;
    if (!effects || typeof effects.length !== "number") return;

    for (let index = 0; index < effects.length; index += 1) {
      const effect = effects[index];
      if (!effect || effect[EFFECT_UPDATE_MARKER] || typeof effect.update !== "function") {
        continue;
      }

      if (effect._zoidiumFrameSampler && typeof effect.unload === "function") {
        const originalUnload = effect.unload;
        const ownerSequence = getSequenceForLayer(layer);
        effect.unload = function temporalSamplerUnload() {
          // Native list removal detaches a clip before unloading its effects.
          state.releaseFrameSamplerTargets(layer, ownerSequence);
          return originalUnload.apply(this, arguments);
        };
      }
      const originalUpdate = effect.update;
      effect.update = function temporalEffectUpdate(frame) {
        const evaluationFrame = getAdjustmentEffectFrame(layer, effect, frame);
        return originalUpdate.call(this, evaluationFrame);
      };
      Object.defineProperty(effect, EFFECT_UPDATE_MARKER, {
        configurable: true,
        value: true,
      });
    }
  }

  function readAdjustmentScopeOperators(sequence, targetLayer, projectFrame) {
    const targetIndex = getVideoTrackIndex(sequence, targetLayer);
    if (targetIndex < 0) return [];

    const operators = [];
    const tracks = sequence?.videoTracks || [];
    // CM3 renders videoTracks from low to high index. A later Adjustment
    // layer is therefore above the target and sees the accumulated result
    // from every lower track.
    const scope = getFrameSamplerScope();
    const end = scope ? Math.min(tracks.length, scope.trackIndex) : tracks.length;
    const structure = getSequenceStructure(sequence);
    const candidates = structure?.cacheable ? structure.adjustments
      : Array.from({ length: Math.max(0, end - targetIndex - 1) }, (_, i) => targetIndex + i + 1);
    for (const index of candidates) {
      if (index <= targetIndex || index >= end) continue;
      const adjustmentLayer = tracks[index]?.layer;
      if (!isAdjustmentLayer(adjustmentLayer)) continue;

      const adjustmentClip = getClipForLayer(adjustmentLayer);
      if (!isTopLevelClipLayer(adjustmentLayer, adjustmentClip)) continue;
      if (!isClipActiveAtProjectFrame(adjustmentClip, projectFrame)) continue;

      const controlFrame = projectFrame - finiteNumber(adjustmentClip.start, 0);
      operators.push(...readTemporalOperators(adjustmentLayer, controlFrame,
        finiteNumber(adjustmentClip.start, 0)));
    }
    return operators;
  }

  function getTemporalLayerFrame(layer, localFrame, sequence) {
    const structure = getSequenceStructure(sequence);
    if (structure?.cacheable && !structure.temporal) return null;
    const clip = getClipForLayer(layer);
    if (!clip) return null;

    const rawLocalFrame = finiteNumber(localFrame, 0);
    const outputProjectFrame = finiteNumber(clip.start, 0) + rawLocalFrame;
    // The clip contributes nothing when the output frame is outside its
    // range (its track layer is null and the compositor skips it). Mapping
    // such frames would make hidden clips visible at a warped end-state.
    if (!isClipActiveAtProjectFrame(clip, outputProjectFrame)) return null;

    const projectRate = getProjectRate(layer, sequence);
    const outputLocalFrame = rawLocalFrame;
    const operators = isAdjustmentLayer(layer)
      ? []
      : readTemporalOperators(layer, outputLocalFrame);
    const scopeOperators = isTopLevelClipLayer(layer, clip)
      ? readAdjustmentScopeOperators(sequence, layer, outputProjectFrame) : [];
    if (operators.length === 0 && scopeOperators.length === 0) return null;

    const extrapolate = isExtrapolatableLayer(layer);
    const range = getClipRange(clip);
    const mappedFrame = mapTemporalFrameWithScopes(
      rawLocalFrame,
      projectRate,
      operators,
      scopeOperators,
      range.length,
      finiteNumber(clip.start, 0),
      extrapolate,
      range.head,
    );
    const sourceFrame = clip.media && !extrapolate
      ? math.holdLastMediaFrame(mappedFrame, range.length) : mappedFrame;
    return {
      clip,
      localFrame: outputLocalFrame,
      sourceFrame,
      projectFrame: clip.start + sourceFrame,
      projectRate,
    };
  }

  // Precomp+ schedules nested video through proxy items in Main time. A proxy's
  // path lists the clips from the Main composition clip to the video clip. Walk
  // that chain like the render does: each clip's operators, then its comp offset.
  // A stage clip's own operators are already part of a sampler tap's clock.
  // Returns the video clip's source frame, or null if the chain is not drawn.
  function getNestedSourceFrame(path, projectFrame, sequence, stageClip) {
    const first = stageClip ? path.indexOf(stageClip) : 0;
    if (first < 0) return null;
    let local = projectFrame - finiteNumber(path[first].start, 0);
    for (let index = first; index < path.length; index += 1) {
      const clip = path[index], layer = clip.object;
      // A sampler also reads the frames that a cut removed from its own clip.
      const range = stageClip && index === first ? getClipRange(clip) : { head: 0, length: finiteNumber(clip.length, 0) };
      if (!(local >= -range.head && local < range.length)) return null;
      const source = math.holdLastMediaFrame(stageClip && index === first ? local
        : getTemporalLayerFrame(layer, local, sequence)?.sourceFrame ?? local, getClipRange(clip).length);
      if (index === path.length - 1) return source;
      local = source + finiteNumber(layer.offset, 0) - finiteNumber(path[index + 1].start, 0);
    }
    return null;
  }

  // The nested item a schedule must show at an output frame. A comp clip's
  // operators can select another item than the one whose window holds the frame.
  function findNestedScheduleItem(schedule, projectFrame) {
    for (const item of schedule?.items || []) {
      const path = item?.clip?.path;
      if (!path) continue;
      const source = getNestedSourceFrame(path, projectFrame, getSequenceForLayer(item.clip.object));
      if (source !== null) return { item, source };
    }
    return null;
  }

  // Sampler media inside a comp. A Main or adjustment scope maps the whole clip
  // chain. An owner's sampler tap starts at the owner, in the owner's own clock.
  function findNestedMediaInput(sequence, schedule, stage, projectFrame, allTracks, activeClips, scoped) {
    const whole = allTracks || isAdjustmentLayer(stage.layer);
    for (const item of schedule.items || []) {
      const path = item?.clip?.path;
      if (!path || !item.media || !(whole ? activeClips.has(path[0]) : path.includes(stage.clip))) continue;
      const source = scoped(() => getNestedSourceFrame(path, projectFrame, sequence, whole ? null : stage.clip));
      if (source !== null) return { schedule, item, source };
    }
    return null;
  }

  function usesSingleEvaluation(sequence, excludeSamplers = false) {
    const structure = getSequenceStructure(sequence);
    return Boolean(structure?.temporal && !(excludeSamplers && structure.sampler));
  }

  function hasNestedFrameSampler(layer) {
    const children = layer.nestedTracks?.().flatMap(track =>
      Array.from(track.clips || [], clip => clip.object)) ||
      (layer instanceof PZ.layer.composite ? layer.objects || [] : []);
    return Array.from(children).some(child =>
      child.effects?.some(effect => effect?._zoidiumFrameSampler && !PZ.zoidium?.effectBypass?.bypassed(effect)) || hasNestedFrameSampler(child));
  }

  function installSingleEvaluation(state, sequence) {
    const structure = getSequenceStructure(sequence);
    if (structure?.cacheable && structure.singleEvaluationState === state) return;
    if (structure) structure.singleEvaluationState = state;
    const visited = new WeakSet();
    function visit(layer) {
      if (!layer || visited.has(layer)) return;
      visited.add(layer);
      // Precomp+ owns clip-backed children that may not be active yet.
      for (const track of layer.nestedTracks?.() || []) {
        for (const clip of track.clips || []) visit(clip.object);
      }
      if (layer instanceof PZ.layer.composite) {
        for (const child of layer.objects || []) visit(child);
      }
      if (layer.update.__zoidiumTemporalOuterUpdate) return;
      // A layer that inherits update keeps following its prototype. Plugins
      // patch the prototype after the startup scene has already been drawn.
      const own = Object.prototype.hasOwnProperty.call(layer, "update") ? layer.update : null;
      const prototype = Object.getPrototypeOf(layer);
      const update = function temporalOuterLayerUpdate(frame) {
        delete this.__zoidiumTemporalEvaluationStamp;
        try {
          return evaluate.apply(this, arguments);
        } catch (error) {
          delete this.__zoidiumTemporalEvaluationStamp;
          throw error;
        }
      };
      function evaluate(frame) {
        const original = own || prototype.update;
        const context = state.contexts[state.contexts.length - 1];
        if (!context?.singleEvaluation || state.evaluatingLayers.has(this) ||
            state.restoringLayers.has(this)) return original.apply(this, arguments);
        // Map before Scene and Composite dispatch to their descendants.
        const mapped = state.mapLayerFrame(this, frame);
        state.evaluatingLayers.add(this);
        try { return original.call(this, mapped?.sourceFrame ?? frame); }
        finally { state.evaluatingLayers.delete(this); }
      }
      update.__zoidiumTemporalOuterUpdate = true;
      layer.update = update;
    }
    for (const track of sequence?.videoTracks || []) {
      for (const clip of track.clips || []) visit(clip.object);
    }
  }

  function getScheduleSourceFrame(schedule, projectFrame) {
    if (!Number.isFinite(projectFrame)) return projectFrame;
    // Use the item active at the output frame. Reading currentItem here
    // would return the previous frame's item because the original prepare()
    // has not run yet for this frame, which breaks mappings at clip
    // boundaries.
    const found = findScheduleItemAtFrame(schedule, projectFrame);
    const clip = found?.item?.clip || schedule?.currentItem?.clip;
    if (!found || !clip) return projectFrame;
    const layer = clip?.object;
    if (!layer) return projectFrame;
    const sequence = getSequenceForClip(clip);
    const localFrame = projectFrame - finiteNumber(clip.start, 0);
    const mapped = getTemporalLayerFrame(layer, localFrame, sequence);
    return mapped ? mapped.projectFrame : projectFrame;
  }

  function canRenderLayer(layer) {
    if (!layer) return false;
    if (isSceneLayer(layer) && !layer.pass?.camera) return false;
    if (layer instanceof PZ.layer.composite && !layer.objects?.length) return false;
    return true;
  }

  function findFrameSamplerStage(sequence, effect, projectFrame) {
    const tracks = sequence?.videoTracks || [];
    for (let trackIndex = 0; trackIndex < tracks.length; trackIndex += 1) {
      const track = tracks[trackIndex];
      if (!track || track.enabled === false || global.ZoidiumTrackSwitches?.excludedBySolo(track, tracks)) continue;
      let clip = track.getCurrentClip?.(projectFrame);
      let layer = clip?.object;
      let effectIndex = layer?.effects?.indexOf?.(effect) ?? -1;
      if (effectIndex < 0) {
        // Procedural temporal operators may evaluate an output-active owner
        // beyond its clip range. Locate its stage by identity in that case.
        clip = track.clips?.find?.((candidate) => candidate.object?.effects?.includes?.(effect));
        layer = clip?.object;
        effectIndex = layer?.effects?.indexOf?.(effect) ?? -1;
      }
      if (clip && layer && effectIndex >= 0) {
        return { clip, effect, effectIndex, layer, trackIndex };
      }
      function findNested(parent, parentClip) {
        if (!(parent instanceof PZ.layer.composite)) return null;
        const nestedClips = parent.nestedTracks?.().flatMap(track => Array.from(track.clips || []));
        const children = nestedClips || Array.from(parent.objects || [], object => ({
          start: parentClip.start, length: parentClip.length, object,
        }));
        for (const childClip of children) {
          const child = childClip.object;
          const index = child.effects?.indexOf?.(effect) ?? -1;
          if (index >= 0) return { clip: childClip, effect, effectIndex: index,
            layer: child, trackIndex, nested: true };
          const found = findNested(child, childClip);
          if (found) return found;
        }
        return null;
      }
      for (const candidate of track.clips || []) {
        const nested = findNested(candidate.object, candidate);
        if (nested) return nested;
      }
    }
    return null;
  }

  // Only these audited content producers can omit other tracks. New types,
  // shader inputs, expressions and compositions must first prove that every
  // dependency is in this serialization. Unknown content keeps the whole key.
  const localSamplerEffects = new Set([
    "echo", "timedisplacement", "ccwidetime", "timedifference", "timeoffset", "posterizetime",
    "exposure", "negative", "grayscale", "gaussianblur", "boxblur", "transform",
  ]);
  const localSamplerObjects = new Set([
    0, 1, 2, 3, 4, 5, 6, 99, 13,
    "zoidium:text-plus/text-plus",
    "zoidium:trapcode-suite/particular", "zoidium:trapcode-suite/plexus",
    "zoidium:repeater/repeater", "zoidium:repeater/linear-repeater",
    "zoidium:repeater/random-repeater", "zoidium:repeater/echo-repeater",
  ]);
  const localSamplerMaterials = new Set(["singlecolor", "image", "video", "wireframe"]);

  function samplerObjectIsLocal(object) {
    const data = typeof object?.toJSON === "function" ? object.toJSON() : object;
    if (!data || !localSamplerObjects.has(data.type)) return false;
    // Procedural producers also own internal THREE materials. Inspect only
    // authored material references exposed by their serializer.
    if (data.material && !localSamplerMaterials.has(data.material.type)) return false;
    // Plexus's nested generators/effectors/renderers are owned by Plexus, not
    // arbitrary 3D objects. Particular systems and flare stacks are likewise
    // serialized in full. Repeater targets are its authored source children.
    return data.type === "zoidium:trapcode-suite/plexus" ||
      !data.objects || data.objects.every(samplerObjectIsLocal);
  }

  function frameSamplerSerializedContentIsLocal(serialized) {
    // Inspect the actual saved representation, including custom properties and
    // serializer-added metadata. This avoids parsing and walking the whole
    // property tree a second time. Reject even empty expression/comp fields.
    return !/"(?:expression|comp|compId|_zoidiumLayerInput|_zoidiumSourceTrack)":|"track:|"link":(?!null[,}])/.test(serialized);
  }

  function frameSamplerSerializedReadsNoLayer(serialized) {
    // Native clip links only coordinate timeline edits, so they may remain.
    return !/"(?:expression|comp|compId|_zoidiumLayerInput|_zoidiumSourceTrack)":|"track:/.test(serialized);
  }

  function frameSamplerScopedContent(sequence, stage, scope) {
    if (!stage || scope || isAdjustmentLayer(stage.layer)) return null;
    const track = sequence.videoTracks?.[stage.trackIndex];
    // Native clip links coordinate timeline edits, not rendering. A linked
    // audio/video pair still reads only its own clip timing and media. Other
    // link formats remain unclassified.
    const link = stage.clip?.link;
    const nativeLink = typeof PZ !== "undefined" && typeof PZ.clipLink === "function" && link instanceof PZ.clipLink;
    if (!track || track.track3d || (link && !nativeLink) || stage.clip?.object !== stage.layer ||
      typeof stage.layer?.toJSON !== "function" || typeof stage.clip?.toJSON !== "function") return null;
    const source = stage.layer.toJSON();
    if (![0, 3, 4].includes(source?.type) ||
      Object.keys(source).some(key => !["type", "properties", "effects", "objects", "zoidiumShadowMode"].includes(key)) ||
      // Only the effects before the sampler render its input.
      !Array.from(stage.layer.effects).slice(0, stage.effectIndex)
        .every(effect => localSamplerEffects.has(effect?.type)) ||
      (source.objects && !source.objects.every(samplerObjectIsLocal))) return null;
    // Replace the owner's effects before serialization, without touching the
    // live list or its serializer. Prefix operators and nested samplers stay.
    const content = Object.assign({}, source, {
      effects: Array.from(stage.layer.effects).slice(0, stage.effectIndex),
    });
    const clip = Object.assign({}, stage.clip.toJSON(), { object: content });
    const editLink = clip.link;
    delete clip.link;
    return [clip, sequence.properties, editLink];
  }

  let pluginStateEpoch = 0;
  let lastLocalKey = null;
  if (typeof document !== "undefined") {
    document.addEventListener?.("zoidium:plugin-state-change", () => { pluginStateEpoch += 1; });
  }

  // Shared edit signals. Without the module the memo below stays off and
  // every call serializes, which is the safe fallback for a mis-ordered load.
  var signals = global.ZoidiumEditSignals ||
    (typeof module === "object" && module.exports && require("./edit-signals.js"));

  // Cheap state captured before an awaited tap. The post-await check compares
  // this stamp instead of trusting the epoch alone: a resize or an async
  // follow-up write can change the serialization without a new signal.
  function frameSamplerInputToken(sequence, compositor, stage, scope, preserveInputRGB) {
    if (!signals) return null;
    const parts = frameSamplerKeyParts(sequence, compositor, stage, scope, preserveInputRGB);
    return {
      epoch: signals.epoch,
      fingerprint: frameSamplerKeyFingerprint(sequence, compositor, stage, scope, preserveInputRGB, parts),
    };
  }

  function frameSamplerReuseDisabled() {
    return typeof PZ !== "undefined" && PZ.zoidium?.debugDisableFrameSamplerInputReuse === true;
  }

  // The serialized input key is memoized per sequence, composer, stage, scope
  // and cheap settings while the edit epoch is unchanged and no signal
  // happened inside the hot window. Between signals the project content cannot
  // change, which is the same contract the preview cache uses.
  var keyMemo = new WeakMap();
  var KEY_MEMO_LIMIT = 24;

  function frameSamplerKeyMemo(compositor) {
    let memo = keyMemo.get(compositor);
    if (!memo) {
      memo = new Map();
      keyMemo.set(compositor, memo);
    }
    return memo;
  }

  function keyIdentity(value) {
    return value && (typeof value === "object" || typeof value === "function") ?
      frameSamplerIdentity(value) : 0;
  }

  function frameSamplerKeyFingerprint(sequence, compositor, stage, scope, preserveInputRGB, parts) {
    return JSON.stringify([
      compositor.readBuffer?.width, compositor.readBuffer?.height,
      keyIdentity(sequence), keyIdentity(stage?.layer), keyIdentity(stage?.clip),
      keyIdentity(stage?.effect), keyIdentity(scope?.effect),
      stage?.effectIndex ?? null, stage?.trackIndex ?? null,
      stage?.nested ? [finiteNumber(stage.clip?.start, 0), finiteNumber(stage.clip?.length, 0)] : null,
      preserveInputRGB === true, parts.assets, parts.settings,
    ]);
  }

  function frameSamplerKeyParts(sequence, compositor, stage, scope, preserveInputRGB) {
    const assets = Object.entries(sequence.parentProject?.assets?.list || {}).map(([id, asset]) =>
      [id, asset.url, asset.sha256, asset.filename, asset.size, frameSamplerIdentity(asset),
        asset.file ? frameSamplerIdentity(asset.file) : 0]);
    // Plugin state changes also dispose every runtime; the epoch keeps a stale
    // preview key from matching across one without reading every plugin state.
    const settings = [compositor.__zoidiumRenderSettings,
      compositor.renderer?.__zoidiumViewportShading?.() || "Rendered",
      [compositor.renderer?.shadowMap?.type, compositor.renderer?.shadowMap?.enabled], pluginStateEpoch,
      frameSamplerReuseDisabled(), math.temporalMode(stage?.effect), math.temporalMode(scope?.effect),
      preserveInputRGB === true];
    if (stage?.inputClips) settings.push(stage.inputClips.map(clip => clip ? frameSamplerIdentity(clip) : 0));
    return { assets, settings };
  }

  // The input key is the serialized content itself. CM3 serializers derive
  // their output from live model state that includes plain fields (for example
  // a track's enabled flag) and plugin serializers, so no cheaper revision can
  // cover every input. The memo reuses one serialization per edit epoch; the
  // debug flag recomputes and rejects a missed signal.
  function frameSamplerInputKey(sequence, compositor, stage, scope, preserveInputRGB = false) {
    const key = memoizedFrameSamplerInputKey(sequence, compositor, stage, scope, preserveInputRGB);
    if (typeof PZ === "undefined" || PZ.zoidium?.debugAssertTemporalKeyMemo !== true) return key;
    PZ.zoidium.debug = PZ.zoidium.debug || {};
    const stats = PZ.zoidium.debug.temporalKeyAssert =
      PZ.zoidium.debug.temporalKeyAssert || { checks: 0, misses: 0 };
    stats.checks += 1;
    const fresh = serializeFrameSamplerInputKey(sequence, compositor, stage, scope, preserveInputRGB);
    if (fresh !== key) {
      stats.misses += 1;
      throw new Error("Temporal input key is not deterministic for the current project content");
    }
    return key;
  }

  function memoizedFrameSamplerInputKey(sequence, compositor, stage, scope, preserveInputRGB) {
    if (!signals || frameSamplerReuseDisabled()) {
      return serializeFrameSamplerInputKey(sequence, compositor, stage, scope, preserveInputRGB);
    }
    // While edits are hot every request serializes, exactly like the cache.
    if (signals.isHot()) {
      return serializeFrameSamplerInputKey(sequence, compositor, stage, scope, preserveInputRGB);
    }
    const parts = frameSamplerKeyParts(sequence, compositor, stage, scope, preserveInputRGB);
    const fingerprint = frameSamplerKeyFingerprint(sequence, compositor, stage, scope, preserveInputRGB, parts);
    const memo = frameSamplerKeyMemo(compositor);
    const cached = memo.get(fingerprint);
    if (cached && cached.epoch === signals.epoch) return cached.value;
    const value = serializeFrameSamplerInputKey(sequence, compositor, stage, scope, preserveInputRGB, parts);
    memo.delete(fingerprint);
    memo.set(fingerprint, { epoch: signals.epoch, value });
    while (memo.size > KEY_MEMO_LIMIT) memo.delete(memo.keys().next().value);
    return value;
  }

  // True when the recorded revision still describes the live project. It
  // follows the memo's own reuse rule: while edits are hot, after any signal,
  // or when the cheap stamp differs, the serialized value is compared again.
  // A runtime without the signal module always compares values.
  function frameSamplerInputIsCurrent(revision, token, sequence, compositor, stage, scope, preserveInputRGB) {
    if (!signals || !token) {
      return revision === serializeFrameSamplerInputKey(sequence, compositor, stage, scope, preserveInputRGB);
    }
    if (signals.isHot() || signals.epoch !== token.epoch) {
      return revision === serializeFrameSamplerInputKey(sequence, compositor, stage, scope, preserveInputRGB);
    }
    const parts = frameSamplerKeyParts(sequence, compositor, stage, scope, preserveInputRGB);
    if (frameSamplerKeyFingerprint(sequence, compositor, stage, scope, preserveInputRGB, parts) !== token.fingerprint) {
      return revision === serializeFrameSamplerInputKey(sequence, compositor, stage, scope, preserveInputRGB);
    }
    return true;
  }

  function serializeFrameSamplerInputKey(sequence, compositor, stage, scope, preserveInputRGB = false, parts) {
    const scoped = !frameSamplerReuseDisabled() && frameSamplerScopedContent(sequence, stage, scope);
    const context = parts || frameSamplerKeyParts(sequence, compositor, stage, scope, preserveInputRGB);
    const assets = context.assets;
    const settings = context.settings;

    if (scoped) {
      const serialized = JSON.stringify(["layer-prefix", compositor.readBuffer.width, compositor.readBuffer.height,
        scoped, sequence.videoTracks[stage.trackIndex].enabled, assets, settings]);
      // Rechecks after each awaited tap usually see the same content again.
      if (serialized === lastLocalKey) return serialized;
      if (frameSamplerSerializedContentIsLocal(serialized)) return (lastLocalKey = serialized);
    }
    const whole = () => JSON.stringify([compositor.readBuffer.width, compositor.readBuffer.height,
      sequence, sequence.videoTracks.map(track => track.enabled),
      assets, settings, stage?.nested ? [stage.clip.start, stage.clip.length, stage.layer] : null]);
    const layer = stage?.layer;
    if (!layer || frameSamplerReuseDisabled() || typeof layer.toJSON !== "function") return whole();
    // The sampler and later effects never feed its own input. Serialize the
    // whole sequence with this layer cut before the sampler, so editing the
    // time effect keeps inputs even when other tracks are in the key. A
    // synchronous own-property override leaves the live serializer untouched.
    const prefix = Object.assign({}, layer.toJSON(), {
      effects: Array.from(layer.effects || []).slice(0, stage.effectIndex),
    });
    const own = Object.prototype.hasOwnProperty.call(layer, "toJSON") ? layer.toJSON : null;
    let serialized;
    layer.toJSON = () => prefix;
    try {
      serialized = "effect-prefix" + whole();
    } finally {
      if (own) layer.toJSON = own;
      else delete layer.toJSON;
    }
    // Expressions, layer inputs and compositions can read the cut effects.
    return frameSamplerSerializedReadsNoLayer(serialized) ? serialized : whole();
  }

  const frameSamplerIdentities = new WeakMap();
  let nextFrameSamplerIdentity = 1;
  function frameSamplerIdentity(effect) {
    let id = frameSamplerIdentities.get(effect);
    if (!id) {
      id = nextFrameSamplerIdentity++;
      frameSamplerIdentities.set(effect, id);
    }
    return id;
  }

  registry.layers = {
    frameSamplerInputKey,
    frameSamplerInputIsCurrent,
    frameSamplerInputToken,
    frameSamplerIdentity,
    frameSamplerReuseDisabled,
    frameSamplerScopedContent,
    frameSamplerSerializedContentIsLocal,
    frameSamplerSerializedReadsNoLayer,
    usesSingleEvaluation,
    hasNestedFrameSampler,
    installSingleEvaluation,
    getClipRange,
    getClipMediaTime,
    getItemMediaTime,
    getNestedMediaTime,
    getItemClip,
    readsPastCut,
    getSequenceForLayer: getSequenceForLayer,
    getClipForLayer: getClipForLayer,
    getSequenceForClip: getSequenceForClip,
    isTopLevelClipLayer: isTopLevelClipLayer,
    getProjectRate: getProjectRate,
    isAdjustmentLayer: isAdjustmentLayer,
    isSceneLayer: isSceneLayer,
    isExtrapolatableLayer: isExtrapolatableLayer,
    findScheduleItemAtFrame: findScheduleItemAtFrame,
    getVideoTrackIndex: getVideoTrackIndex,
    isClipActiveAtProjectFrame: isClipActiveAtProjectFrame,
    readTemporalOperators: readTemporalOperators,
    readTemporalOperatorsBeforeIndex: readTemporalOperatorsBeforeIndex,
    readTemporalOperatorsAfterIndex: readTemporalOperatorsAfterIndex,
    getAdjustmentEffectFrame: getAdjustmentEffectFrame,
    installEffectUpdatePatches: installEffectUpdatePatches,
    readAdjustmentScopeOperators: readAdjustmentScopeOperators,
    getTemporalLayerFrame: getTemporalLayerFrame,
    getScheduleSourceFrame: getScheduleSourceFrame,
    getNestedSourceFrame: getNestedSourceFrame,
    findNestedScheduleItem: findNestedScheduleItem,
    findNestedMediaInput: findNestedMediaInput,
    canRenderLayer: canRenderLayer,
    findFrameSamplerStage: findFrameSamplerStage,
  };
  if (typeof module === "object" && module.exports) module.exports = registry.layers;
})(typeof globalThis !== "undefined" ? globalThis : this);

