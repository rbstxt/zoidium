"use strict";
const { KINDS, ORDER, kindOf, items, MAX_TIME_SAMPLES, MAX_FEEDBACK } = require("./kinds.js");
const { LIMIT: FEEDBACK_LIMIT } = require("./feedback.js");
const { SNAP_KINDS } = require("./snap.js");
const clone = value => JSON.parse(JSON.stringify(value));
const NUMERIC = ["slider", "seed"], OPTIONS = ["dropdown", "staticDropdown"];
const list = text => String(text).split(/[\n;]/).map(s => s.trim()).filter(Boolean);
const { parseConditions, formatConditions, matchesController, unreachable } = require("./visibility.js");
const { settingsFields } = require("./settings-fields.js");
const { renamed } = require("./rename.js");
const { installReset } = require("./reset.js");
function installEditor({ context, patch, presetFont }) {
  const { PZ, editor: CM, document: doc, window: win } = context;
  const rows = new Set(), connectedRows = new WeakSet();
  const rowViews = new WeakMap(), rowLabels = new WeakMap(), showHidden = new WeakMap(), buttons = new Set();
  const groups = PZ.zoidium?.propertyGroups;
  const { resetCustom } = installReset({ context, patch });
  require("./group-menu.js").installGroupMenu({ context, patch });
  let openPanel = null;
  function uniqueName(base) {
    const names = new Set();
    CM.project.forEachItemOfType(PZ.effect.shader, effect => { for (const q of effect.customProperties) names.add(q.properties.name.get()); });
    let name = base, suffix = 2; while (names.has(name)) name = base + " " + suffix++;
    return name;
  }
  const menu = PZ.ui.objectTypes.get(PZ.property), added = [{ name: "ZOIDIUM", category: true }];
  for (const kind of ORDER.filter(key => !KINDS[key].hidden)) {
    const entry = { name: KINDS[kind].label, desc: KINDS[kind].desc };
    entry.data = function () {
      const p = PZ.property.create(KINDS[kind].create(presetFont())); p.load();
      p.properties.name.set(uniqueName({ checkbox: "Enabled", dropdown: "Mode", staticDropdown: "Static Mode", color4: "Color" }[kind] || KINDS[kind].label));
      if (["checkbox", "dropdown"].includes(kind)) for (const key of p.keyframes) key.tween = 0;
      const data = clone(p);
      if (["staticDropdown", "feedback"].includes(kind) && data.value === 0) data.value = "0";
      return data;
    };
    Object.defineProperty(entry, "type", { get: () => KINDS[kind].create(presetFont()) }); added.push(entry);
  }
  menu.push(...added);
  context.lifecycle.onDispose(() => { for (const entry of added) { const i = menu.indexOf(entry); if (i >= 0) menu.splice(i, 1); } });
  function effectOf(p) { return p?.parent instanceof PZ.objectList && p.parent.parent instanceof PZ.effect.shader ? p.parent.parent : null; }
  // The row label only. The uniform name, saved value, keys, expression and
  // export always use properties.name.
  function displayName(effect, p, meta, frame) {
    return renamed(meta?.renameWhen, name => effect?.customProperties.find(q => q.properties.name.get() === name), frame, p.properties.name.get());
  }
  function notify(effect) { groups?.refresh?.(CM, effect?.customProperties); effect.fragmentShaderNeedsUpdate = true; CM.project.ui?.onChanged?.update(); CM.mainViewport?.requestRender?.(); }
  function historyDefinition(value) {
    const definition = clone(value), meta = definition.zoidiumPropertyGroup;
    if (meta) { delete meta.collapsed; if (!Object.keys(meta).length) delete definition.zoidiumPropertyGroup; }
    return definition;
  }
  function snapshot(p) { return { definition: historyDefinition(p.definition), name: p.properties.name.get() }; }
  function apply(p, state) {
    const collapsed = groups?.meta(p).collapsed;
    // Native picker entries can share their definition with existing rows.
    // Both aliases must follow the owned copy: CM3 serializes `type`.
    p.type = p.definition = clone(state.definition); p.properties.name.set(state.name);
    if (groups) {
      const meta = { ...p.definition.zoidiumPropertyGroup }; delete meta.collapsed;
      if (collapsed !== undefined) meta.collapsed = collapsed;
      if (Object.keys(meta).length) p.definition.zoidiumPropertyGroup = meta;
      else delete p.definition.zoidiumPropertyGroup;
    }
    p.parent.onObjectRemoved.update(p, p.parent.indexOf(p));
    p.parent.onObjectAdded.update(p, p.parent.indexOf(p));
    notify(effectOf(p));
  }
  function exchange(command) {
    const p = CM.project.addressLookup(command.address, 0), current = snapshot(p);
    apply(p, command.state); CM.history.pushCommand(exchange, { ...command, state: current });
  }
  function edit(p, state) {
    if (CM.history.operation !== null) throw new Error("Finish the current edit before changing property settings");
    const before = snapshot(p);
    state = { ...state, definition: historyDefinition(state.definition) };
    if (JSON.stringify(before) === JSON.stringify(state)) return;
    CM.history.startOperation();
    try { apply(p, state); CM.history.pushCommand(exchange, { address: p.getAddress(), state: before }); CM.history.finishOperation(); }
    catch (error) { apply(p, before); CM.history.discardOperation(); throw error; }
  }
  function closeSettings() { openPanel?.panel.remove(); openPanel = null; }

  // Property settings open inline under the row, laid out like native
  // property rows: label in the name column, control in the value column.
  function settings(row, p) {
    closeSettings();
    const d = p.definition, meta = d.zoidiumShader || {}, effect = effectOf(p);
    const panel = doc.createElement("div"); panel.className = "zsp-settings"; panel.setAttribute("role", "group"); panel.setAttribute("aria-label", "Property settings");
    const indent = (parseInt(row.firstElementChild?.style.paddingLeft, 10) || 0) + 15;
    const title = doc.createElement("div"); title.className = "zsp-settings-title"; title.style.paddingLeft = indent + "px"; title.textContent = "Property settings";
    const body = doc.createElement("div"), specific = doc.createElement("div"), common = doc.createElement("div");
    body.append(specific, common);
    const { fields, line, input, select } = settingsFields(doc, row, indent);
    input(body, "name", "Name", p.properties.name.get());
    body.insertBefore(body.lastElementChild, specific);
    const compatible = ORDER.filter(key => { const c = KINDS[key].create(); return (!KINDS[key].hidden || key === kindOf(p)) && c.type === d.type && !!c.dynamic === !!d.dynamic; });
    // Native numbers share Slider's range settings. Other native types keep
    // an explicit entry instead of silently selecting a specialized control.
    const current = kindOf(p) || (d.type === 0 && d.dynamic ? "slider" : "native");
    const choices = compatible.map(key => [key, KINDS[key].label]);
    if (current === "native") choices.unshift(["native", "Native"]);
    const kind = select(body, "kind", "Kind", choices, current);
    body.insertBefore(body.lastElementChild, specific);
    function buildSpecific() {
      for (const key of Object.keys(fields)) if (!["name", "kind"].includes(key) && specific.contains(fields[key])) delete fields[key];
      specific.replaceChildren();
      const k = kind.value, same = k === current;
      if (NUMERIC.includes(k)) {
        input(specific, "min", "Minimum", d.min, "number"); input(specific, "max", "Maximum", d.max, "number");
        input(specific, "step", "Step", d.step, "number"); input(specific, "snap", "Snap", d.snap, "number");
        input(specific, "decimals", "Decimals", same ? d.decimals : KINDS[k].create().decimals, "number");
        input(specific, "default", "Default", same ? meta.default ?? d.value : "", "number");
      } else if (k === "timeSample") {
        select(specific, "units", "Offset units", [["frames", "Frames"], ["seconds", "Seconds"]], meta.units || "frames");
        // A converted property starts unbounded with the units step, so a
        // stale slider range cannot clamp the offset. Explicit values are
        // kept, including min/max/step added by hand to the saved JSON.
        input(specific, "min", "Minimum", same ? d.min : "", "number");
        input(specific, "max", "Maximum", same ? d.max : "", "number");
        input(specific, "step", "Step", same ? d.step : "", "number");
        input(specific, "snap", "Snap", same ? d.snap : "", "number");
        input(specific, "decimals", "Decimals", same ? d.decimals : KINDS.timeSample.create().decimals, "number");
      } else if (k === "angle") {
        input(specific, "decimals", "Decimals", same ? d.decimals : KINDS.angle.create().decimals, "number");
        input(specific, "snap", "Snap", same ? d.snap : "", "number");
        input(specific, "default", "Default (°)", same && Number.isFinite(meta.default) ? meta.default * 180 / Math.PI : "", "number");
      } else if (k === "checkbox") {
        select(specific, "default", "Default", [["0", "off"], ["1", "on"]], String(same ? meta.default ?? 0 : 0));
        select(specific, "display", "Display", [["menu", "Off/on menu"], ["checkbox", "Checkbox"]], meta.display || "menu");
      } else if (OPTIONS.includes(k)) {
        const area = doc.createElement("textarea"); area.className = "pz-inputbox zsp-settings-options"; area.rows = 4; area.spellcheck = false;
        area.placeholder = "One option per line"; area.value = items(d).join("\n");
        line(specific, "items", "Options", area);
        const def = select(specific, "default", "Default", [], "");
        const refill = () => { const chosen = def.value || String(same ? meta.default ?? 0 : 0); def.replaceChildren(); list(area.value).forEach((label, i) => { const o = doc.createElement("option"); o.value = String(i); o.textContent = label; def.append(o); }); def.value = chosen; if (def.selectedIndex < 0) def.selectedIndex = 0; };
        area.addEventListener("input", refill); refill();
      } else if (k === "point") {
        select(specific, "space", "Space", [["uv", "UV (0–1)"], ["pixels", "Pixels"]], meta.space || "uv");
      } else if (k === "curve") {
        select(specific, "editor", "Editor", [["graph", "Graph"], ["curves", "Curves"]], meta.editor || "graph");
        input(specific, "axis", "Axis labels", Array.isArray(meta.axis) ? meta.axis.join("; ") : "").placeholder = "e.g. Start; Peak; End";
      }
    }
    kind.onchange = buildSpecific; buildSpecific();
    const groupField = input(common, "group", "Group", groups ? groups.name(p) : meta.group);
    if (groups && !groups.canAssign(p, "")) groupField.disabled = true;
    input(common, "help", "Tooltip", meta.help);
    const others = (effect?.customProperties || []).filter(q => q !== p).map(q => q.properties.name.get());
    if (meta.visibleWhen?.property && !others.includes(meta.visibleWhen.property)) others.push(meta.visibleWhen.property);
    const when = select(common, "when", "Visible when", [["", "Always"], ...others.map(n => [n, n])], meta.visibleWhen?.property || "");
    const values = input(common, "whenValues", "Has value", formatConditions(meta.visibleWhen));
    values.placeholder = "e.g. > 5.5; 1..5; != 3";
    const initialWhen = when.value, initialValues = values.value;
    const syncWhen = () => { values.closest(".zsp-settings-line").hidden = !when.value; };
    when.addEventListener("change", syncWhen); syncWhen();
    // Rename rules are display-only and share the Visible when condition
    // syntax. The first matching rule wins; rows reorder and remove in place.
    const renameSection = doc.createElement("div"); renameSection.className = "zsp-rename";
    const renameHead = doc.createElement("div"); renameHead.className = "zsp-settings-line"; renameHead.style.gridTemplateColumns = row.style.gridTemplateColumns;
    const renameName = doc.createElement("span"); renameName.textContent = "Rename when"; renameName.title = "Rename when"; renameName.style.paddingLeft = indent + "px";
    const renameCell = doc.createElement("div"); renameCell.className = "editbox";
    const addRule = doc.createElement("button"); addRule.type = "button"; addRule.className = "zsp-settings-button"; addRule.textContent = "Add rule";
    addRule.setAttribute("aria-label", "Add rename rule");
    renameCell.append(addRule); renameHead.append(renameName, renameCell); renameSection.append(renameHead);
    const rulesBox = doc.createElement("div"); rulesBox.className = "zsp-rename-rules"; renameSection.append(rulesBox);
    common.append(renameSection);
    const entries = [];
    let drafts = (Array.isArray(meta.renameWhen) ? clone(meta.renameWhen) : []).map(rule => ({ property: rule?.property || "", text: formatConditions(rule), name: rule?.name || "" }));
    function ruleControls(draft, index) {
      const box = doc.createElement("div"); box.className = "zsp-rename-rule";
      function line(label, control) {
        const el = doc.createElement("div"); el.className = "zsp-settings-line"; el.style.gridTemplateColumns = row.style.gridTemplateColumns;
        const name = doc.createElement("span"); name.textContent = label; name.title = label; name.style.paddingLeft = indent + 8 + "px";
        const cell = doc.createElement("div"); cell.className = "editbox"; cell.append(control);
        el.append(name, cell); box.append(el); return control;
      }
      const property = doc.createElement("select"); property.className = "pz-inputbox";
      const names = [...others];
      if (draft.property && !names.includes(draft.property)) names.push(draft.property);
      for (const [v, text] of [["", "Choose a property"], ...names.map(name => [name, name])]) { const option = doc.createElement("option"); option.value = v; option.textContent = text; property.append(option); }
      property.value = draft.property; if (property.selectedIndex < 0) property.selectedIndex = 0;
      property.setAttribute("aria-label", "Rule property " + (index + 1)); line("When", property);
      const values = doc.createElement("input"); values.className = "pz-inputbox"; values.type = "text";
      values.value = draft.text; values.placeholder = "e.g. > 5.5; 1..5; != 3";
      values.setAttribute("aria-label", "Rule values " + (index + 1)); line("Has value", values);
      const shown = doc.createElement("input"); shown.className = "pz-inputbox"; shown.type = "text";
      shown.value = draft.name; shown.placeholder = "Name to show";
      shown.setAttribute("aria-label", "Rule name " + (index + 1)); line("Show name", shown);
      values.addEventListener("input", () => { collect(); showWarning(); }); property.addEventListener("change", () => { collect(); showWarning(); });
      const actions = doc.createElement("div"); actions.className = "zsp-rename-actions";
      const move = (delta) => {
        collect(); const target = index + delta;
        if (target < 0 || target >= drafts.length) return;
        [drafts[index], drafts[target]] = [drafts[target], drafts[index]];
        render();
      };
      for (const [label, handler, disabled] of [
        ["Move up", () => move(-1), index === 0],
        ["Move down", () => move(1), index === drafts.length - 1],
        ["Remove", () => { collect(); drafts.splice(index, 1); render(); }, false],
      ]) {
        const button = doc.createElement("button"); button.type = "button"; button.className = "zsp-settings-button";
        button.textContent = label; button.setAttribute("aria-label", label + " rule " + (index + 1)); button.disabled = disabled;
        button.onclick = handler; actions.append(button);
      }
      box.append(actions); entries.push({ property, values, name: shown }); return box;
    }
    function collect() { drafts = entries.map(entry => ({ property: entry.property.value, text: entry.values.value, name: entry.name.value })); }
    function render() { entries.length = 0; rulesBox.replaceChildren(); drafts.forEach((draft, index) => rulesBox.append(ruleControls(draft, index))); }
    addRule.onclick = () => { collect(); drafts.push({ property: "", text: "", name: "" }); render(); };
    render();
    const error = doc.createElement("div"); error.className = "zsp-settings-error"; error.setAttribute("role", "status"); error.style.paddingLeft = indent + "px";
    function warning() {
      let message = "";
      if (when.value) {
        const controller = effect?.customProperties.find(q => q.properties.name.get() === when.value);
        try {
          const condition = when.value === initialWhen && values.value === initialValues ? meta.visibleWhen : parseConditions(values.value);
          if (unreachable(condition, controller)) message = "This condition cannot match the controller's choices. Use Show hidden to edit the property.";
        } catch (_error) {}
      }
      if (!message) for (const draft of drafts) {
        if (!draft.property || !draft.text.trim()) continue;
        try {
          const controller = effect?.customProperties.find(q => q.properties.name.get() === draft.property);
          if (unreachable(parseConditions(draft.text), controller)) { message = "This rename condition cannot match the controller's choices."; break; }
        } catch (_error) {}
      }
      return message;
    }
    const showWarning = () => { error.textContent = warning(); error.classList.toggle("zsp-settings-warning", !!error.textContent); };
    when.addEventListener("change", showWarning); values.addEventListener("input", showWarning); showWarning();
    const actionsRow = doc.createElement("div"); actionsRow.className = "zsp-settings-actions";
    const cancel = doc.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel"; cancel.className = "zsp-settings-button";
    const ok = doc.createElement("button"); ok.type = "button"; ok.textContent = "Apply"; ok.className = "zsp-settings-button zsp-settings-primary";
    actionsRow.append(cancel, ok);
    cancel.onclick = closeSettings;
    function number(key) {
      const text = fields[key]?.value?.trim?.() ?? "";
      if (!text) return undefined;
      const n = Number(text); if (!Number.isFinite(n)) throw new Error("Use finite numbers"); return n;
    }
    function readDecimals(definition) {
      const decimals = number("decimals");
      if (decimals === undefined) delete definition.decimals;
      else if (!Number.isInteger(decimals) || decimals < 0 || decimals > 100) throw new Error("Use 0 to 100 decimals");
      else definition.decimals = decimals;
    }
    // Blank or 0 is off: the field stays absent from the definition, which
    // keeps current behaviour bit-for-bit.
    function readSnap(definition) {
      const snap = number("snap");
      if (snap === undefined || snap === 0) delete definition.snap;
      else if (snap < 0) throw new Error("Use a positive snap or leave it blank");
      else definition.snap = snap;
    }
    const fieldState = () => JSON.stringify([Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value])), entries.map(entry => [entry.property.value, entry.values.value, entry.name.value])]);
    const initialFields = fieldState();
    ok.onclick = () => {
      try {
        if (fieldState() === initialFields) { closeSettings(); return; }
        const definition = clone(d), changedKind = kind.value !== current;
        const target = KINDS[kind.value]?.create(presetFont());
        if (!target && kind.value !== "native") throw new Error("Choose a compatible property kind");
        if (changedKind) for (const key of ["zoidiumControl", "scaleFactor", "decimals"]) {
          delete definition[key]; if (target?.[key] !== undefined) definition[key] = target[key];
        }
        // A grid from another kind is meaningless on Toggle, Dropdown and the
        // other non-snapping kinds; snap-supporting targets read the field.
        if (changedKind && !SNAP_KINDS.includes(kind.value)) delete definition.snap;
        const next = { ...meta };
        if (changedKind) {
          next.kind = kind.value;
          for (const key of ["default", "items", "space", "editor", "axis", "units", "display"]) delete next[key];
        }
        if (NUMERIC.includes(kind.value)) {
          for (const key of ["min", "max", "step"]) { const n = number(key); if (n === undefined) delete definition[key]; else definition[key] = n; }
          if (definition.min > definition.max || definition.step <= 0) throw new Error("Use an ordered range and a positive step");
          readSnap(definition);
          readDecimals(definition);
          const def = number("default"); if (def !== undefined) { next.default = def; definition.value = def; }
        } else if (kind.value === "timeSample") {
          if (current !== "timeSample" && effect.customProperties.filter(q => kindOf(q) === "timeSample").length >= MAX_TIME_SAMPLES) throw new Error("Shader+ supports at most four Time sample properties per effect");
          next.units = fields.units.value;
          // Blank keeps the conversion behaviour: converted offsets start
          // unbounded (commit ac2348085: a stale slider range would clamp
          // them) with the units step. Explicit values are kept, including
          // min/max/step added by hand to the saved JSON.
          for (const key of ["min", "max"]) { const n = number(key); if (n === undefined) delete definition[key]; else definition[key] = n; }
          const step = number("step");
          if (step === undefined) definition.step = next.units === "seconds" ? 0.01 : 1;
          else definition.step = step;
          if (definition.min > definition.max || definition.step <= 0) throw new Error("Use an ordered range and a positive step");
          readSnap(definition);
          readDecimals(definition);
        } else if (kind.value === "feedback") {
          if (changedKind && effect.customProperties.filter(q => kindOf(q) === "feedback").length >= MAX_FEEDBACK) throw new Error(FEEDBACK_LIMIT);
          if (changedKind) { definition.items = target.items; definition.value = target.value; }
        } else if (kind.value === "angle") {
          readSnap(definition);
          readDecimals(definition);
          const def = number("default"); if (def !== undefined) { next.default = def * Math.PI / 180; definition.value = next.default; }
        } else if (kind.value === "checkbox") {
          next.default = Number(fields.default.value) ? 1 : 0;
          next.display = fields.display.value;
        } else if (OPTIONS.includes(kind.value)) {
          const labels = list(fields.items.value).slice(0, 32);
          if (!labels.length) throw new Error("Add at least one option");
          next.default = Number(fields.default.value) || 0;
          if (kind.value === "dropdown") next.items = labels; else definition.items = labels.join(";");
        } else if (kind.value === "point") next.space = fields.space.value === "pixels" ? "pixels" : "uv";
        else if (kind.value === "curve") {
          next.editor = fields.editor.value;
          const axis = list(fields.axis.value);
          if (axis.length && (axis.length < 2 || axis.length > 3)) throw new Error("Axis labels need two or three names");
          if (axis.length) next.axis = axis;
        }
        for (const key of ["group", "help"]) { const v = fields[key].value.trim(); if (v) next[key] = v; else delete next[key]; }
        if (when.value) {
          if (when.value !== initialWhen || values.value !== initialValues) next.visibleWhen = { property: when.value, ...parseConditions(values.value) };
        } else delete next.visibleWhen;
        const name = fields.name.value.trim();
        if (!name) throw new Error("Enter a name");
        const group = fields.group.value.trim();
        if (groups && group !== groups.name(p)) {
          if (!groups.canAssign(p, group)) throw new Error("Unlock the group before moving its properties");
          // The group condition belongs to the group: take the target group's one (or none).
          const peer = group && (effect?.customProperties || []).find(q => q !== p && groups.name(q) === group);
          const peerWhen = peer?.definition?.zoidiumPropertyGroup?.visibleWhen;
          definition.zoidiumPropertyGroup = { ...definition.zoidiumPropertyGroup, name: group };
          if (peerWhen) definition.zoidiumPropertyGroup.visibleWhen = clone(peerWhen);
          else delete definition.zoidiumPropertyGroup.visibleWhen;
        }
        collect();
        const renameWhen = drafts.map(rule => {
          if (!rule.property) throw new Error("Choose a property for each rename rule");
          if (!rule.name.trim()) throw new Error("Enter the name to show for each rename rule");
          return { property: rule.property, name: rule.name.trim(), ...parseConditions(rule.text, "Enter the values that rename this property") };
        });
        if (renameWhen.length) next.renameWhen = renameWhen;
        else delete next.renameWhen;
        if (Object.keys(next).length) definition.zoidiumShader = next;
        else delete definition.zoidiumShader;
        const message = warning(), parent = row.parentElement;
        closeSettings(); edit(p, { definition, name });
        if (message) {
          const currentRow = Array.from(parent?.children || []).find(child => child.pz_object === p);
          if (currentRow) settings(currentRow, p);
        }
      } catch (e) { error.classList.remove("zsp-settings-warning"); error.textContent = e.message; }
    };
    panel.append(title, body, error, actionsRow);
    panel.addEventListener("keydown", e => {
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") { e.preventDefault(); closeSettings(); }
      else if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); ok.click(); }
    });
    row.after(panel); openPanel = { row, p, panel }; fields.name.focus(); fields.name.select();
  }

  // Group Visible when for Shader+ property groups. The condition lives on
  // the group metadata of every member, so it is saved with the project,
  // survives JSON copy/paste, and undoes/redoes in one step through the
  // shared group history. Controllers are ungrouped properties of the same
  // effect, so a hidden group cannot hide its own controller.
  function groupSettings(row, p) {
    if (!groups) return;
    closeSettings();
    const group = groups.name(p);
    if (!group) return;
    const effect = effectOf(p), list = p.parent;
    const members = groups.members(list, group);
    if (!members.length) return;
    const current = groups.meta(members[0]).visibleWhen;
    const panel = doc.createElement("div"); panel.className = "zsp-settings"; panel.setAttribute("role", "group"); panel.setAttribute("aria-label", "Group settings");
    const indent = (parseInt(row.firstElementChild?.style?.paddingLeft, 10) || 0) + 15;
    const title = doc.createElement("div"); title.className = "zsp-settings-title"; title.style.paddingLeft = indent + "px"; title.textContent = "Group settings: " + group;
    const body = doc.createElement("div"); panel.append(title, body);
    const names = (effect?.customProperties || []).filter(q => !groups.name(q)).map(q => q.properties.name.get());
    if (current?.property && !names.includes(current.property)) names.push(current.property);
    const whenRow = doc.createElement("div"); whenRow.className = "zsp-settings-line"; whenRow.style.gridTemplateColumns = row.style.gridTemplateColumns;
    const whenName = doc.createElement("span"); whenName.textContent = "Visible when"; whenName.title = "Visible when"; whenName.style.paddingLeft = indent + "px";
    const whenCell = doc.createElement("div"); whenCell.className = "editbox";
    const when = doc.createElement("select"); when.className = "pz-inputbox";
    for (const [v, text] of [["", "Always"], ...names.map(n => [n, n])]) { const option = doc.createElement("option"); option.value = v; option.textContent = text; when.append(option); }
    when.value = current?.property || ""; if (when.selectedIndex < 0) when.selectedIndex = 0;
    when.setAttribute("aria-label", "Visible when"); whenCell.append(when); whenRow.append(whenName, whenCell); body.append(whenRow);
    const valuesRow = doc.createElement("div"); valuesRow.className = "zsp-settings-line"; valuesRow.style.gridTemplateColumns = row.style.gridTemplateColumns;
    const valuesName = doc.createElement("span"); valuesName.textContent = "Has value"; valuesName.title = "Has value"; valuesName.style.paddingLeft = indent + "px";
    const valuesCell = doc.createElement("div"); valuesCell.className = "editbox";
    const values = doc.createElement("input"); values.className = "pz-inputbox"; values.type = "text";
    values.value = formatConditions(current); values.placeholder = "e.g. > 5.5; 1..5; != 3";
    values.setAttribute("aria-label", "Has value"); valuesCell.append(values); valuesRow.append(valuesName, valuesCell); body.append(valuesRow);
    const initialWhen = when.value, initialValues = values.value;
    const syncWhen = () => { valuesRow.hidden = !when.value; };
    when.addEventListener("change", syncWhen); syncWhen();
    const error = doc.createElement("div"); error.className = "zsp-settings-error"; error.setAttribute("role", "status"); error.style.paddingLeft = indent + "px";
    function warning() {
      if (!when.value) return "";
      const controller = effect?.customProperties.find(q => q.properties.name.get() === when.value);
      try {
        const condition = when.value === initialWhen && values.value === initialValues ? current : parseConditions(values.value);
        return unreachable(condition, controller) ? "This condition cannot match the controller's choices. Use Show hidden to edit the group." : "";
      } catch (_error) { return ""; }
    }
    const showWarning = () => { error.textContent = warning(); error.classList.toggle("zsp-settings-warning", !!error.textContent); };
    when.addEventListener("change", showWarning); values.addEventListener("input", showWarning); showWarning();
    const actionsRow = doc.createElement("div"); actionsRow.className = "zsp-settings-actions";
    const cancel = doc.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel"; cancel.className = "zsp-settings-button";
    const ok = doc.createElement("button"); ok.type = "button"; ok.textContent = "Apply"; ok.className = "zsp-settings-button zsp-settings-primary";
    actionsRow.append(cancel, ok); panel.append(error, actionsRow);
    cancel.onclick = closeSettings;
    ok.onclick = () => {
      try {
        let next;
        if (when.value) {
          if (when.value === initialWhen && values.value === initialValues) { closeSettings(); return; }
          next = { property: when.value, ...parseConditions(values.value) };
        } else if (!current) { closeSettings(); return; }
        const changed = groups.edit(CM, list, state => {
          for (const member of members) {
            const record = state[list.indexOf(member)];
            record.meta = { ...record.meta };
            if (next) record.meta.visibleWhen = next;
            else delete record.meta.visibleWhen;
          }
        });
        void changed;
        // The shared group edit already refreshes the panel; visibility is
        // UI only and never touches uniforms or shader output.
        closeSettings();
      } catch (e) { error.classList.remove("zsp-settings-warning"); error.textContent = e.message; }
    };
    panel.addEventListener("keydown", e => {
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") { e.preventDefault(); closeSettings(); }
      else if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); ok.click(); }
    });
    row.after(panel); openPanel = { row, p, panel }; values.focus?.(); values.select?.();
  }

  function duplicate(view, p) {
    const address = p.getAddress(), data = clone(p);
    data.properties = { ...data.properties, name: uniqueName(p.properties.name.get()) };
    const command = { newParentAddress: address, newIdx: address.pop() + 1, baseType: p.parent.type, subType: p.type, data };
    CM.history.startOperation(); view.createObject(command); CM.history.finishOperation();
  }
  function remove(view, p) {
    if (openPanel?.p === p) closeSettings();
    const address = p.getAddress(), command = { oldParentAddress: address, oldIdx: address.pop() };
    CM.history.startOperation(); view.deleteObject(command); CM.history.finishOperation();
  }
  function actions(view, row, p) {
    return [
      { label: "Rename", action: () => { view.renameClick({ currentTarget: row, preventDefault() {} }); row.querySelector("input.rename")?.select(); } },
      { label: "Duplicate", action: () => duplicate(view, p) },
      { label: "Delete", action: () => remove(view, p) },
      { separator: true },
      ...(groups?.propertyMenu?.(view, row, p) || []),
      ...(groups && groups.name(p) ? [{ label: "Group settings…", action: () => groupSettings(row, p) }] : []),
      { label: "Property settings…", action: () => settings(row, p) },
    ];
  }
  patch(PZ.ui.edit.prototype, "generateListItem", original => function shaderPropertyRow(parent, p) {
    const row = original.apply(this, arguments), effect = effectOf(p);
    if (!effect || !this.options.showPropertyControls) return row;
    const view = this;
    rowViews.set(row, view);
    row.classList.add("zsp-property");
    rows.add(new WeakRef(row));
    // Native rename updates the label from properties.name. Keep that label
    // in sync with the first matching rename rule instead.
    if (typeof row.pz_renamed === "function" && p.properties?.name) {
      const native = row.pz_renamed;
      const update = () => {
        native();
        const frame = CM.playback ? CM.playback.currentFrame - p.frameOffset : 0;
        const label = Array.from(row.firstElementChild?.children || []).find(child => child.tagName === "SPAN");
        if (label) label.innerText = displayName(effectOf(p), p, p.definition.zoidiumShader || {}, frame);
      };
      try { p.properties.name.onChanged.unwatch(native); p.properties.name.onChanged.watch(update, true); }
      catch (_error) { row.pz_renamed = update; }
      row.pz_renamed = update;
    }
    row.oncontextmenu = event => { event.preventDefault(); event.stopPropagation(); context.ui.openMenu({ owner: row, x: event.clientX, y: event.clientY, items: actions(view, row, p) }); };
    sync(); return row;
  });
  patch(PZ.ui.edit.prototype, "generateItemCommands", original => function (row, list) {
    const result = original.apply(this, arguments);
    if (list instanceof PZ.objectList && list.parent instanceof PZ.effect.shader && list.parent.customProperties === list && !this.options.hideAllListItemButtons) {
      const button = this.generateButton("visible"), view = this;
      button.title = "Show hidden"; button.setAttribute("aria-label", "Show hidden properties");
      button.classList.add("zsp-show-hidden"); button.setAttribute("aria-pressed", String(!!showHidden.get(view)));
      button.onclick = event => {
        event.stopPropagation(); const value = !showHidden.get(view); showHidden.set(view, value);
        for (const ref of buttons) {
          const other = ref.deref(); if (!other) buttons.delete(ref);
          else if (other.view === view) other.button.setAttribute("aria-pressed", String(value));
        }
        sync();
      };
      // The button owns this record; the registry must not retain its view.
      button.zspVisibility = { view, button }; buttons.add(new WeakRef(button.zspVisibility));
      row.children[1].prepend(button);
    }
    return result;
  });
  if (win.ZoidiumUI?.registerMenuExtension) context.lifecycle.onDispose(win.ZoidiumUI.registerMenuExtension({ id: "shader-plus/settings", items(options) {
    const row = options?.owner?.closest?.("li"), p = row?.pz_object;
    return effectOf(p) && !options.items?.some(i => i.label === "Property settings…") ? [{ label: "Property settings…", action: () => settings(row, p) }] : [];
  } }));
  // A property row shows only when its own condition passes AND its group's
  // condition passes. A hidden group also hides its heading. The Show hidden
  // toggle reveals hidden groups as well as hidden properties.
  function groupMemberPasses(member, effect, frame) {
    const condition = groups.meta(member).visibleWhen;
    if (!condition) return true;
    const owner = effect.customProperties.find(item => item.properties.name.get() === condition.property);
    return !!owner && matchesController(condition, owner, owner.get(frame));
  }
  function findLabel(row) {
    let label = rowLabels.get(row);
    if (label && label.parentElement === row.firstElementChild) return label;
    const children = row.firstElementChild?.children;
    label = null;
    if (children) for (let i = 0; i < children.length; i++) {
      if (children[i].tagName === "SPAN") { label = children[i]; break; }
    }
    if (label) rowLabels.set(row, label);
    return label;
  }
  function sync() {
    if (openPanel && (!openPanel.row.isConnected || !effectOf(openPanel.p))) closeSettings();
    if (!rows.size) return;
    let lists = null, views = null, groupCache = null;
    for (const ref of rows) {
      const row = ref.deref();
      if (!row) { rows.delete(ref); continue; }
      if (!row.isConnected) { if (connectedRows.has(row)) rows.delete(ref); continue; }
      connectedRows.add(row);
      const p = row.pz_object, effect = effectOf(p);
      if (!effect) { rows.delete(ref); continue; }
      const frame = CM.playback.currentFrame - p.frameOffset;
      const meta = p.definition.zoidiumShader || {};
      if (meta.renameWhen?.length) {
        const shown = displayName(effect, p, meta, frame), label = findLabel(row);
        if (label && label.innerText !== shown) label.innerText = shown;
      }
      const when = meta.visibleWhen, controller = when && effect.customProperties.find(q => q.properties.name.get() === when.property);
      const own = !when || !!controller && matchesController(when, controller, controller.get(frame));
      const group = groups ? groups.name(p) : "";
      let groupOk = true;
      if (group) {
        if (!groupCache) groupCache = new Map();
        let perList = groupCache.get(p.parent);
        if (!perList) groupCache.set(p.parent, perList = new Map());
        if (perList.has(group)) groupOk = perList.get(group);
        else {
          groupOk = groups.members(p.parent, group).every(q => groupMemberPasses(q, effect, frame));
          perList.set(group, groupOk);
        }
      }
      const visible = own && groupOk;
      const reveal = !visible && !!showHidden.get(rowViews.get(row));
      const nextHidden = !visible && !reveal;
      if (row.hidden !== nextHidden) row.hidden = nextHidden;
      row.classList.toggle("zsp-hidden-property", reveal);
      if (group) {
        if (!lists) { lists = new Set(); views = new Map(); }
        lists.add(row.parentElement);
        if (!views.has(row.parentElement)) views.set(row.parentElement, rowViews.get(row));
      }
      if (row.nextElementSibling?.tagName === "UL" && p.definition.group && row.nextElementSibling.hidden !== nextHidden) {
        row.nextElementSibling.hidden = nextHidden;
      }
      if (meta.help && row.title !== meta.help) { row.title = meta.help; row.firstElementChild.title = meta.help; }
    }
    if (!lists) return;
    for (const parent of lists) {
      if (!parent) continue;
      for (const child of parent.children) {
        if (!child.classList?.contains("zpg-heading") || !child.zpg?.name) continue;
        const peers = groups.members(child.zpg.list, child.zpg.name), first = peers[0], owner = first && effectOf(first);
        const hidden = !owner || !peers.every(q => groupMemberPasses(q, owner, CM.playback.currentFrame - first.frameOffset));
        const reveal = hidden && !!showHidden.get(views.get(parent));
        const nextDisplay = !hidden || reveal ? "" : "none";
        if (child.style.display !== nextDisplay) child.style.display = nextDisplay;
      }
    }
  }
  const timer = win.setInterval(sync, 100);
  context.lifecycle.onDispose(() => {
    win.clearInterval(timer); closeSettings();
    for (const ref of rows) { const row = ref.deref(); if (!row) continue; row.hidden = false; row.classList.remove("zsp-hidden-property"); row.parentElement?.querySelectorAll(".zsp-settings").forEach(el => el.remove()); }
    for (const ref of buttons) ref.deref()?.button.remove();
    rows.clear(); buttons.clear();
  });
  // New keys created by the discrete editors use hold. Existing keys and
  // user-selected tweens keep their values, including history replay.
  for (const method of ["startEdit", "toggleKeyframe"]) patch(PZ.ui.properties.prototype, method, original => function discreteKey(p) {
    if (!["checkbox", "dropdown"].includes(kindOf(p))) return original.apply(this, arguments);
    const create = this.createKeyframe;
    this.createKeyframe = function (record) { return create.call(this, { ...record, data: { ...record.data, tween: 0 } }); };
    try { return original.apply(this, arguments); } finally { this.createKeyframe = create; }
  });
  return { settings, groupSettings, edit, effectOf, sync, resetCustom };
}
module.exports = { installEditor };
