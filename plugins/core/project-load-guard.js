// Keeps one unreadable object or setting from stopping a whole project.
//
// project-repair.js restores the structure of the document. This file guards
// the objects that CM3 creates from it: an object that cannot load becomes an
// inactive placeholder that saves the data it was given, and a setting with a
// value of the wrong type takes its default. The editor then tells the user.
(function installProjectLoadGuard(global) {
  "use strict";

  const PZ = global.PZ, THREE = global.THREE;
  if (!PZ?.project?.prototype || PZ.zoidium?.projectLoadGuard) return;
  PZ.zoidium = PZ.zoidium || {};

  const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const clone = value => JSON.parse(JSON.stringify(value));
  const reports = new WeakMap();
  const loading = [];
  // Parts of a project that load when it is already on screen, such as the
  // tracks of a composition, and what the user was told about each project.
  const late = new WeakSet(), told = new WeakMap(), waiting = new WeakSet();
  let lateLoads = 0;

  function reportOf(project) {
    let report = reports.get(project);
    if (!report) reports.set(project, report = { objects: [], settings: 0, repairs: 0 });
    return report;
  }
  function projectOf(object) {
    if (loading.length) return loading[loading.length - 1];
    try { return object.parentProject; } catch { return null; }
  }

  // ---- Objects -------------------------------------------------------------

  const FAMILIES = { layer: "Layer", effect: "Effect", material: "Material", object3d: "3D object", shape: "Shape", draw: "Shape style" };

  // Undo can pass a deleted object instead of its data.
  function dataOf(source, type) {
    try { if (source && typeof source === "object") return { ...clone(source), type: clone(source).type ?? type }; } catch { /* use the type */ }
    return type === undefined ? {} : { type };
  }

  function makePlaceholder(object, family, source, error) {
    const data = dataOf(source, object.type);
    try { if (family !== "material") object.unload?.(); } catch { /* it never finished loading */ }
    const own = (key, value) => Object.defineProperty(object, key, { configurable: true, enumerable: true, writable: true, value });
    object._zoidiumUnavailable = true;
    own("toJSON", () => clone(data));
    own("update", () => {});
    own("resize", () => {});
    own("draw", () => {});
    own("prepare", async () => {});
    own("unload", () => {});
    if (object.properties) object.children = [object.properties];
    if (family === "effect") object.pass = null;
    if (family === "object3d") {
      object.threeObj?.parent?.remove(object.threeObj);
      object.threeObj = new THREE.Object3D();
      object.parentChanged?.();
    }
    if (family === "layer") emptyLayer(object);
    const label = FAMILIES[family] + (data.type === undefined ? "" : ' "' + String(data.type).slice(0, 60) + '"');
    try { object.properties?.name?.set("Unavailable: " + label); } catch { /* the name is only a hint */ }
    const project = projectOf(object);
    if (project) reportOf(project).objects.push(label);
    if (project && late.has(object)) announceLater(project);
    console.warn("[Zoidium] " + label + " could not be loaded. Its data stays in the project.", error);
  }

  // The compositor and the timeline still read the native parts of a layer.
  function emptyLayer(layer) {
    try {
      layer.effects?.splice(0);
      PZ.layer.prototype.load.call(layer, { effects: [] });
      layer.properties.load();
      const size = layer.parentProject.sequence.properties.resolution.get();
      layer.properties.resolution.set(size.slice());
      layer.composite.quad.scale.set(size[0], size[1], 1);
    } catch (error) { console.warn("[Zoidium] An unavailable layer could not be prepared:", error); }
    layer.pass = { render(renderer, destination) { renderer.clearTarget(destination, true, true, true); } };
    layer.prepare = async () => { await layer.loadShaders; };
    layer.unload = () => {
      for (const shader of [layer.vertShader, layer.fragShader]) if (shader) layer.parentProject.assets.unload(shader);
    };
  }

  // CM3 has numbers for its own types. For another type it creates an object of
  // the base class, which cannot draw.
  function unknownType(object, family, type) {
    if (!["layer", "shape", "draw"].includes(family) || Object.hasOwn(object, "load")) return false;
    return Object.getPrototypeOf(object) === PZ[family].prototype && !(family === "layer" && typeof type === "string" && type.startsWith("zoidium:"));
  }

  // CM3 loads a light or a shape of an unknown kind without its settings, and
  // the first drawn frame then fails.
  function unusable(object) {
    const is = name => typeof PZ.object3d?.[name] === "function" && object instanceof PZ.object3d[name];
    // A Trapcode Hemisphere Light has a sky color in place of a color.
    if (is("light")) return !object.threeObj || !(object.properties.color || object.properties.skyColor);
    if (!is("shape")) return false;
    return object.objectType === 99 ? !object.customGeometry : !Object.keys(object.properties.geometryProperties || {}).length;
  }

  // A newer version of a plugin can save settings that this version does not
  // know. Keep them in the file. This only applies to a project from a newer
  // version: an older one has settings that were converted on purpose.
  const NEWER = "zoidiumNewerPlugins";
  const newerProjects = new WeakMap();
  function newerPlugins(data) {
    const installed = new Map((PZ.zoidium.getDebugPlugins?.() || []).map(plugin => [plugin.id, Number(plugin.version)]));
    const listed = (Array.isArray(data?.plugins) ? data.plugins : []).map(plugin => [plugin?.id, plugin?.version]);
    const newer = {};
    for (const [id, version] of [...Object.entries(isObject(data?.[NEWER]) ? data[NEWER] : {}), ...listed]) {
      if (installed.has(id) && Number(version) > Math.max(installed.get(id), newer[id] || 0)) newer[id] = Number(version);
    }
    return Object.keys(newer).length ? newer : null;
  }
  function missingKeys(saved, written) {
    const missing = {};
    if (isObject(saved) && isObject(written)) for (const key of Object.keys(saved)) if (!Object.hasOwn(written, key)) missing[key] = saved[key];
    return missing;
  }
  function keepNewerSettings(object, saved) {
    if (object._zoidiumUnavailable || !isObject(saved)) return;
    const own = Object.hasOwn(object, "toJSON") ? object.toJSON : null;
    const read = () => clone((own || Object.getPrototypeOf(object).toJSON).call(object));
    const written = read(), fields = missingKeys(saved, written), settings = missingKeys(saved.properties, written?.properties);
    if (!Object.keys(fields).length && !Object.keys(settings).length) return;
    Object.defineProperty(object, "toJSON", { configurable: true, enumerable: true, writable: true, value() {
      const json = read();
      return { ...clone(fields), ...json, ...(isObject(json.properties) ? { properties: { ...clone(settings), ...json.properties } } : {}) };
    } });
  }

  function guardedCreate(family, create) {
    return function (type) {
      let object, failure = null;
      try {
        object = create.apply(this, arguments);
        if (unknownType(object, family, type)) failure = new Error("Unknown type");
      } catch (error) {
        object = new PZ[family]();
        object.type = type;
        failure = error;
      }
      if (lateLoads) late.add(object);
      const owned = Object.hasOwn(object, "load"), load = object.load;
      object.load = function (data) {
        if (owned) this.load = load;
        else delete this.load;
        if (failure) return makePlaceholder(this, family, data, failure);
        const newer = ["effect", "material", "object3d"].includes(family) && newerProjects.has(projectOf(this)) ? dataOf(data) : null;
        const settle = value => {
          try { if (newer) keepNewerSettings(this, newer); }
          catch (error) { console.warn("[Zoidium] Settings from a newer version could not be kept:", error); }
          return value;
        };
        try {
          const result = load.apply(this, arguments);
          if (family === "object3d" && unusable(this)) throw new Error("Unknown kind " + data?.objectType);
          return typeof result?.then === "function"
            ? result.then(settle).catch(error => makePlaceholder(this, family, data, error)) : settle(result);
        } catch (error) { return makePlaceholder(this, family, data, error); }
      };
      return object;
    };
  }

  // Plugins wrap create() too, and some of them answer for a type that CM3
  // refuses. Guard from the outside, and only while saved data is read.
  function guarded(run) {
    const restore = [];
    for (const family of Object.keys(FAMILIES)) {
      const owner = PZ[family], create = owner?.create;
      if (typeof create !== "function" || create.__zoidiumLoadGuard) continue;
      const replacement = guardedCreate(family, create);
      replacement.__zoidiumLoadGuard = true;
      owner.create = replacement;
      restore.push(() => { if (owner.create === replacement) owner.create = create; });
    }
    try { return run(); } finally { for (const undo of restore) undo(); }
  }

  // CM3 loads the file of a named type in a promise that never settles after a
  // failure, so one unknown effect kept the project from opening.
  function guardTypeFiles(family, folder) {
    const owner = PZ[family], prototype = owner?.prototype;
    if (!owner?.fnList || typeof prototype?.load !== "function") return;
    const load = prototype.load;
    function request(type) {
      const url = folder + "/" + type.replace(/[^a-zA-Z0-9]/g, "") + ".js";
      const read = async () => {
        const response = await global.fetch(url);
        if (!response.ok) throw Object.assign(new Error("HTTP " + response.status + " while loading " + url), { status: response.status });
        return response.text();
      };
      const retry = global.ZoidiumAssetRegistryParts?.fetch?.retry;
      // Without a network the retries would hold the project for half a minute.
      const source = (retry && global.navigator?.onLine !== false ? retry(read) : read()).then(body => new Function(body));
      owner.fnList[type] = source;
      const stored = owner.fnList[type];
      // The next object of this type asks again, for example when online.
      source.catch(() => { if (owner.fnList[type] === stored) delete owner.fnList[type]; });
    }
    prototype.load = async function loadNamedType(data) {
      try {
        if (typeof this.type !== "string") throw new Error("Unknown type");
        if (!owner.fnList[this.type]) request(this.type);
        return await load.apply(this, arguments);
      } catch (error) { return makePlaceholder(this, family, data, error); }
    };
  }
  guardTypeFiles("effect", "effect");
  guardTypeFiles("material", "material");
  guardTypeFiles("object3d", "object3d");

  // ---- Settings ------------------------------------------------------------

  const { property: Property } = PZ;
  function unreadable(property) {
    const project = projectOf(property);
    if (project) reportOf(project).settings += 1;
    return undefined;
  }
  function replaceLoad(type, readable) {
    const prototype = type?.prototype;
    if (typeof prototype?.load !== "function") return;
    const load = prototype.load;
    prototype.load = function (data) {
      // Undo passes live properties, which were checked when they loaded.
      if (data === undefined || data instanceof Property) return load.apply(this, arguments);
      return load.call(this, readable(this, data));
    };
  }

  // Change only what CM3 cannot read. Real projects have keyframes without a
  // frame and null in place of a number, and CM3 draws both.
  const isNumber = value => value === null || value === undefined || typeof value === "number" || typeof value === "boolean" ||
    typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value));

  // Compares a saved value with the default of its definition. A default that
  // is not a number, such as null for "automatic", allows every value.
  function staticValue(property, data) {
    const standard = property.definition?.value;
    const value = isObject(data) && "value" in data ? data.value : data;
    if (typeof standard === "number") {
      if (isNumber(value)) return data;
      // An option can store a name in place of a number.
      if (property.definition.type === Property.type.OPTION && typeof value === "string") return data;
      return unreadable(property);
    }
    if (typeof standard === "string" && property.definition.type === Property.type.TEXT) {
      return value === null || typeof value === "object" ? unreadable(property) : data;
    }
    if (Array.isArray(standard) && standard.length && standard.every(Number.isFinite)) {
      if (!Array.isArray(value)) return unreadable(property);
      if (standard.every((_, index) => isNumber(value[index]))) return data;
      unreadable(property);
      const fixed = value.slice();
      standard.forEach((number, index) => { if (!isNumber(fixed[index])) fixed[index] = number; });
      return isObject(data) ? { ...data, value: fixed } : fixed;
    }
    return data;
  }

  const points = value => Array.isArray(value) && Array.isArray(value[0]) && Array.isArray(value[1]);

  function keyframeList(property, data) {
    // An old version of a plugin saved a plain number for some settings.
    if (data === null || typeof data === "number") return data;
    if (!isObject(data)) return unreadable(property);
    const saved = data.keyframes;
    if (saved === undefined) return data;
    if (!Array.isArray(saved)) { unreadable(property); return { ...data, keyframes: [] }; }
    const standard = property.definition?.value;
    const numeric = typeof standard === "number" && property.definition.type === Property.type.NUMBER;
    let changed = false;
    const keys = [];
    for (const key of saved) {
      if (!isObject(key)) { changed = true; continue; }
      let next = key;
      if (numeric && !isNumber(key.value)) next = { ...next, value: standard };
      if (next.controlPoints !== undefined && !points(next.controlPoints)) {
        next = { ...next };
        delete next.controlPoints;
      }
      if (PZ.tween && !PZ.tween.easingList[next.tween & 255]) next = { ...next, tween: 0 };
      if (next !== key) changed = true;
      keys.push(next);
    }
    if (!changed) return data;
    unreadable(property);
    return { ...data, keyframes: keys };
  }

  function groupValue(property, data) {
    if (data === null) return data;
    if (!isObject(data)) return unreadable(property);
    let next = data;
    if (data.objects !== undefined && !Array.isArray(data.objects)) next = { ...next, objects: undefined };
    if (data.keyframes !== undefined) {
      const keys = Array.isArray(data.keyframes) ? data.keyframes.filter(key => isObject(key) && key.value != null) : [];
      if (keys.length !== data.keyframes?.length) next = { ...next, keyframes: keys.length ? keys : undefined };
    }
    if (next !== data) unreadable(property);
    return next;
  }
  replaceLoad(Property?.static, staticValue);
  replaceLoad(Property?.dynamic?.keyframes, keyframeList);
  replaceLoad(Property?.dynamic?.group, groupValue);

  // ---- Projects ------------------------------------------------------------

  // CM3 writes only the fields it knows. Keep the others, so a project from a
  // newer version does not lose them here. Plugins write their own fields.
  const extraFields = new WeakMap();
  const OWNED = new Set(["assets", "media", "sequence", "plugins", "zoidiumAssets", NEWER]);
  const { load, toJSON } = PZ.project.prototype;
  PZ.project.prototype.load = function loadGuarded(data) {
    const extra = {};
    for (const key of Object.keys(isObject(data) ? data : {})) if (!OWNED.has(key)) extra[key] = clone(data[key] ?? null);
    if (Object.keys(extra).length) extraFields.set(this, extra);
    const newer = newerPlugins(data);
    if (newer) newerProjects.set(this, newer);
    loading.push(this);
    try { return guarded(() => load.apply(this, arguments)); }
    finally { loading.pop(); }
  };
  PZ.project.prototype.toJSON = function toJSONWithExtraFields() {
    const json = toJSON.apply(this, arguments), extra = extraFields.get(this), newer = newerProjects.get(this);
    if (!isObject(json) || !extra && !newer) return json;
    // The plugin list names the installed versions after a save.
    return { ...(extra && clone(extra)), ...json, ...(newer && { [NEWER]: { ...newer } }) };
  };
  for (const method of ["undo", "redo"]) {
    const original = PZ.ui?.history?.prototype?.[method];
    if (typeof original === "function") PZ.ui.history.prototype[method] = function () {
      return guarded(() => original.apply(this, arguments));
    };
  }

  function messageOf(project) {
    const report = reports.get(project) || { objects: [], settings: 0, repairs: 0 }, lines = [];
    // One notice names the newer plugins. Later ones only add what failed since.
    const newer = told.has(project) ? [] : Object.keys(newerProjects.get(project) || {});
    if (newer.length) {
      const names = new Map((PZ.zoidium.getDebugPlugins?.() || []).map(plugin => [plugin.id, plugin.name]));
      lines.push("The project comes from a newer version of " + newer.map(id => names.get(id) || id).join(", ") +
        ". Some settings can be missing here. Saving keeps them.");
    }
    if (report.objects.length) {
      const names = [...new Set(report.objects)];
      lines.push("Not available here: " + names.slice(0, 4).join(", ") + (names.length > 4 ? " and " + (names.length - 4) + " more" : "") +
        ". Saving keeps their data.");
    }
    const damaged = report.repairs + report.settings;
    if (damaged) lines.push(damaged + (damaged === 1 ? " damaged entry was" : " damaged entries were") + " repaired or replaced with defaults. " +
      "Save under a new name to keep the original file.");
    return lines.join(" ");
  }
  // Objects can fail after the project is on screen, so report once at the end.
  function announce(project) {
    const message = messageOf(project), title = reports.has(project) ? "Some parts could not be read" : "Project from a newer version";
    const seen = told.get(project) || new Set();
    for (const label of reports.get(project)?.objects || []) seen.add(label);
    told.set(project, seen);
    reports.delete(project);
    if (message) global.dispatchEvent(new global.CustomEvent("zoidium:notification", {
      detail: { title, message },
    }));
  }
  // Tells only what is new. Before the first notice, the open project waits for it.
  function announceLater(project) {
    if (!told.has(project) || waiting.has(project)) return;
    waiting.add(project);
    global.setTimeout(() => {
      waiting.delete(project);
      const report = reports.get(project);
      if (!report) return;
      report.objects = report.objects.filter(label => !told.get(project).has(label));
      if (report.objects.length || report.settings || report.repairs) announce(project);
      else reports.delete(project);
    }, 0);
  }

  // Runs `work`, which loads saved data that is not part of the sequence. The
  // same `source` can load many times; its settings count once.
  const sources = new WeakMap();
  function loadPart(project, source, work) {
    const known = sources.get(project) || new Set(), settings = reports.get(project)?.settings || 0;
    sources.set(project, known);
    loading.push(project);
    lateLoads += 1;
    try { return guarded(work); }
    finally {
      lateLoads -= 1;
      loading.pop();
      const report = reports.get(project);
      if (report && known.has(source)) report.settings = settings;
      known.add(source);
      if (report) announceLater(project);
    }
  }
  // Names a part that the open project refers to but cannot show.
  function unavailable(project, label) {
    if (!told.has(project)) reportOf(project).objects.push(label);
  }
  global.addEventListener?.("zoidium:project-changed", event => {
    const reason = event.detail?.reason, project = event.detail?.editor?.project;
    if (project && (reason === "open" || reason === "restore")) global.setTimeout(() => announce(project), 0);
  });

  PZ.zoidium.projectLoadGuard = {
    messageOf,
    loadPart,
    unavailable,
    addRepairs(project, count) { if (project && count) reportOf(project).repairs += count; },
  };
})(typeof window !== "undefined" ? window : globalThis);
