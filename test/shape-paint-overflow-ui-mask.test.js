"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { FakeElement } = require("./fake-dom.js");
const { triangulate } = require("../plugins/shape-plus/text-fill.js");
const { colorAtPoint } = require("../plugins/shape-plus/paint.js");
const paintShader = require("../plugins/shape-plus/paint-shader.js");
const { openSettings } = require("../plugins/shape-plus/group-property-settings.js");
const { KINDS_IN_ORDER, definitionFor } = require("../plugins/shape-plus/group-properties.js");

test("overflow fills preserve per-glyph groups instead of interleaving their triangles", () => {
  const contours = [];
  const groups = [];
  const groupA = { id: "a" }, groupB = { id: "b" };
  const rectangle = (x, group) => {
    contours.push([[x, 0], [x + 0.5, 0], [x + 0.5, 1], [x, 1]]);
    groups.push(group);
  };
  for (let i = 0; i < 1025; i++) {
    rectangle(5000 + i * 2, groupA);
    if (i < 1024) rectangle(i * 2, groupB);
  }
  const grouped = triangulate(contours, "nonzero", groups);
  assert.equal(grouped.length, 2049 * 2 * 9);
  assert.equal(triangulate(contours, "nonzero", groups).length, grouped.length);
  let sawGroupB = false;
  for (let i = 0; i < grouped.length; i += 9) {
    const x = grouped[i];
    if (x < 4000) sawGroupB = true;
    else assert.equal(sawGroupB, false, "group A triangles stay before group B triangles");
  }
});

test("overflow triangulation keeps components separate and enforces its bounds", () => {
  const square = (x, y) => [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
  const calls = [];
  const sweep = (contours, rule, groups, budget) => {
    calls.push({ contours, rule });
    budget.pair();
    budget.slab(1);
    return [contours.length, 2, 3];
  };
  const { triangulate: direct } = require("../plugins/shape-plus/fill-overflow.js");
  const result = direct([square(0, 0), square(10, 0), square(0.5, 0.5), [[0, 0]]], "even-odd", sweep);
  assert.deepEqual(result, [2, 2, 3, 1, 2, 3]);
  assert.deepEqual(calls.map(call => call.contours.length).sort(), [1, 2]);
  assert.ok(calls.every(call => call.rule === "even-odd"));
  assert.throws(() => direct([Array.from({ length: 131073 }, (_, i) => [i, 0])], "nonzero", sweep), /vertex budget exceeded/);
  assert.throws(() => direct([Array.from({ length: 65540 }, (_, i) => [Math.cos(i), Math.sin(i)])], "nonzero", sweep), /edge budget exceeded/);
  assert.throws(() => direct([[[NaN, 0], [1, 1], [0, 1]]], "nonzero", sweep), /nonfinite polygon/);
});

function shaderColor(THREE, command, point) {
  const uniforms = paintShader.uniforms(THREE, command);
  const matrix = uniforms.paintInverse.value.rows;
  const local = [
    matrix[0] * point[0] + matrix[1] * point[1] + matrix[2],
    matrix[3] * point[0] + matrix[4] * point[1] + matrix[5],
  ];
  const start = [uniforms.startPoint.value.x, uniforms.startPoint.value.y];
  const end = [uniforms.endPoint.value.x, uniforms.endPoint.value.y];
  const axis = [end[0] - start[0], end[1] - start[1]];
  const radius = Math.max(Math.hypot(axis[0], axis[1]), 1e-6);
  let t = ((local[0] - start[0]) * axis[0] + (local[1] - start[1]) * axis[1]) / Math.max(axis[0] ** 2 + axis[1] ** 2, 1e-6);
  if (uniforms.radial.value > 0.5) {
    const highlight = [uniforms.highlight.value.x, uniforms.highlight.value.y];
    const d = [(local[0] - start[0]) / radius - highlight[0], (local[1] - start[1]) / radius - highlight[1]];
    const a = d[0] * d[0] + d[1] * d[1];
    const b = highlight[0] * d[0] + highlight[1] * d[1];
    t = a > 1e-8 ? a / Math.max(-b + Math.sqrt(Math.max(0, b * b + a * (1 - (highlight[0] ** 2 + highlight[1] ** 2)))), 1e-6) : 0;
  }
  const stops = uniforms.stopColors.value.map(vector => [vector.x, vector.y, vector.z, vector.w]);
  const positions = uniforms.stopPositions.value;
  let color = stops[0].slice();
  for (let i = 1; i < 16; i++) {
    if (i >= uniforms.stopCount.value) break;
    const f = Math.max(0, Math.min(1, (t - positions[i - 1]) / Math.max(positions[i] - positions[i - 1], 1e-6)));
    color = color.map((value, channel) => value + (stops[i][channel] - value) * f);
  }
  return color.map(value => value * uniforms.opacity.value);
}

function paintThree() {
  class Vector2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } }
  class Vector4 { constructor(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; } }
  class Matrix3 {
    constructor() { this.rows = [1, 0, 0, 0, 1, 0, 0, 0, 1]; }
    set(a, b, c, d, e, f, g, h, i) { this.rows = [a, b, c, d, e, f, g, h, i]; }
  }
  return { Matrix3, Vector2, Vector4 };
}

test("paint shader uniforms match the planar gradient oracle for linear and radial fills", () => {
  const THREE = paintThree();
  let seed = 123456;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let iteration = 0; iteration < 80; iteration++) {
    const angle = random() * 5 - 2.5, scale = 0.4 + random() * 1.8;
    const matrix = [Math.cos(angle) * scale, Math.sin(angle) * scale, -Math.sin(angle) * scale, Math.cos(angle) * scale, random() * 120 - 60, random() * 120 - 60];
    const count = 2 + Math.floor(random() * 15);
    const stops = Array.from({ length: count }, () => [random(), [random(), random(), random(), random()]]).sort((a, b) => a[0] - b[0]);
    const gradient = {
      type: iteration % 2 ? "radial" : "linear",
      start: [random() * 160 - 80, random() * 160 - 80],
      end: [random() * 160 - 80, random() * 160 - 80],
      highlightLength: random() * 240 - 120,
      highlightAngle: random() * 5 - 2.5,
      stops,
      matrix,
    };
    const command = { gradient, opacity: 0.6 + random() * 0.4 };
    const uniforms = paintShader.uniforms(THREE, command);
    assert.equal(uniforms.stopCount.value, count);
    assert.equal(uniforms.stopPositions.value.length, 16);
    assert.equal(uniforms.stopColors.value.length, 16);
    assert.equal(uniforms.stopPositions.value[15], stops.at(-1)[0]);
    assert.deepEqual(Array.from({ length: 4 }, (_, i) => [uniforms.stopColors.value[15].x, uniforms.stopColors.value[15].y, uniforms.stopColors.value[15].z, uniforms.stopColors.value[15].w][i]),
      [stops.at(-1)[1][0] * stops.at(-1)[1][3], stops.at(-1)[1][1] * stops.at(-1)[1][3], stops.at(-1)[1][2] * stops.at(-1)[1][3], stops.at(-1)[1][3]]);
    assert.equal(uniforms.radial.value, gradient.type === "radial" ? 1 : 0);
    assert.equal(uniforms.opacity.value, command.opacity);
    const h = Math.max(-0.99, Math.min(0.99, gradient.highlightLength / 100));
    const expectedAngle = Math.atan2(gradient.end[1] - gradient.start[1], gradient.end[0] - gradient.start[0]) + gradient.highlightAngle;
    assert.ok(Math.abs(uniforms.highlight.value.x - h * Math.cos(expectedAngle)) < 1e-12);
    assert.ok(Math.abs(uniforms.highlight.value.y - h * Math.sin(expectedAngle)) < 1e-12);
    for (let sample = 0; sample < 6; sample++) {
      const local = [random() * 160 - 80, random() * 160 - 80];
      const point = [matrix[0] * local[0] + matrix[2] * local[1] + matrix[4], matrix[1] * local[0] + matrix[3] * local[1] + matrix[5]];
      const oracle = colorAtPoint(gradient, point);
      const shader = shaderColor(THREE, command, point);
      for (let channel = 0; channel < 4; channel++) {
        assert.ok(Math.abs(shader[channel] - oracle[channel] * command.opacity) < 1e-6, "channel " + channel);
      }
    }
  }
  assert.match(paintShader.fragmentShader, /uniform float stopPositions\[16\]/);
  assert.match(paintShader.fragmentShader, /gl_FragColor=c\*opacity/);
});

const doc = {};
class Element extends FakeElement {
  constructor(tag) {
    super(tag);
    this.ownerDocument = doc;
  }
  get value() { return this._value ?? ""; }
  set value(value) { this._value = value == null ? "" : String(value); }
  get nextElementSibling() {
    const siblings = this.parentElement?.children || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
  prepend(node) { node.remove(); this.insertBefore(node, this.firstChild); }
  before(node) {
    if (node.parentElement) node.remove();
    const parent = this.parentElement, index = parent.children.indexOf(this);
    node.parentElement = parent;
    parent.children.splice(index, 0, node);
  }
  replaceChildren(...nodes) { this.textContent = ""; nodes.forEach(node => this.appendChild(node)); }
  focus() {}
  select() {}
}
doc.createElement = tag => new Element(tag);
doc.head = new Element("head");
doc.body = new Element("body");
doc.createTextNode = text => ({ textContent: String(text) });

function all(root, predicate, result = []) {
  if (predicate(root)) result.push(root);
  for (const child of root.children) all(child, predicate, result);
  return result;
}
const byLabel = (root, label) => all(root, node => node.getAttribute("aria-label") === label)[0];
const byText = (root, text) => all(root, node => node.textContent === text)[0];

test("group property settings create and edit every property kind", () => {
  const group = { groupProperties: [] };
  for (const kind of KINDS_IN_ORDER) {
    const row = new Element("li"), first = new Element("div");
    first.style.paddingLeft = "12px";
    row.append(first, new Element("div"));
    const ul = new Element("ul");
    ul.append(row);
    let applied = null, closed = 0;
    const panel = openSettings(row, group, undefined, (definition, name) => { applied = { definition, name }; }, () => { closed++; });
    assert.equal(panel.parentElement, ul);
    assert.equal(panel.getAttribute("aria-label"), "Add group property");
    byLabel(panel, "Name").value = "Value " + kind;
    const kindSelect = byLabel(panel, "Kind");
    kindSelect.value = kind;
    kindSelect.onchange();
    if (kind === "slider") {
      byLabel(panel, "Minimum").value = "1";
      byLabel(panel, "Maximum").value = "5";
      byLabel(panel, "Step").value = "0.5";
      byLabel(panel, "Default").value = "2";
    } else if (kind === "angle") {
      byLabel(panel, "Default (°)").value = "90";
    } else if (kind === "checkbox") {
      byLabel(panel, "Display").value = "checkbox";
    } else if (kind === "dropdown") {
      const options = byLabel(panel, "Options");
      options.value = "Red\nGreen";
      options.oninput();
      byLabel(panel, "Default").value = "1";
    } else if (kind === "point") {
      byLabel(panel, "Default X").value = "0.25";
      byLabel(panel, "Default Y").value = "0.75";
    } else if (kind === "color4") {
      for (const [axis, value] of [["R", 0.1], ["G", 0.2], ["B", 0.3], ["A", 0.4]]) byLabel(panel, "Default " + axis).value = String(value);
    }
    byText(panel, "Add").onclick();
    assert.equal(closed, 1);
    assert.ok(applied);
    assert.equal(applied.name, "Value " + kind);
    assert.equal(applied.definition.zoidiumShader.kind, kind);
    assert.match(applied.definition.zoidiumShapeGroup.id, /^p[a-z0-9-]{1,64}$/i);
    if (kind === "slider") assert.deepEqual([applied.definition.min, applied.definition.max, applied.definition.step, applied.definition.value], [1, 5, 0.5, 2]);
    if (kind === "angle") assert.ok(Math.abs(applied.definition.value - Math.PI / 2) < 1e-12);
    if (kind === "checkbox") assert.equal(applied.definition.zoidiumShader.display, "checkbox");
    if (kind === "dropdown") assert.deepEqual(applied.definition.zoidiumShader.items, ["Red", "Green"]);
    if (kind === "point") assert.deepEqual(applied.definition.objects.map(axis => axis.value), [0.25, 0.75]);
    if (kind === "color4") assert.deepEqual(applied.definition.objects.map(axis => axis.value), [0.1, 0.2, 0.3, 0.4]);
  }
});

test("group property settings edit metadata and validate inputs", () => {
  const definition = definitionFor("slider", "ptravel");
  definition.zoidiumShapeGroup = { id: "ptravel", group: "Motion", help: "Distance", visibleWhen: { property: "p2", values: [1] } };
  const property = { definition, properties: { name: { get: () => "Travel" } } };
  const controllerDefinition = definitionFor("checkbox", "p2");
  controllerDefinition.zoidiumShapeGroup = { id: "p2" };
  const controller = { definition: controllerDefinition, properties: { name: { get: () => "Active" } } };
  const records = [property, controller];
  Object.defineProperty(records, "p2", { value: controller });
  Object.defineProperty(records, "ptravel", { value: property });
  const group = { groupProperties: records };
  const row = new Element("li"), first = new Element("div");
  first.style.paddingLeft = "8px";
  row.append(first, new Element("div"));
  const ul = new Element("ul");
  ul.append(row);
  let applied = null;
  const panel = openSettings(row, group, property, (next, name) => { applied = { next, name }; }, () => {});
  assert.equal(panel.getAttribute("aria-label"), "Property settings");
  assert.equal(byLabel(panel, "Group").value, "Motion");
  assert.equal(byLabel(panel, "Tooltip").value, "Distance");
  assert.equal(byLabel(panel, "Visible when").value, "p2");
  assert.equal(byLabel(panel, "Has value").value, "1");
  assert.equal(byLabel(panel, "Has value").closest(".zsp-settings-line").hidden, false);
  byLabel(panel, "Visible when").value = "";
  byLabel(panel, "Visible when").onchange();
  assert.equal(byLabel(panel, "Has value").closest(".zsp-settings-line").hidden, true);
  byLabel(panel, "Visible when").value = "p2";
  byLabel(panel, "Visible when").onchange();
  assert.equal(byLabel(panel, "Has value").closest(".zsp-settings-line").hidden, false);
  byLabel(panel, "Has value").value = "> 2";
  const kind = byLabel(panel, "Kind");
  kind.value = "dropdown";
  kind.onchange();
  byLabel(panel, "Options").value = "Off\nOn";
  byLabel(panel, "Options").oninput();
  byText(panel, "Apply").onclick();
  assert.ok(applied);
  assert.equal(applied.next.zoidiumShader.kind, "dropdown");
  assert.deepEqual(applied.next.zoidiumShader.items, ["Off", "On"]);
  assert.deepEqual(applied.next.zoidiumShapeGroup, {
    id: "ptravel", group: "Motion", help: "Distance", visibleWhen: { property: "p2", values: [], conditions: [{ op: ">", value: 2 }] },
  });

  let failed = null;
  const badPanel = openSettings(row, group, property, (next, name) => { failed = { next, name }; }, () => {});
  byLabel(badPanel, "Name").value = " ";
  byText(badPanel, "Apply").onclick();
  assert.equal(failed, null);
  assert.equal(all(badPanel, node => node.classList.contains("zsp-settings-error"))[0].textContent, "Enter a name");

  const invalidPanel = openSettings(row, group, property, () => { throw Error("must not save"); }, () => {});
  byLabel(invalidPanel, "Has value").value = "> not-a-number";
  byText(invalidPanel, "Apply").onclick();
  assert.match(all(invalidPanel, node => node.classList.contains("zsp-settings-error"))[0].textContent, /Use a number after/);
});

function uiList(rows) {
  return {
    pz_object: null,
    children: rows,
    append(row) { this.children.push(row); row.parentElement = this; },
    removeChild(child) {
      this.children = this.children.filter(entry => entry !== child);
      child.parentElement = null;
      return child;
    },
  };
}

function groupUiFixture() {
  class PropertyList {
    constructor(parent) { this.parent = parent; }
    get parentObject() { return this.parent instanceof PropertyList ? this.parent.parentObject : this.parent; }
  }
  class Property {
    constructor(definition) {
      this.definition = definition;
      this.properties = { name: { get: () => definition.name } };
      this.frameOffset = 0;
    }
    get() { return this.definition.value; }
  }
  class Content {
    constructor() {
      this.kind = "group";
      this.id = "group";
      this.properties = new PropertyList(this);
      this.groupProperties = new PropertyList(this.properties);
    }
  }
  const PZ = { property: { type: { NUMBER: 0, VECTOR4: 3 } }, ui: { controls: {} } };
  PZ.property = Object.assign(Property, { type: { NUMBER: 0, VECTOR4: 3 } });
  const group = new Content();
  const make = (id, name, metadata, kind = "slider") => {
    const property = new PZ.property({
      name, value: kind === "slider" ? 0 : 0, custom: true, dynamic: true, type: 0,
      zoidiumShader: { kind }, zoidiumShapeGroup: { id, ...metadata },
    });
    property.parent = group.groupProperties;
    group.groupProperties[id] = property;
    return property;
  };
  const controller = make("p1", "Level", {});
  const travel = make("p2", "Travel", { group: "Motion", visibleWhen: { property: "p1", values: [1] } });
  const mix = make("p3", "Mix", { group: "Motion", help: "Mix hint" });
  const scales = make("p4", "Scale", { group: "Size" });
  const disposers = [];
  const registrations = [];
  const menus = [];
  const context = {
    PZ, document: doc, lifecycle: { onDispose(fn) { disposers.push(fn); } },
    editor: {}, getAsset: () => "/* controls */",
    apis: { propertyControls: { register(id, spec) { registrations.push([id, spec]); return () => {}; } } },
    ui: { openMenu(options) { menus.push(options); return { close() {}, isOpen: () => false }; }, notify() {} },
  };
  const ui = require("../plugins/shape-plus/group-property-ui.js").install(context, class Layer {}, Content);
  const list = uiList([]);
  list.pz_object = group.properties;
  const rowFor = property => {
    const row = new Element("li"), first = new Element("div"), commands = new Element("div");
    first.style.paddingLeft = "16px";
    row.pz_object = property;
    row.append(first, commands);
    return row;
  };
  const groupRow = new Element("li");
  groupRow.append(new Element("div"), new Element("div"));
  groupRow.pz_object = group;
  const rows = [rowFor(controller), rowFor(travel), rowFor(mix), rowFor(scales)];
  for (const row of rows) list.append(row);
  const view = { editor: null, generateButton(icon) { const button = new Element("button"); button.dataset.icon = icon; return button; } };
  ui.decorate(view, groupRow, group);
  for (const row of rows) ui.decorate(view, row, row.pz_object);
  return { ui, context, PZ, Content, group, controller, travel, mix, scales, list, rows, groupRow, view, menus, disposers, registrations };
}

test("group property UI groups headings, visibility rules, reveal toggles and metadata changes", () => {
  const h = groupUiFixture();
  const { ui, list, rows, groupRow, controller, travel, mix, scales, view } = h;
  assert.ok(h.registrations.some(([id]) => id === "shape-plus/group-slider"));
  assert.ok(h.registrations.some(([id]) => id === "shape-plus/group-checkbox"));
  const groupButtons = groupRow.children[1].children;
  assert.equal(groupButtons.length, 2);
  const addButton = groupButtons.find(button => button.title === "Add group property");
  const showButton = groupButtons.find(button => button.title === "Show hidden group properties");
  assert.equal(addButton.title, "Add group property");
  assert.equal(showButton.title, "Show hidden group properties");
  assert.equal(showButton.hidden, true);
  assert.equal(rows[0].title, "");
  assert.equal(rows[1].title, "");
  assert.equal(rows[2].title, "Mix hint");
  assert.equal(rows[2].firstElementChild.title, "Mix hint");

  ui.update(list, 0);
  const headings = () => list.children.filter(child => child.classList.contains("shape-plus-group-heading"));
  assert.deepEqual(headings().map(heading => heading.textContent), ["Motion", "Size"]);
  assert.ok(headings().every(heading => heading.hidden === false));
  assert.equal(showButton.hidden, false, "visibleWhen makes the reveal button available");
  assert.equal(rows[0].hidden, false);
  assert.equal(rows[1].hidden, true, "controller value 0 hides the dependent property");
  assert.equal(rows[2].hidden, false);
  assert.equal(rows[3].hidden, false);

  controller.definition.value = 1;
  ui.update(list, 0);
  assert.equal(rows[1].hidden, false);
  assert.equal(rows[1].classList.contains("zsp-hidden-property"), false);

  controller.definition.value = 0;
  ui.update(list, 0);
  assert.equal(rows[1].hidden, true);
  assert.equal(showButton.hidden, false);
  showButton.onclick({ stopPropagation() {} });
  assert.equal(showButton.getAttribute("aria-pressed"), "true");
  ui.update(list, 0);
  assert.equal(rows[1].hidden, false);
  assert.equal(rows[1].classList.contains("zsp-hidden-property"), true);
  showButton.onclick({ stopPropagation() {} });
  assert.equal(showButton.getAttribute("aria-pressed"), "false");
  ui.update(list, 0);
  assert.equal(rows[1].hidden, true);

  // A metadata edit in place updates the same heading and hides it when ungrouped.
  travel.definition.zoidiumShapeGroup.group = "Timing";
  ui.update(list, 0);
  assert.deepEqual(headings().map(heading => heading.textContent), ["Timing", "Motion", "Size"]);
  mix.definition.zoidiumShapeGroup.group = "Other";
  ui.update(list, 0);
  assert.deepEqual(headings().map(heading => heading.textContent), ["Timing", "Other", "Size"]);
  travel.definition.zoidiumShapeGroup.group = undefined;
  travel.definition.zoidiumShapeGroup.visibleWhen = undefined;
  ui.update(list, 0);
  assert.equal(rows[1].hidden, false);
  assert.deepEqual(headings().filter(heading => !heading.hidden).map(heading => heading.textContent), ["Other", "Size"]);
  assert.equal(showButton.hidden, true, "no visibleWhen remains");

  // Removing the row removes its heading and closes an active panel.
  ui.update(list, 0);
  const timingHeading = headings()[0];
  ui.unload(rows[1]);
  rows[1].remove();
  ui.update(list, 0);
  assert.equal(list.children.includes(timingHeading), false);
  assert.deepEqual(headings().map(heading => heading.textContent), ["Other", "Size"]);

  // Context menu exposes property actions for group properties only.
  rows[0].oncontextmenu({ preventDefault() {}, stopPropagation() {}, clientX: 3, clientY: 4 });
  assert.equal(h.menus.length, 1);
  assert.deepEqual(h.menus[0].items.slice(0, 2).map(item => item.label), ["Property settings…", "Move up"]);
  assert.equal(h.menus[0].items[1].disabled, true);
  const groupMenus = h.menus.length;
  rows[3].oncontextmenu({ preventDefault() {}, stopPropagation() {}, clientX: 3, clientY: 4 });
  assert.equal(h.menus.length, groupMenus + 1);
  for (const dispose of h.disposers.reverse()) dispose();
});

test("mask overlay clip probing validates layer type, timing, sequence, lock and transform", () => {
  const { maskableLayer, maskClip } = require("../plugins/shape-plus/mask-overlay.js");
  class Sequence {}
  class BaseLayer {
    constructor() {
      this.sequence = null;
      this.properties = {
        position: { get: () => [10, 20] },
        scale: { get: () => [1, 1] },
        rotation: { get: () => 0 },
      };
    }
    tryGetParentOfType(type) { return this.sequence instanceof type ? this.sequence : null; }
  }
  const PZ = {
    sequence: Sequence,
    clip: class Clip {},
    layer: BaseLayer,
  };
  PZ.layer.scene = class extends BaseLayer {};
  PZ.layer.adjustment = class extends BaseLayer {};
  const sequence = new Sequence();
  const scene = new PZ.layer.scene();
  scene.sequence = sequence;
  const adjustment = new PZ.layer.adjustment();
  adjustment.sequence = sequence;
  const image = new BaseLayer();
  image.sequence = sequence;
  assert.equal(maskableLayer(PZ, scene), true);
  assert.equal(maskableLayer(PZ, adjustment), true);
  assert.equal(maskableLayer(PZ, image), false);
  assert.equal(maskableLayer(PZ, null), false);

  const editor = { sequence, playback: { currentFrame: 15 } };
  const viewport = { enabled: true, renderMode: false, objects: [{ object: scene, start: 10, length: 20, offset: 3, tryGetParentOfType: type => type === PZ.sequence ? sequence : null }] };
  assert.deepEqual(maskClip(editor, viewport, PZ), { layer: scene, frame: 8 });
  assert.equal(maskClip({ ...editor, playback: { currentFrame: 9 } }, viewport, PZ), null, "before clip start");
  assert.equal(maskClip({ ...editor, playback: { currentFrame: 30 } }, viewport, PZ), null, "at clip end");
  assert.equal(maskClip(editor, { ...viewport, enabled: false }, PZ), null);
  assert.equal(maskClip(editor, { ...viewport, objects: [] }, PZ), null);
  assert.equal(maskClip(editor, { ...viewport, objects: [viewport.objects[0], viewport.objects[0]] }, PZ), null);
  assert.equal(maskClip(editor, { ...viewport, renderMode: true, camera: { isPerspectiveCamera: true } }, PZ), null);
  assert.equal(maskClip(editor, { ...viewport, objects: [{ ...viewport.objects[0], object: image }] }, PZ), null);

  const otherSequence = new Sequence();
  const foreign = new PZ.layer.scene();
  foreign.sequence = otherSequence;
  assert.equal(maskClip(editor, { ...viewport, objects: [{ ...viewport.objects[0], object: foreign, tryGetParentOfType: type => type === PZ.sequence ? otherSequence : null }] }, PZ), null);

  scene.properties.scale = { get: () => [0, 1] };
  assert.equal(maskClip(editor, viewport, PZ), null, "singular layer transform");
  scene.properties.scale = { get: () => [1, 1] };

  const previous = globalThis.ZoidiumTrackSwitches;
  globalThis.ZoidiumTrackSwitches = { isLocked: layer => layer === scene };
  try {
    assert.equal(maskClip(editor, viewport, PZ), null, "locked track");
  } finally {
    if (previous === undefined) delete globalThis.ZoidiumTrackSwitches;
    else globalThis.ZoidiumTrackSwitches = previous;
  }

  assert.deepEqual(maskClip(editor, { ...viewport, objects: [scene] }, PZ), { layer: scene, frame: 15 });
});
