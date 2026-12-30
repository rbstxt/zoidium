"use strict";

const { splineValues } = require("./expresstext-run.js");
const { kindOfKey } = require("./expresstext-sections.js");

const DELAY_HINT = "Offsets each letter in time, in frames. Static Plain and Random values do not change. Animate their transform values, or use Random Noise or Turbulence with Animation speed. Shake needs a nonzero Position or Rotation amplitude, or Scale different from 1.";

const SPLINE_OBJECT_CONTROL = "zoidium:expresstext-plus/spline-object";
const FIRST_SPLINE_LABEL = "First spline in scene";

function objectName(object) {
  try {
    const name = object?.properties?.name?.get?.();
    return typeof name === "string" && name ? name : "3D object";
  } catch (_error) {
    return "3D object";
  }
}

function pathOwnerOf(PZ, property) {
  const section = property && property.parentObject;
  const owner = section && section.parentObject;
  return owner instanceof PZ.object3d ? owner : null;
}

function sceneOf(PZ, object) {
  let top = object;
  while (top && top.parentObject instanceof PZ.object3d) top = top.parentObject;
  return top ? top.parentObject : null;
}

function isSplinePathObject(object, PZ) {
  const Shape = PZ?.object3d?.shape;
  return typeof object?.zoidiumSplineAt === "function" ||
    !!Shape && object instanceof Shape && object.objectType === 7;
}

// Paths in the owner's scene, labelled by their group path. Values are object
// names because existing projects and animation already store those names.
function collectSplinePaths(PZ, property) {
  const owner = pathOwnerOf(PZ, property);
  const scene = owner && sceneOf(PZ, owner);
  const out = [];
  function walk(list, path) {
    if (!list || typeof list.length !== "number") return;
    for (let i = 0; i < list.length; i += 1) {
      const object = list[i];
      if (!object) continue;
      const next = path.concat(objectName(object));
      if (isSplinePathObject(object, PZ)) out.push({ object, label: next.join(" / ") });
      walk(object.objects, next);
    }
  }
  walk(scene && scene.objects, []);
  const counts = new Map();
  for (const entry of out) counts.set(entry.label, (counts.get(entry.label) || 0) + 1);
  const seen = new Map();
  for (const entry of out) {
    if (counts.get(entry.label) < 2) continue;
    const index = (seen.get(entry.label) || 0) + 1;
    seen.set(entry.label, index);
    entry.label += ` (${index})`;
  }
  const values = splineValues(out.map(entry => entry.object));
  out.forEach((entry, index) => { entry.value = values[index]; });
  return out;
}

function createSplineObjectControl(PZ, property, context) {
  const document = context.document;
  const container = document.createElement("div");
  container.classList.add("editbox");
  const select = document.createElement("select");
  select.classList.add("pz-inputbox");
  select.setAttribute("aria-label", "Spline Object");
  container.appendChild(select);
  let frame = 0;
  let signature = "";

  function fill(entries) {
    select.replaceChildren();
    for (const entry of entries) {
      const option = document.createElement("option");
      option.value = entry.value;
      option.textContent = entry.label;
      option.disabled = !!entry.disabled;
      select.appendChild(option);
    }
  }

  function refresh(force) {
    const current = String(property.get(frame) ?? "");
    const paths = collectSplinePaths(PZ, property);
    const entries = [{ value: "", label: FIRST_SPLINE_LABEL }];
    let found = !current;
    for (const { value, label } of paths) {
      entries.push({ value, label });
      if (value === current) found = true;
    }
    if (!found) entries.push({ value: current, label: `${current} (missing)`, disabled: true });
    const next = entries.map(entry => `${entry.value}\u0000${entry.label}\u0000${entry.disabled ? 1 : 0}`).join("\u0001");
    const focused = document.activeElement === select;
    if (next !== signature && (force || !focused)) {
      signature = next;
      fill(entries);
    }
    if (force || !focused) select.value = current;
    select.disabled = !!(property.definition.readOnly || property.animated && property.expression);
    select.title = "Spline object whose path the letters follow";
  }

  select.onfocus = select.onpointerdown = () => refresh(true);
  select.onchange = function () {
    PZ.ui.controls.editStart.call(select, property);
    property.set(select.value, select.parentElement.pz_frame);
    PZ.ui.controls.editFinish.call(select, property);
    refresh(true);
  };
  container.pz_update = nextFrame => {
    frame = nextFrame;
    refresh(false);
  };
  refresh(true);
  return container;
}

function installEditorRows(PZ, apis) {
  const controls = PZ.ui?.controls;
  if (!controls) return () => {};
  let unregisterPicker = null;
  try {
    unregisterPicker = apis?.propertyControls?.register?.(SPLINE_OBJECT_CONTROL, {
      type: PZ.property.type.TEXT,
      create: (property, context) => createSplineObjectControl(PZ, property, context),
    }) || null;
  } catch (_error) {}
  let disposed = false;
  const patches = [];
  function patch(name, wrap) {
    const original = controls[name];
    if (typeof original !== "function") return;
    const replacement = function (property) {
      const element = original.apply(this, arguments);
      if (!disposed) wrap(property, element);
      return element;
    };
    // Callers that need the native generator follow __zoidiumOriginal past
    // every wrapper. Without it they would call back into this one.
    replacement.__zoidiumOriginal = original.__zoidiumOriginal || original;
    controls[name] = replacement;
    patches.push({name, original, replacement});
  }
  patch("generateTextInput", (property, element) => {
    const key = property.definition?.effectorKey;
    if (!kindOfKey(key) || !(/Letters$/.test(key) || key === "formulaExpression" || key === "splineObject")) return;
    const input = element.querySelector("input");
    if (!input) return;
    // CM3's native updater hides dynamic text except at exact keyframes.
    // Keep its change handler and history, but show the evaluated text.
    element.pz_update = frame => {
      input.disabled = !!(property.definition.readOnly || property.animated && property.expression);
      input.style.visibility = "visible";
      if (input.ownerDocument.activeElement !== input) {
        input.value = property.get(frame) ?? property.definition.value ?? "";
      }
    };
    input.setAttribute("aria-label", property.definition.name);
  });
  patch("generateInput", (property, element) => {
    const key = property.definition?.effectorKey;
    if (kindOfKey(key) && /Delay$/.test(key)) element.title = DELAY_HINT;
  });
  return () => {
    disposed = true;
    if (unregisterPicker) unregisterPicker();
    for (const {name, original, replacement} of patches.reverse()) {
      if (controls[name] === replacement) controls[name] = original;
    }
  };
}

module.exports = { DELAY_HINT, FIRST_SPLINE_LABEL, SPLINE_OBJECT_CONTROL, collectSplinePaths, createSplineObjectControl, installEditorRows, isSplinePathObject };
