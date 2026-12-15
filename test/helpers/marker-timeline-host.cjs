"use strict";
// The real CM3 timeline and editor history on a small fake DOM, with the
// marker group modules installed as the runtime loads them (before the editor).
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { FakeElement } = require("../fake-dom");
const { host, editorFor } = require("./editor-identity-host.cjs");
const root = path.resolve(__dirname, "../..");
const cache = process.env.ZOIDIUM_RESOURCE_DIR || path.join(root, ".zoidium-resources");
const skip = !["three.r91.min.js", "core-1.0.102.js", "ui-1.0.72.js"].every(file => fs.existsSync(path.join(cache, file))) &&
  "the CM3 resource cache is not staged";

function fakeDocument() {
  const doc = { addEventListener() {}, removeEventListener() {}, documentElement: {} };
  class Element extends FakeElement {
    constructor(tag) {
      super(tag); this.ownerDocument = doc; this.clientWidth = 800; this.scrollLeft = 0;
      const style = { setProperty() {} };
      Object.defineProperty(this, "style", { get: () => style, set(text) {
        for (const entry of String(text).split(";")) {
          const at = entry.indexOf(":");
          if (at > 0) style[entry.slice(0, at).trim().replace(/-(.)/g, (all, letter) => letter.toUpperCase())] = entry.slice(at + 1).trim();
        }
      } });
    }
    appendChild(child) { child.remove(); return super.appendChild(child); }
    insertBefore(child, before) { child.remove(); return super.insertBefore(child, before); }
    append(...nodes) { for (const node of nodes) this.appendChild(node); }
    focus() { doc.activeElement = this; }
    setAttributeNS(namespace, key, value) { this.setAttribute(key, value); }
    get nextElementSibling() { const all = this.parentElement?.children || []; return all[all.indexOf(this) + 1] || null; }
    get innerText() { return this._text; }
    set innerText(value) { this._text = String(value ?? ""); }
    getElementsByClassName(names) {
      const find = () => this.querySelectorAll("." + names.trim().split(/\s+/).join("."));
      return new Proxy([], { get: (_, key) => { const list = find(), value = list[key]; return typeof value === "function" ? value.bind(list) : value; } });
    }
    getElementsByTagName(tag) {
      const found = [], visit = node => { for (const child of node.children) { if (child.tagName === tag.toUpperCase()) found.push(child); visit(child); } };
      visit(this); return found;
    }
    // One pixel position per element is enough: the timeline sets left.
    getBoundingClientRect() { const left = parseFloat(this.style.left) || 0; return { left, right: left + 10, top: 0, bottom: 20, width: 10, height: 20 }; }
  }
  doc.createElement = tag => new Element(tag);
  doc.createElementNS = (namespace, tag) => new Element(tag);
  doc.head = new Element("head"); doc.body = new Element("body");
  doc.getElementById = id => doc.head.children.find(child => child.id === id) || null;
  return doc;
}

function load(context, name) {
  vm.runInContext(fs.readFileSync(path.join(root, "plugins/core", name), "utf8"), context, { filename: name });
}

function markerHost({ groups = true } = {}) {
  const context = host(), doc = fakeDocument(), notices = [], menus = [], extensions = [];
  Object.assign(context, { document: doc, NodeList: class {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  context.ZoidiumUI = {
    notify: detail => notices.push(detail),
    registerMenuExtension: extension => extensions.push(extension),
    openMenu(options) {
      const items = [...options.items];
      for (const extension of extensions) items.push(...extension.items({ ...options, items }));
      menus.push(items);
    },
  };
  if (groups) { load(context, "marker-groups.js"); load(context, "marker-groups-ui.js"); }
  const { PZ } = context;
  // CM3 defines this helper outside the three cached scripts.
  PZ.stringHash ||= text => text.length;
  PZ.ui.waveform.prototype.render = () => {};
  function open(data) {
    const project = new PZ.project();
    project.sequence.parent = project;
    project.sequence.properties.load(data?.properties);
    const editor = editorFor(PZ, project);
    Object.assign(editor.playback, { frameRate: 30, totalFrames: 600, speed: 0 });
    PZ.observable.defineObservableProp(editor, "sequence", "onSequenceChanged"); editor.sequence = project.sequence;
    const ops = new PZ.ui.properties(editor), markers = project.sequence.properties.markers;
    const run = work => { editor.history.startOperation(); work(); editor.history.finishOperation(); };
    const add = (...frames) => { for (const frame of frames) run(() => ops.toggleKeyframe(markers, frame)); };
    const at = frame => markers.getKeyframe(frame);
    const json = () => JSON.stringify(project.sequence.properties);
    function timeline() {
      const view = new PZ.ui.timeline(editor);
      view.el.classList.add("editorpanel"); view.el.pz_panel = view;
      const list = new PZ.objectList(); list.push(markers); view.keyframes.objects = list;
      const track = () => view.keyframes.container.children.find(child => child.pz_object === markers);
      view.update();
      return { view, track, labels: () => Array.from(view.markers, label => label.pz_marker.frame), row: () => Array.from(track().children, key => key.pz_object.frame) };
    }
    return { project, editor, ops, markers, run, add, at, json, timeline };
  }
  return { context, PZ, doc, notices, menus, open, api: PZ.zoidium?.markerGroups };
}
module.exports = { markerHost, skip };
