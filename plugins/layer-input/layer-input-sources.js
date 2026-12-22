"use strict";

// Layer Input source model: track identity, source tokens, Loaded through the shared bundle loader; created per activation
// by the plugin entry with (state, deps), where deps carries the sibling
// parts once the entry has wired them.

const shared = require("./layer-input-state.js");
const state = shared.state;

module.exports = function createSources(state, deps) {
  function isVideoTrack(value) {
    return Boolean(state.PZ?.track?.video && value instanceof state.PZ.track.video);
  }

  function getParentObject(value) {
    if (!value) return null;
    // Detached or partially unloaded objects may throw on access.
    try {
      return value.parentObject || null;
    } catch (_error) {
      return null;
    }
  }

  function getOwnerTrack(value) {
    let current = value;
    for (let depth = 0; current && depth < 64; depth += 1) {
      if (isVideoTrack(current)) return current;
      const parent = getParentObject(current);
      if (parent === current) return null;
      current = parent;
    }
    return null;
  }

  function getProject(value) {
    // Detached objects may throw when reading their project link.
    try {
      return value?.parentProject || null;
    } catch (_error) {
      return null;
    }
  }

  function readNumericProperty(property, frame, fallback) {
    try {
      const value = property?.get?.(frame);
      return Number.isFinite(Number(value)) ? Number(value) : fallback;
    } catch (_error) {
      return fallback;
    }
  }

  function isAttachedTrack(track, project) {
    return isVideoTrack(track) && (!project || getProject(track) === project);
  }

  function hasTrackId(track, id) {
    const project = getProject(track) || state.editor?.project;
    return getProjectTracks(project).some(
      (candidate) => candidate !== track && candidate?._zoidiumLayerInputId === id
    );
  }

  function generateTrackId(track) {
    let id = "";
    do {
      id = `track-${state.nextTrackId}`;
      state.nextTrackId += 1;
    } while (hasTrackId(track, id));
    return id;
  }

  function ensureTrackId(track, requestedId) {
    if (!track || typeof track !== "object") return "";
    let id = track._zoidiumLayerInputId;
    if (typeof requestedId === "string" && requestedId.trim()) id = requestedId.trim();
    if (typeof id !== "string" || !id || hasTrackId(track, id)) id = generateTrackId(track);
    // Non-extensible host objects may reject defineProperty; plain assignment carries the same id.
    try {
      Object.defineProperty(track, "_zoidiumLayerInputId", {
        configurable: true,
        enumerable: false,
        value: id,
        writable: true,
      });
    } catch (_error) {
      track._zoidiumLayerInputId = id;
    }
    return id;
  }

  function trackToken(track) {
    if (!track || typeof track !== "object") return "";
    let id = state.trackIds.get(track);
    if (!id) {
      id = ensureTrackId(track);
      state.trackIds.set(track, id);
    }
    return `${shared.SOURCE_ID_PREFIX}${id}`;
  }

  function parseTrackToken(value) {
    if (typeof value !== "string" || !value.startsWith(shared.SOURCE_PREFIX)) return null;
    if (value.startsWith(shared.SOURCE_ID_PREFIX)) {
      const id = value.slice(shared.SOURCE_ID_PREFIX.length).trim();
      return id ? { id } : null;
    }
    try {
      const address = JSON.parse(value.slice(shared.SOURCE_PREFIX.length));
      return Array.isArray(address) ? { address } : null;
    } catch (_error) {
      return null;
    }
  }

  // A legacy token names a track by its position. The position is read once,
  // when the token is first resolved, and the result is kept while the token
  // stays the same. A later reorder or delete must not point the token at the
  // track that took over the old slot.
  function isAddressToken(value) {
    if (typeof value !== "string" || !value.startsWith(shared.SOURCE_PREFIX)) return false;
    if (value.startsWith(shared.SOURCE_ID_PREFIX)) return false;
    return Boolean(parseTrackToken(value)?.address);
  }

  function isSequenceMember(track, project) {
    try {
      const tracks = project?.sequence?.videoTracks;
      if (!tracks || typeof tracks.length !== "number") return false;
      for (let i = 0; i < tracks.length; i++) if (tracks[i] === track) return true;
      return false;
    } catch (_error) {
      return false;
    }
  }

  // True while a positional token keeps the binding it was first resolved to.
  // The stored token is unchanged and the binding must not be resolved again.
  function isPinnedSource(sourceState, value, project) {
    return Boolean(
      sourceState?._zoidiumSourcePinned &&
        sourceState._zoidiumSourceToken === value &&
        value &&
        sourceState._zoidiumSourcePinProject === project
    );
  }

  function pinSource(sourceState, value, track, project) {
    if (!sourceState) return;
    sourceState._zoidiumSourceToken = value;
    sourceState._zoidiumSourceTrack = track || null;
    sourceState._zoidiumSourcePinProject = project || null;
    // Only a resolved position is pinned; an unknown one can still bind later.
    sourceState._zoidiumSourcePinned = Boolean(track) && isAddressToken(value);
  }

  function clearSourceBinding(sourceState) {
    if (!sourceState) return;
    sourceState._zoidiumSourceToken = "";
    sourceState._zoidiumSourceTrack = null;
    sourceState._zoidiumSourcePinProject = null;
    sourceState._zoidiumSourcePinned = false;
  }

  function resolveTrackToken(consumer, value) {
    const parsed = parseTrackToken(value);
    if (!parsed) return null;
    const project = getProject(consumer) || state.editor?.project;
    if (!project) return null;
    if (parsed.id) {
      try {
        const tracks = project.sequence?.videoTracks;
        if (tracks && typeof tracks.length === "number") {
          for (let i = 0; i < tracks.length; i++) {
            if (ensureTrackId(tracks[i]) === parsed.id) return tracks[i];
          }
        }
      } catch (_error) {
        return null;
      }
      return null;
    }
    if (!project.addressLookup) return null;
    // A stale address may throw; the caller reports the track as missing.
    try {
      const track = project.addressLookup(parsed.address);
      return isAttachedTrack(track, project) ? track : null;
    } catch (_error) {
      return null;
    }
  }

  function getSourceProperties(consumer) {
    if (!consumer) return [];
    try {
      const customProperties = consumer.customProperties;
      if (customProperties && consumer.type === 1 && customProperties.length > 0) {
        let properties = null;
        for (let i = 0; i < customProperties.length; i++) {
          if (customProperties[i]?.definition?._zoidiumLayerSource) {
            if (!properties) properties = [];
            properties.push(customProperties[i]);
          }
        }
        if (properties) return properties;
      }
    } catch (_error) {
      // Detached consumers may throw when reading their property lists.
    }
    try {
      const property = consumer.properties?.source;
      return property ? [property] : [];
    } catch (_error) {
      return [];
    }
  }

  function getSourceProperty(consumer, sourceProperty) {
    return sourceProperty || getSourceProperties(consumer)[0] || null;
  }

  function getSourceState(consumer, sourceProperty) {
    const property = getSourceProperty(consumer, sourceProperty);
    return property && property !== consumer?.properties?.source ? property : consumer;
  }

  // Only a string can be a source token. A saved empty source can arrive as
  // the serialized definition record, which CM3's static property load keeps
  // when the saved value is falsy; that reads as no source, not as a missing
  // track.
  function readSourceValue(property) {
    try {
      const value = property?.get?.();
      return typeof value === "string" ? value : "";
    } catch (_error) {
      return "";
    }
  }

  function getConsumerTrack(consumer, sourceProperty) {
    if (!consumer) return null;
    const property = getSourceProperty(consumer, sourceProperty);
    const sourceState = getSourceState(consumer, property);
    const value = readSourceValue(property);
    let consumerHasImage = false;
    try {
      consumerHasImage = Boolean(consumer.properties?.sourceImage);
    } catch (_error) {
      // Detached consumers have no image property.
    }
    if (value === "image" && consumerHasImage) {
      if (sourceState) {
        clearSourceBinding(sourceState);
        sourceState._zoidiumSourceError = "";
      }
      return null;
    }
    const project = getProject(consumer) || state.editor?.project;
    // A positional token keeps the binding it was resolved to. Reordering or
    // deleting tracks must not point it at the track that took the old slot.
    if (isPinnedSource(sourceState, value, project)) {
      const pinned = sourceState._zoidiumSourceTrack;
      if (isAttachedTrack(pinned, project) && isSequenceMember(pinned, project)) {
        if (sourceState._zoidiumSourceError !== "cycle") sourceState._zoidiumSourceError = "";
        return pinned;
      }
      sourceState._zoidiumSourceError = "missing";
      return null;
    }
    // The cached track stays valid only while the stored token still names
    // it; an undo or a reset that bypasses the source edit clears the result.
    if (
      isAttachedTrack(sourceState?._zoidiumSourceTrack, project) &&
      sourceState._zoidiumSourceToken === value
    ) {
      return sourceState._zoidiumSourceTrack;
    }
    const track = resolveTrackToken(consumer, value);
    if (sourceState) {
      pinSource(sourceState, value, track, project);
      if (value) sourceState._zoidiumSourceError = track ? "" : "missing";
      else if (sourceState._zoidiumSourceError !== "cycle") sourceState._zoidiumSourceError = "";
    }
    return track;
  }

  function getSourceError(consumer, sourceProperty) {
    return getSourceState(consumer, sourceProperty)?._zoidiumSourceError || "";
  }

  function normalizeSourceMode(value) {
    const mode = typeof value === "string" ? value.trim().toLowerCase() : "";
    return shared.SOURCE_MODE_VALUES.has(mode) ? mode : shared.DEFAULT_SOURCE_MODE;
  }

  function getSourceMode(consumer, sourceProperty) {
    const property = getSourceProperty(consumer, sourceProperty);
    const sourceState = getSourceState(consumer, property);
    return normalizeSourceMode(
      sourceState?._zoidiumSourceMode ??
        property?._zoidiumSourceMode ??
        property?.type?._zoidiumLayerInputMode ??
        property?.definition?._zoidiumLayerInputMode
    );
  }

  function setSourceMode(consumer, value, options = {}) {
    if (!consumer) return false;
    const property = getSourceProperty(consumer, options.sourceProperty);
    if (!property) return false;

    const sourceState = getSourceState(consumer, property);
    const previous = getSourceMode(consumer, property);
    const mode = normalizeSourceMode(value);
    if (sourceState) sourceState._zoidiumSourceMode = mode;
    property._zoidiumSourceMode = mode;

    // Custom shader properties serialize their custom type definition. Keep
    // the selected mode on a per-property copy so separate inputs do not
    // mutate the shared Layer Input picker definition.
    if (property.type && typeof property.type === "object") {
      property.type = { ...property.type, _zoidiumLayerInputMode: mode };
    }

    if (previous !== mode) {
      consumer.fragmentShaderNeedsUpdate = true;
      try {
        property.onChanged?.update?.(property.get?.());
      } catch (_error) {
        // A detached property cannot refresh its editor, but keeps the mode.
      }
      globalThis.ZoidiumFrameCache?.touch?.("layer-input-source-mode");
    }
    return true;
  }

  function getSourceModeOptions() {
    return shared.SOURCE_MODE_OPTIONS.map((option) => ({ ...option }));
  }

  function getProjectTracks(project) {
    try {
      const tracks = project?.sequence?.videoTracks;
      return tracks && typeof tracks.length === "number" ? Array.from(tracks) : [];
    } catch (_error) {
      return [];
    }
  }

  function getConsumerEdges(project, overrideConsumer, overrideTrack, overrideProperty) {
    const edges = new Map();
    for (const consumer of state.consumers) {
      if (getProject(consumer) !== project) continue;
      const owner = getOwnerTrack(consumer);
      if (!owner) continue;
      for (const property of getSourceProperties(consumer)) {
        const target =
          consumer === overrideConsumer && property === overrideProperty
            ? overrideTrack
            : getConsumerTrack(consumer, property);
        if (!target) continue;
        const targets = edges.get(owner) || new Set();
        targets.add(target);
        edges.set(owner, targets);
      }
    }
    if (overrideConsumer && overrideTrack && !getSourceProperties(overrideConsumer).includes(overrideProperty)) {
      const owner = getOwnerTrack(overrideConsumer);
      if (owner) {
        const targets = edges.get(owner) || new Set();
        targets.add(overrideTrack);
        edges.set(owner, targets);
      }
    }
    return edges;
  }

  function canReach(edges, start, target) {
    if (start === target) return true;
    const visited = new Set();
    const pending = [start];
    while (pending.length > 0) {
      const current = pending.pop();
      if (current === target) return true;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const next of edges.get(current) || []) {
        if (!visited.has(next)) pending.push(next);
      }
    }
    return false;
  }

  function wouldCreateCycle(consumer, target, sourceProperty) {
    const project = getProject(consumer) || state.editor?.project;
    const owner = getOwnerTrack(consumer);
    if (!project || !owner || !target) return false;
    const property = getSourceProperty(consumer, sourceProperty);
    const edges = getConsumerEdges(project, consumer, target, property);
    return canReach(edges, target, owner);
  }

  function clearSourceProperty(consumer, sourceProperty) {
    const property = getSourceProperty(consumer, sourceProperty);
    const sourceState = getSourceState(consumer, property);
    if (!property || !readSourceValue(property) || sourceState?._zoidiumSourceUpdating) return;
    sourceState._zoidiumSourceUpdating = true;
    try {
      property.set("");
      // A cycle clears the source without an edit signal; tell the preview
      // cache so it does not keep showing the frame with the old source.
      globalThis.ZoidiumFrameCache?.touch?.("layer-input-source");
    } catch (_error) {
      // A deleted source property has nothing left to clear.
    } finally {
      sourceState._zoidiumSourceUpdating = false;
    }
  }

  function setConsumerSource(consumer, value, options = {}) {
    if (!consumer) return false;
    const property = getSourceProperty(consumer, options.sourceProperty);
    const sourceState = getSourceState(consumer, property);
    const sourceValue = typeof value === "string" ? value : "";
    let hasImageProperty = false;
    try {
      hasImageProperty = Boolean(consumer.properties?.sourceImage);
    } catch (_error) {
      // Detached consumers have no image property.
    }
    if (!sourceValue || (sourceValue === "image" && hasImageProperty)) {
      clearSourceBinding(sourceState);
      sourceState._zoidiumSourceError = "";
      return true;
    }

    const target = resolveTrackToken(consumer, sourceValue);
    if (!target) {
      clearSourceBinding(sourceState);
      sourceState._zoidiumSourceError = "missing";
      if (options.fromUser && !sourceState._zoidiumSourceUpdating) {
        clearSourceProperty(consumer, property);
        sourceState._zoidiumSourceError = "missing";
      }
      return false;
    }
    if (wouldCreateCycle(consumer, target, property)) {
      clearSourceBinding(sourceState);
      sourceState._zoidiumSourceError = "cycle";
      clearSourceProperty(consumer, property);
      sourceState._zoidiumSourceError = "cycle";
      return false;
    }

    pinSource(sourceState, sourceValue, target, getProject(consumer) || state.editor?.project);
    sourceState._zoidiumSourceError = "";
    if (property && readSourceValue(property) !== sourceValue && !sourceState._zoidiumSourceUpdating) {
      sourceState._zoidiumSourceUpdating = true;
      try {
        property.set(sourceValue);
        globalThis.ZoidiumFrameCache?.touch?.("layer-input-source");
      } finally {
        sourceState._zoidiumSourceUpdating = false;
      }
    }
    deps.scheduleValidation(getProject(consumer) || state.editor?.project);
    return true;
  }

  function getCurrentSourceToken(consumer, sourceProperty) {
    const property = getSourceProperty(consumer, sourceProperty);
    const target = getConsumerTrack(consumer, property);
    return target ? trackToken(target) : readSourceValue(property);
  }

  function getClipLabel(track) {
    try {
      const clip = track?.clips?.[0];
      const value = clip?.properties?.name?.get?.();
      return value ? String(value) : "";
    } catch (_error) {
      return "";
    }
  }

  function getSourceOptions(consumer, sourceProperty) {
    const project = getProject(consumer) || state.editor?.project;
    const owner = getOwnerTrack(consumer);
    const property = getSourceProperty(consumer, sourceProperty);
    let emptyLabel = "(No source)";
    let shaderInput = false;
    let hasImageProperty = false;
    try {
      emptyLabel = property?.definition?.items?.[0]?.name || emptyLabel;
      shaderInput = Boolean(property?.definition?._zoidiumShaderLayerSource);
      hasImageProperty = Boolean(consumer.properties?.sourceImage);
    } catch (_error) {
      // A detached property or consumer keeps the base option only.
    }
    const options = [{ value: "", label: emptyLabel, disabled: false }];
    if (hasImageProperty && !shaderInput) {
      options.push({ value: "image", label: "Image", disabled: false });
    }
    const tracks = getProjectTracks(project);
    const edges = project && owner ? getConsumerEdges(project, consumer, null, property) : null;
    for (let index = 0; index < tracks.length; index++) {
      const track = tracks[index];
      const clipLabel = getClipLabel(track);
      const suffix = clipLabel ? ` — ${clipLabel}` : "";
      options.push({
        value: trackToken(track),
        label: `Track ${index + 1}${suffix}`,
        disabled: track === owner || Boolean(edges && canReach(edges, track, owner)),
      });
    }
    const current = getCurrentSourceToken(consumer, sourceProperty);
    if (current && !options.some((option) => option.value === current)) {
      options.push({ value: current, label: "(Missing source)", disabled: true });
    }
    return options;
  }

  function getSourceStatus(consumer, sourceProperty) {
    switch (getSourceError(consumer, sourceProperty)) {
      case "cycle":
        return "Circular source reference";
      case "missing":
        return "Source track is missing";
      default:
        return "";
    }
  }

  function getConsumerFrame(consumer, context) {
    const localFrame = consumer?._zoidiumLocalFrame;
    let clip = null;
    try {
      clip = consumer?.tryGetParentOfType?.(state.PZ?.clip);
    } catch (_error) {
      clip = null;
    }
    try {
      if (Number.isFinite(localFrame) && clip && Number.isFinite(clip.start)) {
        return clip.start + localFrame;
      }
    } catch (_error) {
      // A detached clip falls back to the context frame.
    }
    return context?.frame || 0;
  }

  return {
    canReach,
    clearSourceProperty,
    ensureTrackId,
    generateTrackId,
    getClipLabel,
    getConsumerEdges,
    getConsumerFrame,
    getConsumerTrack,
    getCurrentSourceToken,
    getOwnerTrack,
    getParentObject,
    getProject,
    getProjectTracks,
    getSourceError,
    getSourceMode,
    getSourceModeOptions,
    getSourceOptions,
    getSourceProperties,
    getSourceProperty,
    getSourceState,
    getSourceStatus,
    hasTrackId,
    isAttachedTrack,
    isPinnedSource,
    isVideoTrack,
    normalizeSourceMode,
    parseTrackToken,
    readNumericProperty,
    readSourceValue,
    resolveTrackToken,
    setConsumerSource,
    setSourceMode,
    trackToken,
    wouldCreateCycle,
  };
};
