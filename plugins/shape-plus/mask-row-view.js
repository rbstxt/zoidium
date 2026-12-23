"use strict";
// One mask in the layer properties: a header row and, when expanded, one
// property row per setting, in the look of CM3's own property list. The view
// only reports edits; mask-panels.js applies them.
const { MODES } = require("./mask-model.js");
const { nativeIcon } = require("./editor-icons.js");

const MODE_LABELS = { add: "Add", subtract: "Subtract", intersect: "Intersect" };
// `scale` converts the stored value to the shown one.
const NUMBERS = [
  { key: "feather", label: "Feather", unit: "px", min: 0, max: 500, scale: 1, initial: 0 },
  { key: "opacity", label: "Opacity", unit: "%", min: 0, max: 100, scale: 100, initial: 1 },
  { key: "expansion", label: "Expansion", unit: "px", min: -128, max: 128, scale: 1, initial: 0 },
];

function make(document, tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function line(document, className, ...label) {
  const row = make(document, "div", "mask-line " + className);
  const name = make(document, "div", "mask-label"), value = make(document, "div", "mask-value");
  label.forEach(node => name.appendChild(node));
  row.appendChild(name);
  row.appendChild(value);
  return { row, value };
}

function iconButton(document, className, image, title, onClick) {
  const node = make(document, "button", "actionbutton " + className);
  node.type = "button";
  node.title = title;
  node.setAttribute("aria-label", title);
  node.appendChild(nativeIcon(image));
  node.addEventListener("click", event => {
    event.stopPropagation();
    onClick(node);
  });
  return node;
}

function select(document, className, title, options, value, disabled, onChange) {
  const node = make(document, "select", "pz-inputbox " + className);
  for (const [id, label] of options) {
    const option = make(document, "option", "", label);
    option.value = id;
    node.appendChild(option);
  }
  node.value = value;
  node.disabled = disabled;
  node.setAttribute("aria-label", title);
  node.addEventListener("change", () => onChange(node.value));
  return node;
}

// CM3's number control: drag to change, click or Tab to type.
function number(document, id, name, spec, stored, locked, callbacks) {
  const value = (stored ?? spec.initial) * spec.scale;
  const input = new window.PZ.ui.input({ min: spec.min, max: spec.max, readOnly: locked,
    decimals: Number.isInteger(+value.toFixed(6)) ? 0 : 2 });
  input.el.classList.add("mask-row-" + spec.key);
  input.el.setAttribute("aria-label", spec.label + " of " + name);
  // One pixel of drag is half a unit; the arrow keys step by one.
  input.editStart = () => {
    input.step = input.editing ? 1 : 50;
    callbacks.onNumberStart(input.el);
  };
  input.changed = () => callbacks.onNumber(id, spec.key, input.value / spec.scale);
  input.editFinish = () => callbacks.onNumberFinish(input.el);
  input.update(value);
  const { row, value: cell } = line(document, "mask-property", make(document, "span", "", spec.label));
  cell.appendChild(input.el);
  cell.appendChild(make(document, "span", "mask-unit", spec.unit));
  return row;
}

function nameControl(document, id, name, state, callbacks) {
  if (state.renaming) {
    const input = make(document, "input", "pz-inputbox mask-row-name-input");
    input.value = name;
    input.setAttribute("aria-label", "Name of " + name);
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      callbacks.onRename(id, value);
    };
    input.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.isComposing || !["Enter", "Escape"].includes(event.key)) return;
      // The name button takes the focus; Enter must not press it.
      event.preventDefault();
      finish(event.key === "Enter" ? input.value : name);
    });
    input.addEventListener("blur", () => finish(input.value));
    return input;
  }
  const button = make(document, "button", "mask-row-name", name);
  button.type = "button";
  button.title = name + "\nClick to edit in the preview, double-click to rename";
  button.setAttribute("aria-pressed", String(!!state.selected));
  button.addEventListener("click", event => callbacks.onActivate(id, event.shiftKey));
  button.addEventListener("dblclick", () => callbacks.onStartRename(id));
  button.addEventListener("keydown", event => { if (event.key === "F2") callbacks.onStartRename(id); });
  return button;
}

// state: { active, selected, expanded, renaming, keys, path }. `keys` are the path
// keyframe controls of this mask (createPathKeyControls), `path` its live property.
function renderMaskRow(document, mask, state, callbacks) {
  const { id } = mask, name = mask.properties.name || "Mask";
  const locked = !!(mask.locked || mask.properties.locked), enabled = Number(mask.properties.enabled ?? 1) !== 0;
  const root = make(document, "div", "mask-row-view" + (state.active ? " is-active" : "") +
    (state.selected ? " is-selected" : "") + (enabled ? "" : " is-disabled"));
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", name + (locked ? " (locked)" : ""));
  root.setAttribute("data-mask-id", id);

  const caret = make(document, "button", "collapse mask-row-expander" + (state.expanded ? "" : " collapsed"), "⯆");
  caret.type = "button";
  caret.setAttribute("aria-label", (state.expanded ? "Collapse " : "Expand ") + name);
  caret.setAttribute("aria-expanded", String(!!state.expanded));
  caret.addEventListener("click", () => callbacks.onToggleExpand(id));
  const color = make(document, "input", "mask-row-color");
  color.type = "color";
  color.value = mask.outlineColor || "#58a6ff";
  color.title = "Outline color in the preview";
  color.setAttribute("aria-label", "Outline color of " + name);
  color.disabled = locked;
  color.addEventListener("change", () => callbacks.onEdit(id, item => { item.outlineColor = color.value; }));

  const head = line(document, "mask-row-head", caret, color, nameControl(document, id, name, state, callbacks));
  head.row.addEventListener("contextmenu", event => {
    event.preventDefault();
    event.stopPropagation();
    callbacks.onMenu(id, { x: event.clientX, y: event.clientY });
  });
  const visible = iconButton(document, "mask-row-enable", "visible", (enabled ? "Disable " : "Enable ") + name,
    () => callbacks.onEdit(id, item => { item.properties.enabled = enabled ? 0 : 1; }));
  visible.setAttribute("aria-pressed", String(enabled));
  visible.disabled = locked;
  const more = iconButton(document, "mask-row-more", "ellipsis", "More actions for " + name,
    anchor => callbacks.onMenu(id, { anchor }));
  more.setAttribute("aria-haspopup", "menu");
  head.value.appendChild(visible);
  if (locked) head.value.appendChild(iconButton(document, "mask-row-lock", "lock", "Unlock " + name,
    () => callbacks.onToggleLock(id)));
  head.value.appendChild(more);
  if (!locked) head.value.appendChild(iconButton(document, "mask-row-delete", "remove", "Delete " + name,
    () => callbacks.onDelete(id)));
  root.appendChild(head.row);
  if (!state.expanded) return root;

  const path = line(document, "mask-property", state.keys.animation, make(document, "span", "", "Path"));
  state.keys.element.classList.add("zoidium-path-keys-row");
  // Graph Editor treats this row like a native property row.
  path.row.classList.add("zoidium-property-row");
  path.row.pz_object = state.path;
  path.value.appendChild(state.keys.element);
  path.value.appendChild(make(document, "span", "mask-unit", mask.vertexIds.length + " vertices"));
  root.appendChild(path.row);

  const mode = line(document, "mask-property", make(document, "span", "", "Mode"));
  mode.value.appendChild(select(document, "mask-row-mode", "Mode of " + name,
    MODES.map(value => [value, MODE_LABELS[value]]), mask.mode, locked,
    value => callbacks.onEdit(id, item => { item.mode = value; })));
  root.appendChild(mode.row);

  const invert = line(document, "mask-property", make(document, "span", "", "Invert"));
  invert.value.appendChild(select(document, "mask-row-invert", "Invert " + name,
    [["0", "off"], ["1", "on"]], mask.invert ? "1" : "0", locked,
    value => callbacks.onEdit(id, item => { item.invert = Number(value); })));
  root.appendChild(invert.row);

  for (const spec of NUMBERS) root.appendChild(number(document, id, name, spec, mask[spec.key], locked, callbacks));
  return root;
}

module.exports = { NUMBERS, renderMaskRow };
