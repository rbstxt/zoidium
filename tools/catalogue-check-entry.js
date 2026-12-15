"use strict";

// Functions passed to page.evaluate() by tools/catalogue-check.js. Each
// function is self-contained because Playwright serialises only its source.

async function listCatalogueEntries({ kind, filter }) {
  globalThis.__zoidiumCatalogueWaitForLoading = async (object, wait) => {
    const pending = [], seen = new Set(), stack = [object];
    while (stack.length) {
      const current = stack.pop();
      if (!current || typeof current !== "object" || seen.has(current)) continue;
      seen.add(current);
      if (current.loading) pending.push(Promise.resolve(current.loading));
      if (Array.isArray(current.objects)) stack.push(...current.objects);
    }
    await Promise.race([Promise.all(pending), wait(8000)]);
  };
  const base = { effect: PZ.effect, object3d: PZ.object3d, material: PZ.material, layer: PZ.layer }[kind];
  const flat = [];
  for (const entry of PZ.ui.objectTypes.get(base) || []) {
    if (entry.category) continue;
    if (entry.list) {
      for (const item of entry.list) {
        flat.push({ name: entry.name + " / " + item.name, type: item.type ?? entry.type, data: item.data });
      }
    } else {
      flat.push({ name: entry.name, type: entry.type, data: entry.data });
    }
  }
  const matcher = filter ? new RegExp(filter, "i") : null;
  window.__catalogueEntries = matcher
    ? flat.filter(entry => matcher.test(entry.name + " " + entry.type))
    : flat;
  return window.__catalogueEntries.map(entry => ({ name: entry.name, type: entry.type }));
}

async function runCatalogueEntry({ i, kind, mode }) {
  const result = { steps: {} };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const frames = async () => {
    for (let frame = 0; frame < 2; frame++) await new Promise(resolve => requestAnimationFrame(resolve));
    await wait(60);
  };
  const stringify = value => JSON.stringify(value);
  const diff = (left, right, path = "", output = []) => {
    if (output.length > 4) return output;
    if (left === right) return output;
    if (typeof left === "number" && typeof right === "number" &&
        Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(left))) return output;
    if (left && right && typeof left === "object" && typeof right === "object") {
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
        diff(left[key], right[key], path + "/" + key, output);
      }
      return output;
    }
    output.push(path + ": " + (stringify(left) ?? "undefined").slice(0, 70) +
      " -> " + (stringify(right) ?? "undefined").slice(0, 70));
    return output;
  };
  const projectJson = () => JSON.parse(stringify(CM.project));
  const clip = object => ({ start: 0, length: 60, properties: {}, object });
  const scene = {
    type: 4,
    properties: {},
    effects: [],
    objects: [
      { type: 6, objectType: 1 },
      { type: 3, objectType: 2, properties: {} },
      { type: 0, objectType: 1, properties: {}, material: { type: "singlecolor", properties: {} } },
    ],
  };
  const load = async data => {
    const project = new PZ.project();
    project.load(data);
    CM.project = project;
    await project._zoidiumPluginActivationPending;
    await wait(80);
    return project;
  };
  await load({
    assets: {},
    media: [],
    sequence: {
      properties: { resolution: [640, 360], rate: 30 },
      length: 60,
      videoTracks: [{ type: 0, clips: [clip(scene)] }],
      audioTracks: [],
      clipLinks: { links: {}, seed: 0 },
    },
  });
  await frames();
  const entry = window.__catalogueEntries[i];
  const layer = () => CM.project.sequence.videoTracks[0].clips[0].object;
  const target = () => kind === "effect" ? layer().effects
    : kind === "object3d" ? layer().objects
      : kind === "material"
        ? layer().objects[2].material &&
          layer().objects[2].children?.find(child => child instanceof PZ.objectSingleton && child.type === PZ.material) || null
        : null;
  const editor = Object.create(PZ.ui.edit.prototype);
  editor.editor = CM;
  const initialJson = projectJson();
  const getStoredValue = PZ.ui.properties.getStoredValue;
  if (getStoredValue && !getStoredValue.__catalogueCheck) {
    const wrapped = function (property, frame) {
      try {
        return getStoredValue(property, frame);
      } catch (error) {
        throw new Error("getStoredValue " + property.definition?.name + " type " + property.definition?.type +
          " value " + String(property.value) + " get " + String(property.get(frame)) + " in " +
          property.parentObject?.constructor?.name + ": " + error.message);
      }
    };
    wrapped.__catalogueCheck = 1;
    PZ.ui.properties.getStoredValue = wrapped;
  }
  let object;
  let destination;
  if (kind === "layer") {
    const track = CM.project.sequence.videoTracks[0];
    destination = track.clips;
    const created = new PZ.clip.video(entry.type);
    CM.history.startOperation();
    track.clips.splice(0, 1, created);
    created.load(clip({ type: entry.type, effects: [], objects: [], ...(entry.data || {}) }));
    created.start = 0;
    created.length = 60;
    CM.history.operation = null;
    object = created.object;
  } else {
    destination = target();
    if (!destination) return { ...result, skip: "no target" };
    let presetData = entry.data;
    if (typeof presetData === "function") {
      presetData = await Promise.race([Promise.resolve(presetData.call(editor)), wait(8000)]);
    }
    if (entry.data && !presetData) return { ...result, skip: "preset data needs a file" };
    if (presetData) presetData = JSON.parse(stringify(presetData));
    CM.history.startOperation();
    if (destination instanceof PZ.objectSingleton && destination.length) {
      editor.deleteObject({ oldParentAddress: destination.getAddress(), oldIdx: 0 });
    }
    editor.createObject({
      newParentAddress: destination.getAddress(),
      baseType: destination.type,
      subType: entry.type,
      data: presetData,
    });
    CM.history.finishOperation();
    object = destination[destination.length - 1];
  }
  await globalThis.__zoidiumCatalogueWaitForLoading(object, wait);
  await CM.project._zoidiumPluginActivationPending;
  await wait(60);
  await frames();
  const addedText = stringify(CM.project);
  if (!addedText) return { ...result, crash: "project JSON is undefined" };
  const addedJson = JSON.parse(addedText);
  result.steps.added = 1;

  // Edit every editable property once, each as its own history operation.
  const ops = CM.propertyOps || new PZ.ui.properties(CM);
  const propertyType = PZ.property.type;
  const properties = [];
  const visit = (list, depth) => {
    if (!list || depth > 5) return;
    for (const property of list) {
      if (property instanceof PZ.propertyList) visit(property, depth + 1);
      else if (property instanceof PZ.property) properties.push(property);
      else if (property?.objects) visit(property.objects, depth + 1);
    }
  };
  visit(object.properties, 0);
  if (object.material?.properties && kind === "object3d") visit(object.material.properties, 0);
  const numericValue = (value, definition) => {
    if (typeof value !== "number") return undefined;
    const low = Number.isFinite(definition.min) ? definition.min : -Infinity;
    const high = Number.isFinite(definition.max) ? definition.max : Infinity;
    if (mode === "min" && low > -Infinity) return low;
    if (mode === "max" && high < Infinity) {
      return Math.min(high, Math.max(value * 3, low + (high - low) * .25));
    }
    const step = definition.step || 1;
    const target = value + (high < Infinity ? Math.min((high - value) * .1, 5) : 1) || value;
    let next = definition.decimals === 0 || /int/i.test(definition.items || "")
      ? Math.round(target)
      : +target.toFixed(definition.decimals ?? 3);
    if (next === value) {
      next = value - step >= low
        ? +(value - step).toFixed(definition.decimals ?? 3)
        : Math.min(high, value + step);
    }
    return Math.min(high, Math.max(low, next));
  };
  const nextValue = property => {
    const definition = property.definition || {};
    let value;
    try {
      value = ops.constructor.getStoredValue ? ops.constructor.getStoredValue(property, 0) : property.get(0);
    } catch (_error) {
      return undefined;
    }
    if (definition.readOnly || definition.visible === false) return undefined;
    if (property.objects && Array.isArray(value)) {
      return value.map((item, index) =>
        typeof item === "number" ? numericValue(item, property.objects[index]?.definition || definition) : item);
    }
    switch (definition.type) {
      case propertyType.NUMBER: return numericValue(value, definition);
      case propertyType.OPTION: {
        const items = Array.isArray(definition.items)
          ? definition.items
          : String(definition.items || "").split(";");
        return items.length > 1 ? (Number(value) + 1) % items.length : undefined;
      }
      case propertyType.TEXT: return String(value || "") + "a";
      case propertyType.COLOR:
        return Array.isArray(value) ? [.2, .6, .9, ...value.slice(3)] : undefined;
      case propertyType.VECTOR2:
      case propertyType.VECTOR3:
      case propertyType.VECTOR4:
        return Array.isArray(value) ? value.map(item => numericValue(item, definition)) : undefined;
      default: return undefined;
    }
  };
  let edits = 0;
  const undoStart = CM.history.undoStack.length;
  result.bad = [];
  for (const property of properties.slice(0, 70)) {
    let value;
    try {
      value = nextValue(property);
    } catch (error) {
      result.bad.push("next " + property.definition?.name + " " + error.message);
      continue;
    }
    if (value === undefined || value === null || (Array.isArray(value) && value.some(item => item === undefined))) {
      continue;
    }
    try {
      const address = property.getAddress();
      if (CM.project.addressLookup(address) !== property) {
        result.bad.push("address " + property.definition?.name);
        continue;
      }
      const old = ops.constructor.getStoredValue
        ? ops.constructor.getStoredValue(property, 0)
        : JSON.parse(stringify(property.get(0)));
      CM.history.startOperation();
      ops.startEdit?.(property, 0);
      property.set(value, 0);
      ops.setValue({ property: address, frame: 0, oldValue: old });
      CM.history.finishOperation();
      edits++;
      (result.log = result.log || []).push(property.definition?.name + "=" +
        stringify(value).slice(0, 30) + " (was " + (stringify(old) || "undefined").slice(0, 30) + ")");
    } catch (error) {
      result.bad.push("edit " + property.definition?.name + " = " +
        stringify(value).slice(0, 40) + " " + error.message.slice(0, 160));
      CM.history.operation = null;
    }
    if (edits % 12 === 0) await frames();
  }
  await frames();
  result.edits = edits;
  const editedJson = projectJson();
  let undone = 0;
  while (CM.history.undoStack.length > undoStart && undone < 100) {
    try {
      CM.history.undo();
    } catch (error) {
      result.bad.push("undo of " + result.log[result.log.length - 1 - undone] + ": " + error.message);
      CM.history.operation = null;
    }
    undone++;
  }
  await frames();
  result.undo = diff(addedJson, projectJson());
  {
    const total = undone;
    while (undone-- > 0) {
      try {
        CM.history.redo();
      } catch (error) {
        result.bad.push("redo of " + result.log[total - undone - 1] + ": " + error.message);
        CM.history.operation = null;
      }
    }
  }
  await frames();
  result.redo = diff(editedJson, projectJson());
  const gl = CM.mainViewport.renderer.context;
  result.gl = gl.getError();
  result.lost = gl.isContextLost();
  if (kind !== "layer") {
    while (CM.history.undoStack.length) CM.history.undo();
    await frames();
    result.remove = diff(initialJson, projectJson());
    let guard = 300;
    while (CM.history.redoStack.length && guard--) {
      CM.history.redo();
      await wait(0);
    }
    await wait(80);
    await frames();
    result.readd = diff(editedJson, projectJson());
  }
  await load(JSON.parse(stringify(editedJson)));
  await wait(150);
  await frames();
  await Promise.race([Promise.resolve(layer().loading), wait(3000)]);
  await frames();
  result.reopen = diff(editedJson, projectJson());
  const memory = CM.mainViewport.renderer.info.memory;
  result.mem = [memory.geometries, memory.textures, CM.mainViewport.renderer.info.programs.length];
  delete result.log;
  return result;
}

module.exports = { listCatalogueEntries, runCatalogueEntry };
