// Repairs the structure of a damaged project document before CM3 loads it.
//
// CM3 reads every list and entry of a saved project without a check, so one
// missing list or one null clip stopped the whole project from opening. This
// module gives the loader the structure that it needs and keeps the rest of the
// document as it is. Removed entries stay in the project, in the field
// "zoidiumUnreadable", so saving never discards them without a trace.
(function installProjectRepair(global) {
  "use strict";

  const FIELD = "zoidiumUnreadable";
  // CM3 sizes canvases and timeline elements with these numbers.
  const MAX_FRAMES = 1e7, MAX_RESOLUTION = 16384, MAX_RATE = 1000;
  const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

  // Changes a freshly parsed document in place. An intact document stays
  // exactly as it was, and the result lists nothing.
  function repair(document) {
    const repairs = [], removed = [];
    const note = (path, problem) => repairs.push({ path, problem });
    const remove = (path, data) => {
      note(path, "removed");
      if (data !== null && data !== undefined) removed.push({ path, data });
    };

    function object(owner, key, path) {
      if (isObject(owner[key])) return owner[key];
      if (owner[key] !== undefined) remove(path + "." + key, owner[key]);
      else note(path + "." + key, "missing");
      return (owner[key] = {});
    }
    // `keep` decides which entries the loader can read. `replace` gives an
    // entry that must keep its position, such as a track, an empty one.
    function list(owner, key, path, keep, replace) {
      const at = path + "." + key;
      if (!Array.isArray(owner[key])) {
        if (owner[key] !== undefined) remove(at, owner[key]);
        else note(at, "missing");
        return (owner[key] = []);
      }
      const entries = owner[key], gone = [];
      for (let index = 0; index < entries.length; index++) {
        if (keep(entries[index])) continue;
        remove(at + "." + index, entries[index]);
        if (replace) entries[index] = replace();
        else gone.push(index);
      }
      for (const index of gone.slice().reverse()) entries.splice(index, 1);
      list.gone = gone;
      return entries;
    }
    function number(owner, key, path, valid, fallback) {
      if (valid(owner[key])) return;
      remove(path + "." + key, owner[key]);
      owner[key] = fallback;
    }
    const frames = value => Number.isFinite(value) && Math.abs(value) <= MAX_FRAMES;

    function assets() {
      const all = object(document, "assets", "project");
      for (const key of Object.keys(all)) {
        const entry = all[key];
        // The loader creates a preset again from its name, so a damaged entry
        // has nothing to keep.
        if (key.startsWith("/")) {
          if (isObject(entry) && entry.url === key) continue;
          note("project.assets." + key, "removed");
          delete all[key];
        } else if (!isObject(entry)) {
          remove("project.assets." + key, entry);
          delete all[key];
        }
      }
    }

    function effects(owner, key, path) {
      for (const [index, effect] of list(owner, key, path, isObject).entries()) {
        if (effect.type === 0) effects(effect, "objects", path + "." + key + "." + index);
        if (effect.type === 0 || effect.type === 1) customProperties(effect, path + "." + key + "." + index);
      }
    }
    function customProperties(owner, path) {
      if (owner.customProperties !== undefined) list(owner, "customProperties", path, entry => isObject(entry) && isObject(entry.type));
    }
    function objects3d(owner, path) {
      for (const [index, entry] of list(owner, "objects", path, isObject).entries()) {
        const at = path + ".objects." + index;
        if (entry.type === 5) { objects3d(entry, at); customProperties(entry, at); }
        // A type without children keeps whatever its own loader stores there.
        else if (Array.isArray(entry.objects)) objects3d(entry, at);
      }
    }
    function layer(data, path) {
      effects(data, "effects", path);
      if (data.type === 4) objects3d(data, path);
      else if (data.type === 2) {
        for (const [index, child] of list(data, "objects", path, isObject).entries()) layer(child, path + ".objects." + index);
      } else if (data.type === 6) shapes(data, path);
      else if (data.type === 7 || data.type === 8) {
        shapes(data, path);
        // These layers use their first shape as a group with a fill and a
        // stroke. They create all three when the list is empty.
        const [group] = data.objects;
        if (group && !(group.type === 0 && group.operations[0]?.type === 0 && group.operations[1]?.type === 1)) {
          remove(path + ".objects", data.objects.splice(0));
        }
      }
    }
    function shapes(owner, path) {
      for (const [index, shape] of list(owner, "objects", path, isObject).entries()) {
        list(shape, "operations", path + ".objects." + index, isObject);
        if (shape.objects !== undefined) shapes(shape, path + ".objects." + index);
      }
    }

    function tracks(sequence, key) {
      const type = key === "videoTracks" ? 0 : 1;
      const all = list(sequence, key, "project.sequence", isObject, () => ({ type, clips: [] }));
      return all.flatMap((track, index) => clips(track, "project.sequence." + key + "." + index, type === 0).map(gone => [index, gone]));
    }
    // Returns the former places of the removed clips, the last one first.
    function clips(track, path, video) {
      const all = list(track, "clips", path, clip => isObject(clip) && (!video || isObject(clip.object)));
      const gone = list.gone.slice().reverse();
      all.forEach((clip, index) => {
        const at = path + ".clips." + index, previous = all[index - 1];
        number(clip, "start", at, frames, previous ? previous.start + previous.length : 0);
        const next = all[index + 1]?.start - clip.start;
        number(clip, "length", at, value => frames(value) && value >= 0, next > 0 && next <= MAX_FRAMES ? next : 1);
        if (video) layer(clip.object, at + ".object");
        // Old versions of CM3 saved audio clips without this object.
        else if (clip.object === undefined) clip.object = {};
        else object(clip, "object", at);
      });
      return gone;
    }

    // Precomp+ stores the tracks of a composition in its media item, in one list.
    // The clip links count the video tracks and the audio tracks separately.
    function composition(media, path) {
      const { comp } = media;
      if (comp !== undefined && comp !== null && typeof comp.id !== "string") {
        remove(path + ".comp", comp);
        delete media.comp;
      }
      if (!media.comp && media.isComp !== true) return;
      const moved = [], counts = [0, 0];
      list(media, "data", path, isObject, () => ({ type: 0, clips: [] })).forEach((track, index) => {
        const kind = track.type === 1 ? 1 : 0, position = counts[kind]++;
        for (const gone of clips(track, path + ".data." + index, kind === 0)) moved.push([kind + 1, position, gone]);
      });
      if (!media.comp) return;
      clipLinks(media.comp, moved, path + ".comp");
      if (media.comp.markers !== undefined) list(media.comp, "markers", path + ".comp", isObject);
    }

    // A clip address is [sequence, list of tracks, track, list of clips, clip].
    // Clips after a removed one have moved by one place.
    function clipLinks(sequence, moved, path) {
      const links = sequence.clipLinks;
      if (links === null || links === undefined) return;
      if (!isObject(links) || !isObject(links.links)) {
        remove(path + ".clipLinks", links);
        sequence.clipLinks = { seed: 0, links: {} };
        return;
      }
      for (const key of Object.keys(links.links)) {
        const link = links.links[key];
        if (!isObject(link) || !Array.isArray(link.clips)) {
          remove(path + ".clipLinks.links." + key, link);
          delete links.links[key];
          continue;
        }
        for (const [listIndex, trackIndex, clipIndex] of moved) {
          link.clips = link.clips.filter(address => !(Array.isArray(address) && address[1] === listIndex &&
            address[2] === trackIndex && address[4] === clipIndex));
          for (const address of link.clips) {
            if (Array.isArray(address) && address[1] === listIndex && address[2] === trackIndex && address[4] > clipIndex) address[4] -= 1;
          }
        }
      }
      if (!Number.isInteger(links.seed)) {
        links.seed = 1 + Math.max(0, ...Object.keys(links.links).map(Number).filter(Number.isInteger));
        note(path + ".clipLinks.seed", "value");
      }
    }

    assets();
    // Old versions of CM3 saved null for a deleted media item.
    if (Array.isArray(document.media)) document.media = document.media.filter(media => media !== null);
    list(document, "media", "project", isObject).forEach((media, index) => {
      const path = "project.media." + index;
      if (!isObject(media.properties) && media.properties !== undefined) object(media, "properties", path);
      list(media, "assets", path, value => typeof value === "string");
      composition(media, path);
    });
    const sequence = object(document, "sequence", "project");
    const settings = object(sequence, "properties", "project.sequence");
    const resolution = settings.resolution;
    const pair = isObject(resolution) && "value" in resolution ? resolution.value : resolution;
    if (pair !== undefined && !(Array.isArray(pair) && pair.length >= 2 &&
        pair.slice(0, 2).every(value => Number.isFinite(value) && value >= 1 && value <= MAX_RESOLUTION))) {
      remove("project.sequence.properties.resolution", resolution);
      delete settings.resolution;
    }
    const rate = isObject(settings.rate) && "value" in settings.rate ? settings.rate.value : settings.rate;
    if (rate !== undefined && !(Number.isFinite(rate) && rate > 0 && rate <= MAX_RATE)) {
      remove("project.sequence.properties.rate", settings.rate);
      delete settings.rate;
    }
    // The video tracks and the audio tracks are children 1 and 2 of a sequence.
    const moved = [...tracks(sequence, "videoTracks").map(entry => [1, ...entry]),
      ...tracks(sequence, "audioTracks").map(entry => [2, ...entry])];
    clipLinks(sequence, moved, "project.sequence");
    number(sequence, "length", "project.sequence", value => frames(value) && value >= 0,
      Math.max(0, ...[...sequence.videoTracks, ...sequence.audioTracks].flatMap(track => track.clips.map(clip => clip.start + clip.length))));
    if (removed.length) document[FIELD] = [...(Array.isArray(document[FIELD]) ? document[FIELD] : []), ...removed];
    return repairs;
  }

  const counts = new WeakMap();
  const repairCount = archive => counts.get(archive) || 0;

  // CM3 reads the project from the archive and converts an old format. Old
  // formats have another structure, so the repair comes after the conversion.
  // Only a project that CM3 cannot convert is repaired first.
  function installLoader(PZ) {
    const { load } = PZ.project || {};
    if (typeof load !== "function") return;
    const legacy = archive => ["CM2", "BG4"].some(name => PZ.compatibility?.[name]?.check?.(archive));
    PZ.project.load = async function loadRepaired(archive) {
      if (legacy(archive)) return load.apply(this, arguments);
      // CM3 takes the entries that it reads out of the archive.
      const files = archive.files.slice(), repairs = [];
      let document;
      try { document = await load.apply(this, arguments); }
      catch (error) {
        const take = name => { archive.files = files.slice(); return JSON.parse(archive.getFileString(name)); };
        const meta = files.some(file => file.name === "meta") ? take("meta") : null, saved = take("project");
        repairs.push(...repair(saved));
        const named = meta === null || meta.version == null || typeof meta.version === "string";
        if (named && !repairs.length) throw error;
        if (!named) {
          repairs.push({ path: "meta.version", problem: "value" });
          meta.version = PZ.compatibility.getCurrentVersion();
        }
        const entry = (name, value) => ({ name, data: new TextEncoder().encode(JSON.stringify(value)) });
        archive.files = files.map(file => file.name === "project" ? entry("project", saved) : file.name === "meta" ? entry("meta", meta) : file);
        document = await load.apply(this, arguments);
      }
      repairs.push(...repair(document));
      if (repairs.length) {
        counts.set(archive, repairs.length);
        console.warn("[Zoidium] Repaired " + repairs.length + " damaged project entries: " +
          repairs.slice(0, 8).map(item => item.path + " (" + item.problem + ")").join(", "));
      }
      return document;
    };
  }

  const api = { repair, repairCount, installLoader, FIELD };
  if (typeof module === "object" && module.exports) module.exports = api;
  if (global.PZ) {
    global.PZ.zoidium = global.PZ.zoidium || {};
    global.PZ.zoidium.projectRepair = api;
    installLoader(global.PZ);
  }
})(typeof window !== "undefined" ? window : globalThis);
