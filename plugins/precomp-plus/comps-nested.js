// Precomp+ nested rendering (split from comps-engine.js).
// Composition layers, nested track and audio proxies, and video scheduling.
// Loaded through the shared bundle module loader with PZ in scope.
const model = require("./comps-model.js");
const MAX_DEPTH = model.MAX_DEPTH;
const clone = model.clone;
const findComp = model.findComp;
const compName = model.compName;
const applyTrackSwitches = model.applyTrackSwitches;
let activeEditor = null;
const mediaWaits = new WeakMap();

const EMPTY = [];

const CompLayer = Object.create(PZ.layer.composite.prototype);

// Mark the composite objects list as runtime-only. The render copies in it are
// rebuilt from composition data on every switch, so editing one would be lost
// on save, and their parent track is not a child of the composition layer
// (their address cannot resolve). CM3's object panels skip marked lists.
const RENDER_COPIES = "__zoidiumPrecompRenderCopies";

function adoptCompLayer(layer, json) {
  Object.setPrototypeOf(layer, CompLayer);
  layer.compId = json.compId;
  layer.offset = Number.isFinite(json.offset) ? json.offset : 0;
  layer.nested = null;
  layer.nestedAudio = null;
  layer.activeClips = [];
  layer.compTime = 0;
  if (layer.objects) {
    Object.defineProperty(layer.objects, RENDER_COPIES, { value: true, configurable: true });
    layer.objects.visible = false;
  }
}

function projectOf(layer) {
  try {
    return layer.parentProject || null;
  } catch (error) {
    return null;
  }
}

function reanalyze(project) {
  try {
    PZ.schedule.analyzeSequence(project.sequence);
  } catch (error) {
    console.error("[Precomp+] could not refresh schedules:", error);
  }
}

function setEditor(editor) {
  activeEditor = editor;
  return function () { if (activeEditor === editor) activeEditor = null; };
}

function waitForMedia(project, media) {
  const loading = media.loading;
  if (!loading || typeof loading.then !== "function" || mediaWaits.get(media) === loading) return;
  mediaWaits.set(media, loading);
  const editorAtWait = activeEditor;
  const projectAtWait = editorAtWait?.project;
  loading.then(function () {
    if (mediaWaits.get(media) !== loading || !media.loaded || !project.media.includes(media)) return;
    if (editorAtWait && editorAtWait !== activeEditor) return;
    const editor = activeEditor;
    // Project open waits for the media before assigning the new project.
    // Refresh its schedules while the editor still shows the old project.
    if (editor && editor.project !== project && editor.project !== projectAtWait) return;
    reanalyze(project);
    if (!editor || editor.project !== project) return;
    globalThis.ZoidiumFrameCache?.touch("composition-media-loaded");
    globalThis.ZoidiumFrameCache?.clear();
    const viewport = editor.mainViewport;
    if (editor.playback?.speed !== 0 || !viewport || viewport.enabled === false || viewport.__zoidiumPlayerPlusPaused) return;
    try {
      viewport.lastFrame = -1;
      viewport._render();
    } catch (error) {
      console.error("[Precomp+] could not refresh the preview:", error);
    }
  }, function () { /* The host reports media loading failures. */ });
}

function unavailable(project, label) {
  PZ.zoidium?.projectLoadGuard?.unavailable(project, label);
}

function isInsideItself(layer) {
  for (let parent = layer.parent; parent; parent = parent.parent) {
    if (parent.compId === layer.compId && Object.getPrototypeOf(parent) === CompLayer) return true;
  }
  return false;
}

// A damaged track or object in a composition must not stop the timeline that
// shows it. The editor refuses a composition inside itself, but a file can
// have one, and its tracks would load without an end.
function loadTracks(layer, project, media, kind) {
  if (isInsideItself(layer)) {
    unavailable(project, "Composition \"" + compName(media) + "\" inside itself");
    return [];
  }
  function load() {
    return (clone(media.data) || []).filter(json => (json.type === 1) === (kind === "audio")).map(function (json) {
      const track = new PZ.track[kind]();
      track.parent = layer;
      track.load(json);
      applyTrackSwitches(track, json);
      return track;
    });
  }
  const guard = PZ.zoidium?.projectLoadGuard;
  return guard?.loadPart ? guard.loadPart(project, layer.compId + "/" + kind, load) : load();
}

Object.assign(CompLayer, {
  // Builds the composition's video tracks once per layer. Audio tracks are
  // built by nestedAudioTracks below and scheduled as proxies.
  nestedTracks() {
    if (this.nested) return this.nested;
    const project = projectOf(this);
    if (!project) return EMPTY;
    const media = findComp(project, this.compId);
    if (!media) {
      unavailable(project, "Composition \"" + this.compId + "\"");
      return EMPTY;
    }
    if (!media.loaded) {
      waitForMedia(project, media);
      return EMPTY;
    }
    const tracks = loadTracks(this, project, media, "video");
    this.nested = tracks;
    return tracks;
  },

  // Builds the composition's audio tracks once per layer. They are not drawn
  // as children; analyzeVideo turns them into Main-time proxies so nested
  // audio plays and exports through the normal CM3 audio pipeline.
  nestedAudioTracks() {
    if (this.nestedAudio) return this.nestedAudio;
    const project = projectOf(this);
    if (!project) return EMPTY;
    const media = findComp(project, this.compId);
    if (!media) {
      unavailable(project, "Composition \"" + this.compId + "\"");
      return EMPTY;
    }
    if (!media.loaded) {
      waitForMedia(project, media);
      return EMPTY;
    }
    const tracks = loadTracks(this, project, media, "audio");
    this.nestedAudio = tracks;
    return tracks;
  },

  // Sets the children that are active at comp time `ct`. Pure function of
  // (composition data, ct). Children are stacked so the top track is drawn
  // last, matching Main.
  setCompTime(ct) {
    const tracks = this.nestedTracks();
    const clips = this.activeClips;
    clips.length = 0;
    const trackSwitches = globalThis.ZoidiumTrackSwitches;
    let hasSolo = false;
    if (trackSwitches) {
      for (let i = 0; i < tracks.length; i++) if (tracks[i].zoidiumSolo) { hasSolo = true; break; }
    }
    for (let i = tracks.length - 1; i >= 0; i--) {
      const track = tracks[i];
      if (track.enabled === false || (hasSolo && trackSwitches.excludedBySolo(track, tracks))) continue;
      const clip = track.getCurrentClip(ct);
      if (clip && clip.object) clips.push(clip);
    }
    const objects = this.objects;
    objects.length = 0;
    for (let i = 0; i < clips.length; i++) objects[i] = clips[i].object;
    this.compTime = ct;
  },

  update(e, depth = 0) {
    PZ.layer.prototype.update.call(this, e);
    if (depth >= MAX_DEPTH) return;
    const ct = e + this.offset;
    this.setCompTime(ct);
    const clips = this.activeClips;
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      clip.object.update(ct - clip.start, depth + 1);
    }
  },

  async prepare(e, t, depth = 0) {
    const project = projectOf(this);
    const media = project ? findComp(project, this.compId) : null;
    if (media && media.loading) await media.loading;
    if (depth < MAX_DEPTH) {
      const ct = e + this.offset;
      this.setCompTime(ct);
      for (const clip of this.activeClips.slice()) {
        await clip.object.prepare(ct - clip.start, t, depth + 1);
      }
    }
    await PZ.layer.prototype.prepare.call(this, e, t);
  },

  // Called before CM3 moves the keyframes of the clip. The composition must
  // show the same comp frame at the same timeline frame. The render copies
  // have their own clips: drop them, the next update fills the list again.
  zoidiumMoveFrames(offset) {
    this.offset -= offset;
    this.objects.length = 0;
  },

  unload() {
    (this.nested || []).forEach(function (track) {
      Array.from(track.clips).forEach(function (clip) { clip.unload(); });
    });
    (this.nestedAudio || []).forEach(function (track) {
      Array.from(track.clips).forEach(function (clip) { clip.unload(); });
    });
    this.nested = null;
    this.nestedAudio = null;
    this.activeClips.length = 0;
    this.objects.length = 0;
    PZ.layer.prototype.unload.call(this);
  },

  toJSON() {
    const json = PZ.layer.composite.prototype.toJSON.call(this);
    json.objects = [];
    json.compId = this.compId;
    json.offset = this.offset;
    return json;
  },
});

// CM3 would read the children that are active now and give them the media time
// of the composition clip. Their own proxies schedule them (collectNested).
Object.defineProperty(CompLayer, "videoMaterials", { value: EMPTY });

// The time row of a nested clip, from a later frame on. CM3 can clock the
// playback from a playing element. It then reads the two end keys of a row
// without an animation.
function proxyTime(time, shift, length) {
  const get = frame => (time && time.get ? time.get(frame + shift) : 0);
  return {
    get,
    get animated() { return !time || time.animated !== false || !!time.expression; },
    get keyframes() { return [0, length].map(frame => ({ frame, value: get(frame) })); },
  };
}

function makeProxy(clip, origin, start, length, path) {
  return {
    start: start,
    length: length,
    origin: origin,
    // Clips from the Main composition clip to this clip, for the time effects.
    path: path,
    media: clip.media,
    object: clip.object,
    properties: { time: proxyTime(clip.properties && clip.properties.time, start - origin, length) },
    update: function (frame) {
      clip.object.update(frame - origin);
    },
    prepare: async function (frame, t) {
      await clip.object.prepare(frame - origin, t);
    },
  };
}

function collectNested(layerClip, origin, winStart, winEnd, out, path, clips) {
  const layer = layerClip.object;
  if (!layer || typeof layer.nestedTracks !== "function") return;
  if (path.has(layer.compId) || path.size >= MAX_DEPTH) return;
  path.add(layer.compId);
  layer.nestedTracks().forEach(function (track) {
    track.clips.forEach(function (clip) {
      const clipOrigin = origin + clip.start - layer.offset;
      const start = Math.max(winStart, clipOrigin);
      const end = Math.min(winEnd, clipOrigin + clip.length);
      if (end <= start) return;
      const chain = clips.concat(clip);
      if (clip.media || clip.object?.videoMaterials?.length) out.push(makeProxy(clip, clipOrigin, start, end - start, chain));
      if (clip.object && typeof clip.object.nestedTracks === "function") {
        collectNested(clip, clipOrigin, start, end, out, path, chain);
      }
    });
  });
  path.delete(layer.compId);
}

function makeAudioProxy(clip, origin, start, length) {
  const shift = start - origin;
  function shifted(getter) {
    return function (frame) {
      return getter ? getter(frame + shift) : 0;
    };
  }
  const volume = clip.object && clip.object.properties && clip.object.properties.volume;
  const pan = clip.object && clip.object.properties && clip.object.properties.pan;
  return {
    start: start,
    length: length,
    origin: origin,
    media: clip.media,
    properties: {
      time: proxyTime(clip.properties && clip.properties.time, shift, length),
    },
    object: {
      properties: {
        volume: { get: shifted(volume && volume.get ? volume.get.bind(volume) : null) },
        pan: { get: shifted(pan && pan.get ? pan.get.bind(pan) : null) },
      },
    },
    update: function () {
      if (clip.object && typeof clip.object.update === "function") clip.object.update();
    },
    prepare: async function () {
      if (clip.object && typeof clip.object.prepare === "function") await clip.object.prepare();
    },
  };
}

function collectNestedAudio(layerClip, origin, winStart, winEnd, out, path) {
  const layer = layerClip.object;
  if (!layer || typeof layer.nestedAudioTracks !== "function") return;
  if (path.has(layer.compId) || path.size >= MAX_DEPTH) return;
  path.add(layer.compId);
  const audioTracks = layer.nestedAudioTracks();
  audioTracks.forEach(function (track) {
    if (track.enabled === false || globalThis.ZoidiumTrackSwitches?.excludedBySolo(track, audioTracks)) return;
    track.clips.forEach(function (clip) {
      const clipOrigin = origin + clip.start - layer.offset;
      const start = Math.max(winStart, clipOrigin);
      const end = Math.min(winEnd, clipOrigin + clip.length);
      if (end <= start) return;
      if (clip.media) out.push(makeAudioProxy(clip, clipOrigin, start, end - start));
    });
  });
  if (typeof layer.nestedTracks === "function") {
    const videoTracks = layer.nestedTracks();
    videoTracks.forEach(function (track) {
      if (globalThis.ZoidiumTrackSwitches?.excludedBySolo(track, videoTracks)) return;
      track.clips.forEach(function (clip) {
        if (clip.object && typeof clip.object.nestedAudioTracks === "function") {
          const clipOrigin = origin + clip.start - layer.offset;
          const start = Math.max(winStart, clipOrigin);
          const end = Math.min(winEnd, clipOrigin + clip.length);
          if (end <= start) return;
          collectNestedAudio(clip, clipOrigin, start, end, out, path);
        }
      });
    });
  }
  path.delete(layer.compId);
}

function analyzeVideo(seq) {
  const sched = PZ.schedule;
  const clips = sched.combineTracks(seq.videoTracks);
  const extra = [];
  clips.forEach(function (clip) {
    if (clip.object && typeof clip.object.nestedTracks === "function") {
      collectNested(clip, clip.start, clip.start, clip.start + clip.length, extra, new Set(), [clip]);
    }
  });
  const all = extra.length ? clips.concat(extra).sort(function (a, b) { return a.start - b.start; }) : clips;
  sched.updateSchedules(seq, seq.videoSchedules, all, sched.type.VIDEO);
  const audio = sched.combineTracks(seq.audioTracks);
  const extraAudio = [];
  clips.forEach(function (clip) {
    if (globalThis.ZoidiumTrackSwitches?.excludedBySolo(clip.parent?.parent, seq.videoTracks)) return;
    if (clip.object && typeof clip.object.nestedAudioTracks === "function") {
      collectNestedAudio(clip, clip.start, clip.start, clip.start + clip.length, extraAudio, new Set());
    }
  });
  const allAudio = extraAudio.length
    ? audio.concat(extraAudio).sort(function (a, b) { return a.start - b.start; })
    : audio;
  sched.updateSchedules(seq, seq.audioSchedules, allAudio, sched.type.AUDIO);
}

module.exports = {
  renderCopiesFlag: RENDER_COPIES,
  adoptCompLayer: adoptCompLayer,
  analyzeVideo: analyzeVideo,
  setEditor: setEditor,
};
