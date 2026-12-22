// Precomp+ engine (split from comps.js).
// Editing sessions, public operations and the project-serialization helper.
// Nested rendering and scheduling live in comps-nested.js. Loaded through the
// shared bundle module loader with PZ in scope.
const model = require("./comps-model.js");
const nested = require("./comps-nested.js");
const adoptCompLayer = nested.adoptCompLayer;
const analyzeVideo = nested.analyzeVideo;
const RENDER_COPIES = nested.renderCopiesFlag;
const setEditor = nested.setEditor;
const timeline = require("./comps-timeline.js");
const COMP_TYPE = model.COMP_TYPE;
const MAIN_ID = model.MAIN_ID;
const clone = model.clone;
const result = model.result;
const fail = model.fail;
const isCompMedia = model.isCompMedia;
const compMedia = model.compMedia;
const findComp = model.findComp;
const compName = model.compName;
const lengthOf = model.lengthOf;
const liveLengthOf = model.liveLengthOf;
const liveTracks = model.liveTracks;
const liveMarkers = model.liveMarkers;
const compMarkers = model.compMarkers;
const withCompMarkers = model.withCompMarkers;
const mainLength = model.mainLength;
const commitActive = model.commitActive;
const sequenceFor = model.sequenceFor;
const newCompId = model.newCompId;
const cloneCompRef = model.cloneCompRef;
const nameProblem = model.nameProblem;
const uniqueName = model.uniqueName;
const usageOf = model.usageOf;
const usageCounts = model.usageCounts;
const describeUsage = model.describeUsage;
const reaches = model.reaches;
const collectAssetKeys = model.collectAssetKeys;
const snapshotMedia = model.snapshotMedia;
const trackSwitches = model.trackSwitches;
const findTimelineTracks = timeline.findTimelineTracks;
const refreshTimeline = timeline.refreshTimeline;
const syncSharedProperties = timeline.syncSharedProperties;
const applySequence = timeline.applySequence;
const runOperation = timeline.runOperation;
const cmdInsertComp = timeline.cmdInsertComp;
const cmdRemoveComp = timeline.cmdRemoveComp;
const cmdRenameComp = timeline.cmdRenameComp;
const sessions = new WeakMap();
const listeners = new Set();


function notifyListeners() {
  listeners.forEach(function (fn) {
    try {
      fn();
    } catch (error) {
      console.error("[Precomp+] listener failed:", error);
    }
  });
}

function sessionOf(project) {
  let session = sessions.get(project);
  if (!session) {
    session = { activeId: null, mainJSON: null, timelines: new Map() };
    // The project resource collector must also see parked authored timelines.
    // Project.toJSON ignores this runtime-only ownership list.
    project.__zoidiumPrecompTimelines = [];
    sessions.set(project, session);
  }
  return session;
}

function openComp(editor, id) {
  const project = editor && editor.project;
  if (!project || !project.sequence) return fail("Open a project first.");
  const session = sessionOf(project);
  const wantsMain = id === null || id === undefined || id === MAIN_ID;
  const target = wantsMain ? null : findComp(project, id);
  if (!wantsMain && !target) return fail("That composition no longer exists.");

  const nextId = target ? target.comp.id : null;
  if (session.activeId === nextId) return result(true);
  if (editor.history.operation !== null) return fail("Finish the current edit before switching compositions.");
  runOperation(editor, function () {
    switchComp({ editor, id: nextId });
  });
  return result(true);
}

function invalidateRenderCopies(node) {
  if (!node) return;
  if (node.compId) {
    for (const track of [...(node.nested || []), ...(node.nestedAudio || [])]) {
      for (const clip of track.clips) clip.unload();
    }
    node.nested = null;
    node.nestedAudio = null;
    node.activeClips.length = 0;
    node.objects.length = 0;
    return;
  }
  if (Array.isArray(node)) node.forEach(invalidateRenderCopies);
  else for (const child of node.children || []) invalidateRenderCopies(child);
}

function switchComp({ editor, id }) {
  const project = editor.project, session = sessionOf(project);
  const previous = session.activeId;
  PZ.zoidium?.projectResources?.observeGraph(project);
  const outgoing = timeline.captureSequence(project.sequence);
  const prior = session.timelines.get(previous);
  // Update the same state object. History entries and the resource collector
  // own it until the project is replaced.
  const state = prior || {};
  Object.assign(state, outgoing);
  session.timelines.set(previous, state);
  if (!prior) project.__zoidiumPrecompTimelines.push(state);
  if (previous === null) session.mainJSON = outgoing.json;
  else commitActive(project, session);
  syncSharedProperties(session, outgoing.json.properties);

  // Authored tracks survive a switch; nested render instances must reflect
  // the newly committed source when a containing timeline is drawn again.
  for (const parked of session.timelines.values()) {
    for (const track of parked.videoTracks) {
      for (const clip of track.clips) invalidateRenderCopies(clip.object);
    }
  }
  const incoming = session.timelines.get(id);
  require("./comps-resources.js").suspend(state, project.sequence);
  session.activeId = id;
  if (incoming) timeline.restoreSequence(editor, incoming);
  else {
    const target = findComp(project, id);
    timeline.detachTracks(project.sequence);
    const open = () => applySequence(editor, sequenceFor(project, target)), guard = PZ.zoidium?.projectLoadGuard;
    if (guard?.loadPart) guard.loadPart(project, id + "/video", open);
    else open();
  }
  if (id === null) session.mainJSON = null;
  editor.history.pushCommand(switchComp, { editor, id: previous });
  notifyListeners();
}

function leaveForDeletion(editor) {
  switchComp({ editor, id: null });
  return result(true);
}

function precompose(editor, rawName) {
  const project = editor && editor.project;
  if (!project || !project.sequence) return fail("Open a project first.");
  const seq = project.sequence;
  const session = sessionOf(project);
  const tracks = findTimelineTracks(editor);
  if (!tracks) return fail("The timeline is not ready yet.");

  const name = String(rawName == null ? "" : rawName).trim();
  const problem = nameProblem(project, name, null);
  if (problem) return fail(problem);

  tracks.selectClips();
  const selected = new Set(Array.from(tracks.selection || []));
  const pickedVideo = [];
  const pickedAudio = [];
  seq.videoTracks.forEach(function (track, trackIdx) {
    track.clips.forEach(function (clip) {
      if (selected.has(clip)) pickedVideo.push({ clip: clip, trackIdx: trackIdx });
    });
  });
  seq.audioTracks.forEach(function (track, trackIdx) {
    track.clips.forEach(function (clip) {
      if (selected.has(clip)) pickedAudio.push({ clip: clip, trackIdx: trackIdx });
    });
  });
  const picked = pickedVideo.concat(pickedAudio);
  if (!picked.length) return fail("Select one or more clips on the timeline first.");
  const isLocked = globalThis.ZoidiumTrackSwitches?.isLocked;
  if (isLocked && picked.some(({ clip }) => isLocked(clip) || clip.link?.clips?.some(isLocked))) {
    return fail("Unlock the selected tracks and their linked clips before pre-composing.");
  }

  const minStart = Math.min.apply(null, picked.map(function (p) { return p.clip.start; }));
  const maxEnd = Math.max.apply(null, picked.map(function (p) { return p.clip.start + p.clip.length; }));

  // Only a video selection leaves a composition clip on Main, so only video
  // tracks need a free span for it.
  let trackIdx = -1;
  if (pickedVideo.length) {
    trackIdx = freeTrackFor(seq, pickedVideo, minStart, maxEnd);
    if (trackIdx < 0) {
      return fail("The selected clips overlap other clips on their tracks. Move those clips first.");
    }
  }

  const moved = picked.map(function (p) { return clone(p.clip); });
  if (session.activeId !== null && reaches(project, session, moved, session.activeId)) {
    return fail("A composition cannot contain itself.");
  }

  // Group the moved clips by source track so multi-track selections keep
  // their layering, preserving each track's switches.
  function groupByTrack(list, kind) {
    const byTrack = new Map();
    list.forEach(function (p) {
      if (!byTrack.has(p.trackIdx)) {
        byTrack.set(p.trackIdx, {
          trackIdx: p.trackIdx,
          switches: trackSwitches(kind === 0 ? seq.videoTracks[p.trackIdx] : seq.audioTracks[p.trackIdx]),
          clips: [],
        });
      }
      byTrack.get(p.trackIdx).clips.push(p);
    });
    return Array.from(byTrack.values()).sort(function (a, b) { return a.trackIdx - b.trackIdx; }).map(function (group) {
      const clips = group.clips.slice().sort(function (a, b) { return a.clip.start - b.clip.start; });
      const json = Object.assign({ type: kind, clips: clips.map(function (p) {
        const clipJSON = clone(p.clip);
        clipJSON.start -= minStart;
        clipJSON.link = null;
        return clipJSON;
      }) }, group.switches);
      return json;
    });
  }
  const data = groupByTrack(pickedVideo, 0).concat(groupByTrack(pickedAudio, 1));

  const elements = timelineElementsFor(tracks, picked.map(function (p) { return p.clip; }));
  if (elements.length !== picked.length) {
    return fail("The timeline is still updating. Try Pre-compose again.");
  }

  const id = newCompId(project);
  const snapshot = {
    name: name,
    data: data,
    assets: collectAssetKeys(project, data),
    comp: { id: id, clipLinks: null },
  };
  runOperation(editor, function () {
    cmdInsertComp({ editor: editor, project: project, snapshot: snapshot, index: project.media.length });
    tracks.deleteClips(elements);
    if (pickedVideo.length) {
      const newIdx = seq.videoTracks[trackIdx].clips.filter(function (clip) {
        return clip.start < minStart;
      }).length;
      tracks.createClip({
        type: 0,
        newTrackIdx: trackIdx,
        newIdx: newIdx,
        start: minStart,
        length: maxEnd - minStart,
        data: {
          properties: { name: name },
          object: { type: COMP_TYPE, compId: id, offset: 0, properties: { name: name }, effects: [], objects: [] },
        },
      });
    }
  });
  timeline.clearSelection(tracks);
  notifyListeners();
  return result(true, "", {
    id: id,
    name: name,
    moved: pickedVideo.length,
    movedAudio: pickedAudio.length,
  });
}

function freeTrackFor(seq, picked, minStart, maxEnd) {
  const selectedClips = new Set(picked.map(function (p) { return p.clip; }));
  const candidates = Array.from(new Set(picked.map(function (p) { return p.trackIdx; }))).sort(function (a, b) { return a - b; });
  const hasEnabled = candidates.some(function (index) { return seq.videoTracks[index].enabled !== false; });
  for (let i = 0; i < candidates.length; i++) {
    const track = seq.videoTracks[candidates[i]];
    if (hasEnabled && track.enabled === false) continue;
    const blocked = track.clips.some(function (clip) {
      return !selectedClips.has(clip) && clip.start < maxEnd && clip.start + clip.length > minStart;
    });
    if (!blocked) return candidates[i];
  }
  return -1;
}

function timelineElementsFor(tracks, clips) {
  const wanted = new Set(clips);
  const container = tracks.container;
  if (!container || !container.getElementsByClassName) return [];
  return Array.from(container.getElementsByClassName("clip")).filter(function (el) {
    return el.pz_object && wanted.has(el.pz_object);
  });
}

function renameComp(editor, id, rawName) {
  const project = editor.project;
  const media = findComp(project, id);
  if (!media) return fail("That composition no longer exists.");
  const name = String(rawName == null ? "" : rawName).trim();
  if (name === compName(media)) return result(true);
  const problem = nameProblem(project, name, id);
  if (problem) return fail(problem);
  runOperation(editor, function () {
    cmdRenameComp({ editor: editor, project: project, id: id, name: name });
  });
  notifyListeners();
  return result(true);
}

function duplicateComp(editor, id) {
  const project = editor.project;
  const session = sessionOf(project);
  const media = findComp(project, id);
  if (!media) return fail("That composition no longer exists.");
  if (session.activeId === id) commitActive(project, session);
  const snapshot = snapshotMedia(project, media);
  snapshot.comp.id = newCompId(project);
  snapshot.name = uniqueName(project, compName(media) + " copy");
  const index = project.media.indexOf(media) + 1;
  runOperation(editor, function () {
    cmdInsertComp({ editor: editor, project: project, snapshot: snapshot, index: index });
  });
  notifyListeners();
  return result(true, "", { id: snapshot.comp.id });
}

function openSourceOfClip(editor, clip) {
  const project = editor && editor.project;
  if (!project || !project.sequence) return fail("Open a project first.");
  if (!clip) return fail("Select a clip first.");
  const direct = clip.object && typeof clip.object.compId === "string" ? clip.object.compId : null;
  if (direct) {
    const hit = openComp(editor, direct);
    if (!hit.ok) return fail("That composition no longer exists.");
    return result(true);
  }
  let name = "";
  try {
    name = String(clip.properties.name.get());
  } catch (error) {
    name = "";
  }
  if (name) {
    const byName = compMedia(project).find(function (media) { return compName(media) === name; });
    if (byName) return openComp(editor, byName.comp.id);
    const bySource = compMedia(project).find(function (media) {
      const source = (media.comp && media.comp.compSource) || media.compSource;
      return Array.isArray(source) && source.indexOf(name) >= 0;
    });
    if (bySource) return openComp(editor, bySource.comp.id);
  }
  return fail("This clip did not come from a composition.");
}

function newEmptyComp(editor) {
  const project = editor && editor.project;
  if (!project || !project.sequence) return fail("Open a project first.");
  const snapshot = {
    name: nextCompName(project),
    data: [{ type: 0, clips: [] }],
    assets: [],
    comp: { id: newCompId(project), clipLinks: null },
  };
  runOperation(editor, function () {
    cmdInsertComp({ editor: editor, project: project, snapshot: snapshot, index: project.media.length });
  });
  notifyListeners();
  return result(true, "", { id: snapshot.comp.id, name: snapshot.name });
}

function removeComp(editor, id) {
  const project = editor.project;
  const session = sessionOf(project);
  const media = findComp(project, id);
  if (!media) return fail("That composition no longer exists.");
  const usage = usageOf(project, session, id);
  if (usage.length) {
    return fail(compName(media) + " is used by " + describeUsage(usage) + ". Remove those clips before deleting it.");
  }
  runOperation(editor, function () {
    if (session.activeId === id) switchComp({ editor, id: null });
    cmdRemoveComp({ editor: editor, project: project, id: id });
  });
  notifyListeners();
  return result(true);
}

function entries(editor) {
  const project = editor && editor.project;
  if (!project || !project.sequence) return [];
  const session = sessionOf(project);
  const rows = [{
    id: MAIN_ID,
    name: "Main",
    isMain: true,
    editing: session.activeId === null,
    length: mainLength(project, session),
    uses: 0,
  }];
  const counts = usageCounts(project, session);
  compMedia(project).forEach(function (media) {
    const id = media.comp.id;
    rows.push({
      id: id,
      name: compName(media),
      isMain: false,
      editing: session.activeId === id,
      length: session.activeId === id ? liveLengthOf(project.sequence) : lengthOf(Array.isArray(media.data) ? media.data : []),
      uses: counts.get(id) || 0,
    });
  });
  return rows;
}

// Detached copies of closed authored timelines for read-only consumers. The
// open timeline is walked live; exposing it here would count render clones or
// stale media.data. Never commitActive or switch compositions for this query.
function referenceSources(editor) {
  const project = editor && editor.project;
  if (!project || !project.sequence) return [];
  const session = sessions.get(project) || { activeId: null, mainJSON: null };
  const main = session.mainJSON || {};
  return [{ id: MAIN_ID, name: "Main", editing: session.activeId === null,
    tracks: session.activeId === null ? null : clone((main.videoTracks || []).concat(main.audioTracks || [])) }]
    .concat(compMedia(project).map(media => ({ id: media.comp.id, name: compName(media),
      editing: session.activeId === media.comp.id,
      tracks: session.activeId === media.comp.id ? null : clone(media.data || []) })));
}

function nextCompName(project) {
  for (let n = 1; ; n++) {
    const candidate = "Comp " + n;
    if (!nameProblem(project, candidate, null)) return candidate;
  }
}

function selectionSummary(editor) {
  const tracks = findTimelineTracks(editor);
  if (!tracks) return { video: 0, audio: 0, ready: false };
  tracks.selectClips();
  const selected = new Set(tracks.selection || []);
  const seq = editor.project.sequence;
  let video = 0;
  let audio = 0;
  seq.videoTracks.forEach(function (track) {
    track.clips.forEach(function (clip) {
      if (selected.has(clip)) video += 1;
    });
  });
  seq.audioTracks.forEach(function (track) {
    track.clips.forEach(function (clip) {
      if (selected.has(clip)) audio += 1;
    });
  });
  return { video: video, audio: audio, ready: true };
}

function activeProjectJSON(project, json) {
  const session = sessions.get(project);
  if (!session || session.activeId === null || !session.mainJSON) return json;
  if (!json || typeof json !== "object") return json;
  try {
    const shared = syncSharedProperties(session, project.sequence.properties);
    const main = clone(session.mainJSON);
    if (main && main.properties && typeof main.properties === "object") {
      for (const key of Object.keys(shared)) main.properties[key] = clone(shared[key]);
    }
    const media = Array.isArray(json.media) ? json.media.map(function (item) {
      if (!isCompMedia(item) || item.comp.id !== session.activeId) return item;
      const entry = item.toJSON();
      entry.data = model.preserveOrder(item.data, liveTracks(project.sequence));
      entry.comp = cloneCompRef({
        id: item.comp.id,
        compSource: item.comp.compSource,
        clipLinks: project.sequence.clipLinks,
        markers: liveMarkers(project.sequence),
      });
      entry.isComp = true;
      entry.compLength = lengthOf(entry.data);
      entry.compSource = entry.comp.compSource !== undefined ? clone(entry.comp.compSource) : null;
      return entry;
    }) : json.media;
    return Object.assign({}, json, { sequence: main, media: media });
  } catch (error) {
    console.error("[Precomp+] could not serialize the open composition:", error);
    return Object.assign({}, json, { sequence: clone(session.mainJSON) });
  }
}

// The sequence rate is shared by every composition. Keep the parked Main
// timeline and stored compositions available to the core timing command.
function sequenceRate(sequence) {
  const property = sequence && sequence.properties && sequence.properties.rate;
  if (!property) return NaN;
  try {
    if (typeof property.get === "function") return Number(property.get(0));
    if (typeof property.value === "number") return property.value;
  } catch (error) { /* fall through */ }
  return Number(property);
}

function scaleMarkerFrames(markers, ratio) {
  const list = clone(markers) || [];
  if (!Number.isFinite(ratio) || ratio === 1) return list;
  for (const marker of list) {
    if (!marker || typeof marker !== "object") continue;
    if (Number.isFinite(marker.frame)) marker.frame *= ratio;
    if (Array.isArray(marker.controlPoints)) {
      for (const point of marker.controlPoints) {
        if (Array.isArray(point) && Number.isFinite(point[0])) point[0] *= ratio;
      }
    }
  }
  return list;
}

function timingState(project) {
  const session = sessionOf(project);
  const rate = sequenceRate(project.sequence);
  const roots = compMedia(project).map(media => ({
    id: media.comp.id,
    data: clone(media.data),
    markers: session.activeId === media.comp.id ? liveMarkers(project.sequence) : compMarkers(media),
    rate: rate,
  }));
  if (session.mainJSON) roots.push({ id: MAIN_ID, data: clone(session.mainJSON) });
  return roots;
}

function restoreTimingState(project, roots) {
  const session = sessionOf(project);
  const rate = sequenceRate(project.sequence);
  for (const root of roots) {
    const id = root.id === MAIN_ID ? null : root.id;
    if (id === null) session.mainJSON = clone(root.data);
    else {
      const media = findComp(project, id);
      if (media) {
        media.data = clone(root.data);
        if (Array.isArray(root.markers) && Number.isFinite(root.rate) && root.rate > 0 && Number.isFinite(rate) && rate > 0) {
          const markers = scaleMarkerFrames(root.markers, rate / root.rate);
          if (markers.length || (media.comp && media.comp.markers !== undefined)) {
            media.comp = withCompMarkers(media.comp, markers);
          }
        }
      }
    }
    const parked = session.timelines.get(id);
    if (parked && id !== session.activeId) {
      let data = root.data;
      if (id !== null) {
        const media = findComp(project, id);
        const properties = { ...parked.json.properties, rate: project.sequence.properties.rate.get() };
        if (media && Array.isArray(media.comp && media.comp.markers)) {
          properties.markers = { ...properties.markers, animated: true, keyframes: clone(media.comp.markers) };
        }
        data = {
          ...parked.json, properties: properties,
          videoTracks: root.data.filter(track => track.type !== 1),
          audioTracks: root.data.filter(track => track.type === 1), length: lengthOf(root.data),
        };
      }
      timeline.updateSequenceTiming(parked, data);
    }
  }
  invalidateRenderCopies(project.sequence);
  notifyListeners();
}

function subscribe(fn) {
  listeners.add(fn);
  return function () { listeners.delete(fn); };
}

function hasComps(project) { return !!project && compMedia(project).length > 0; }

function isEditing(project) { return !!project && sessionOf(project).activeId !== null; }

function activeName(editor) {
  const project = editor && editor.project;
  if (!project || sessionOf(project).activeId === null) return null;
  const media = findComp(project, sessionOf(project).activeId);
  return media ? compName(media) : null;
}

module.exports = {
  setEditor,
  sessionOf: sessionOf,
  renderCopiesFlag: RENDER_COPIES,
  timingState: timingState,
  restoreTimingState: restoreTimingState,
  notifyListeners: notifyListeners,
  subscribe: subscribe,
  hasComps: hasComps,
  isEditing: isEditing,
  activeName: activeName,
  entries: entries,
  referenceSources: referenceSources,
  openComp: openComp,
  leaveForDeletion,
  openSourceOfClip: openSourceOfClip,
  newEmptyComp: newEmptyComp,
  precompose: precompose,
  renameComp: renameComp,
  duplicateComp: duplicateComp,
  removeComp: removeComp,
  nextCompName: nextCompName,
  selectionSummary: selectionSummary,
  timelineTracks: findTimelineTracks,
  adoptCompLayer: adoptCompLayer,
  analyzeVideo: analyzeVideo,
  activeProjectJSON: activeProjectJSON,
};

