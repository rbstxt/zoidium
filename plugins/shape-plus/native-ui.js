"use strict";
// Only the existing Objects split needs different filters. Lists keep their
// Content type, factory, addresses and saved contents fields.
function connectObjectsPanel(PZ, top, bottom, Content, onDispose) {
  const isContents = child => child instanceof PZ.objectList && child.type === Content;
  for (const [panel, include] of [[top, true], [bottom, false]]) {
    const original = panel.options.childFilter;
    const replacement = child => isContents(child) ? include : original(child);
    panel.options.childFilter = replacement;
    onDispose(() => {
      if (panel.options.childFilter === replacement) panel.options.childFilter = original;
      panel.objectsChanged();
    });
    panel.objectsChanged();
  }
  return { top, bottom };
}
function findObjectsPanel(PZ, editor, document) {
  const selection = editor?.mainViewport?.options.helper3dObjects;
  const panels = Array.from(document.querySelectorAll(".editorpanel"), el => el.pz_panel);
  const top = panels.find(panel => panel instanceof PZ.ui.edit && panel.selection === selection);
  const bottom = top && panels.find(panel => panel instanceof PZ.ui.edit && panel.objects === top.selection);
  return top && bottom ? { top, bottom } : null;
}
// The native "+" list appends at the end of the Contents list, below any
// paint, so a new path would draw nothing. Route it through planAdd instead:
// geometry gets its own group and fill, paints go below the paths they draw.
function createAddRouting(PZ, Layer, Content) {
  const layerOf = object => {
    for (let node = object, depth = 0; node && depth < 64; depth++, node = node.parent ? node.parentObject : null)
      if (node instanceof Layer) return node;
    return null;
  };
  function select(panel, id) {
    const row = Array.from(panel.list.querySelectorAll("li")).find(li => li.pz_object instanceof Content && li.pz_object.id === id);
    if (!row) return;
    panel.deselectItems();
    row.classList.add("selected");
    panel.selectItems();
    row.scrollIntoViewIfNeeded?.(false);
  }
  return function addTo(panel, list, kind, container) {
    const owner = list.parentObject, layer = owner instanceof Layer ? owner : owner instanceof Content ? layerOf(owner) : null;
    if (!layer) return false;
    const { clone, validate } = require("./model.js");
    const { replaceContents } = require("./editor-model.js");
    const { createGesture } = require("./editor-history.js");
    const { planAdd } = require("./contents-ops.js");
    const editor = panel.editor, project = editor.project, address = layer.getAddress();
    const resolve = () => {
      try { return project.addressLookup(address); } catch (_error) { return null; }
    };
    const read = () => resolve() instanceof Layer ? clone(resolve().contents) : null;
    const write = data => {
      const target = resolve();
      if (target instanceof Layer) replaceContents(target, data, Content);
    };
    const selected = Array.from(panel.selection).filter(item => item instanceof Content && layerOf(item) === layer).map(item => item.id);
    let plan = null;
    try {
      createGesture(editor.history, read, write).run(() => {
        const contents = read();
        plan = planAdd(contents, kind, { nextId: () => "sp-" + crypto.randomUUID(), selected, groupId: owner instanceof Content ? owner.id : null });
        validate(contents);
        write(contents);
      });
    } catch (error) {
      plan = null;
      console.error("Shape+ could not add the item:", error);
    }
    container.firstElementChild?.click();
    if (plan) select(panel, plan.select);
    return true;
  };
}
function install(PZ, Layer, Content, onDispose, groupProperties) {
  function patch(target, key, wrap) {
    const original = target[key], replacement = wrap(original);
    target[key] = replacement;
    onDispose(() => { if (target[key] === replacement) target[key] = original; });
  }
  const proto = PZ.ui.edit.prototype;
  // CM3 fixes the label column of a property panel in pixels when the panel
  // first opens, so a narrower sidebar cuts off every value. Use half the
  // panel until the user drags the divider.
  function halfColumn(panel) {
    if (panel.options.columnLayout !== 0 || panel.columnTemplate !== panel.options.defaultColumnWidth + " auto") return;
    panel.options.defaultColumnWidth = panel.columnAdjust.style.left = "50%";
    panel.setColumnTemplate("50% auto");
  }
  patch(proto, "resize", original => function () {
    const fresh = !this.columnTemplate;
    original.apply(this, arguments);
    if (fresh) halfColumn(this);
  });
  for (const el of document.querySelectorAll(".editorpanel")) if (el.pz_panel instanceof PZ.ui.edit) halfColumn(el.pz_panel);
  const watched = new Map();
  const focus = require("./native-focus.js").createFocus(PZ, Content);
  function watchFocus(panel) {
    if (!panel.options.keyframePanel || watched.has(panel)) return;
    const refresh = () => {
      if (panel.enabled) focus.refresh(panel);
    };
    panel.onEnabledChanged.watch(refresh); watched.set(panel, refresh);
  }
  onDispose(() => { for (const [panel, refresh] of watched) panel.onEnabledChanged.unwatch(refresh); watched.clear(); });
  const panels = findObjectsPanel(PZ, window.CM, document);
  if (panels) connectObjectsPanel(PZ, panels.top, panels.bottom, Content, onDispose);
  const icons = require("./editor-icons.js");
  const hints = require("./native-hints.js").createHints({ PZ, Layer, Content, document });
  onDispose(() => hints.dispose());
  const addTo = createAddRouting(PZ, Layer, Content);
  patch(proto, "generateListItem", original => function (container, object) {
    if (object instanceof Content) watchFocus(this);
    const row = original.apply(this, arguments);
    if (object instanceof Content) {
      const image=icons.icon(document,object.kind);
      if(image){image.style.cssText="width:17px;height:17px;vertical-align:middle;margin-right:5px;color:var(--zui-text);pointer-events:none";row.firstElementChild.insertBefore(image,row.firstElementChild.querySelector("span"));}
    }
    if (object instanceof Content && this === panels?.top) {
      const button = this.generateButton("visible"), property = object.properties.enabled;
      const refresh = () => {
        const enabled = Number(property.get()) === 1;
        button.title = enabled ? "Disable item" : "Enable item";
        button.setAttribute("aria-pressed", String(enabled));
        button.style.opacity = enabled ? "" : ".4";
      };
      button.onclick = event => {
        event.stopPropagation();
        this.editor.history.startOperation();
        this.propertyOps.setValue({ property: property.getAddress(), value: Number(property.get()) === 1 ? 0 : 1, oldValue: property.get() });
        this.editor.history.finishOperation();
      };
      property.onChanged.watch(refresh, true);
      row.pz_shapeCleanup = () => { property.onChanged.unwatch(refresh); hints.detach(row); };
      row.children[1].prepend(button);
      hints.attach(row, object);
    }
    if (object instanceof Content && this.options.showPropertyControls && this !== panels?.top)
      require("./native-properties.js").decorate(this, row, object);
    if (this.options.showPropertyControls && this !== panels?.top) groupProperties.decorate(this, row, object);
    return row;
  });
  patch(proto, "updatePropertyList", original => function (list, frame) {
    const result = original.apply(this, arguments);
    groupProperties.update(list, frame);
    return result;
  });
  patch(proto, "unloadListItem", original => function (row) {
    groupProperties.unload(row);
    row.pz_shapeCleanup?.();
    return original.apply(this, arguments);
  });
  patch(proto, "generateItemCommands", original => function (element, object) {
    const previous = this.options.showListItemButtons;
    if (object instanceof Content) this.options.showListItemButtons = true;
    try {
      const result = original.apply(this, arguments);
      if (object instanceof Content && object.kind === "text") {
        const button = this.generateButton("change"); button.title = "Create Shapes from Text"; button.setAttribute("aria-label", button.title);
        button.onclick = event => {
          event.stopPropagation();
          const layer = object.tryGetParentOfType(Layer), frame = require("./text-properties.js").localFrame(object.properties.sourceText, this.editor, PZ);
          require("./text-convert.js").convert({ editor: this.editor }, layer, object, Content, frame).catch(error => window.ZoidiumUI.notify({ title: "Shape+", message: error.message }));
        };
        element.children[1].prepend(button);
      }
      return result;
    } finally { this.options.showListItemButtons = previous; }
  });
  patch(proto, "generateAdd", original => function(list) {
    const result=original.apply(this,arguments);
    if(list.type!==Content)return result;
    // CM3 appends the add container last: Cancel, filter box, option list.
    // The filter and Enter key reuse these same <li> elements and handlers.
    const container=this.el.lastElementChild;
    for(const row of container.querySelectorAll(".pz-options li")) {
      const item=row.pz_item, image=icons.icon(document,item?.type);
      if(image){image.style.cssText="width:20px;height:20px;vertical-align:middle;margin-right:7px;color:var(--zui-text);pointer-events:none";row.prepend(image);}
      if(!item||item.list||typeof item.type!=="string")continue;
      const native=row.onclick;
      row.onclick=event=>{ if(!addTo(this,list,item.type,container))return native.call(row,event); };
    }
    return result;
  });
  patch(proto, "selectItems", original => function () {
    const result = original.apply(this, arguments);
    focus.refresh(this);
    return result;
  });
  onDispose(() => focus.dispose());
  // Path timeline commands belong to the logical row. Keep the native
  // properties available to the Objects editor and its numeric controls.
  const style = document.createElement("style");
  style.textContent = `.shape-plus-path-channel,.shape-plus-native-hidden{display:none!important}
.zoidium-path-keys{display:inline-flex;gap:2px;align-items:center}
.zoidium-path-keys svg{width:17px;height:17px;pointer-events:none}
.zoidium-path-keys button{color:var(--zui-text)}
.zoidium-path-keys button:hover{color:var(--zui-text-bright)}
.zoidium-path-keys button:disabled{opacity:.4}
.zoidium-path-keys [data-key-state=armed],.zoidium-path-keys [data-key-state=keyed]{color:var(--zui-value-strong)}
.zoidium-path-keys [data-key-state=keyed] svg{fill:currentColor}
.zoidium-path-keys-row[data-key-state=off]{display:none}
.zoidium-path-keys-overlay{position:absolute;right:8px;bottom:8px;z-index:2;padding:2px 4px;background:color-mix(in srgb,var(--zui-bg) 85%,transparent)}`;
  document.head.appendChild(style); onDispose(() => style.remove());
  patch(PZ.ui.timeline.keyframes.prototype, "createKeyframeTrack", original => function (container, object) {
    const track = original.apply(this, arguments);
    if (track && (object instanceof Content && object.kind === "path" || object.parent && container.pz_parent?.pz_object === object.parentObject && object.parentObject instanceof PZ.property.dynamic.group && object.parentObject.definition.zoidiumControl === "shape-plus/path")) {
      track.classList.add("shape-plus-path-channel"); track.pz_label.classList.add("shape-plus-path-channel");
    }
    if (track && object.definition?.zoidiumControl === "shape-plus/path") {
      track.style.display = track.pz_label.style.display = "none";
    }
    return track;
  });
  onDispose(() => {
    if (!panels) return;
    const selected = Array.from(panels.top.selection).filter(item => !(item instanceof Content));
    panels.top.selection.splice(0, panels.top.selection.length, ...selected);
  });
  return panels;
}
function installPathControls(PZ, sessionFor, onDispose) {
  const controls = PZ.ui.controls;
  if (!controls?.createControls) return;
  const original = controls.createControls;
  const { createPathKeyControls } = require("./editor-actions.js");
  function create(row, property, hideAnimation) {
    if (property.definition?.zoidiumControl !== "shape-plus/path")
      return original.apply(this, arguments);
    const owner = property.parentObject;
    const keys = createPathKeyControls(row.ownerDocument, () => ({
      state: sessionFor(owner.tryGetParentOfType(PZ.layer)), id: owner.id,
    }));
    keys.animation.style.cssText = "margin-right:5px;vertical-align:bottom" + (hideAnimation ? ";display:none" : "");
    keys.element.classList.add("zoidium-path-keys-row");
    row.children[0].insertBefore(keys.animation, row.children[0].firstElementChild);
    const value = row.ownerDocument.createElement("div");
    value.className = "editbox";
    value.style.cssText = "display:inline-block;margin-right:8px";
    value.pz_update = keys.update;
    value.textContent = owner.vertexIds.length + " vertices";
    row.children[1].append(value, keys.element);
  }
  controls.createControls = create;
  onDispose(() => { if (controls.createControls === create) controls.createControls = original; });
}
function installPathConversion(PZ, Content, transfer, openMenu, onDispose) {
  const proto = PZ.ui.edit.prototype, original = proto.generateListItem;
  function generatePathItem(container, object) {
    const row = original.apply(this, arguments);
    if (!(object instanceof Content) || object.kind !== "path") return row;
    const rename = row.oncontextmenu;
    row.oncontextmenu = event => {
      const layer = object.tryGetParentOfType(PZ.layer);
      if (!layer) return rename?.(event);
      event.preventDefault();
      event.stopPropagation();
      const { clientX: x, clientY: y } = event;
      const items = [transfer.conversionCommand(layer, object.id, x, y)];
      if (rename) items.unshift({ label: "Rename", action: () => rename({ currentTarget: row, preventDefault() {} }) });
      openMenu({ document: row.ownerDocument, owner: row, x, y, items });
    };
    return row;
  }
  proto.generateListItem = generatePathItem;
  onDispose(() => { if (proto.generateListItem === generatePathItem) proto.generateListItem = original; });
}
function installPathTimeline(PZ, editor, sessionFor, overlayFor, notify, onDispose) {
  if (!PZ.ui.timeline?.keyframes) return;
  const { install: installView } = require("./path-timeline-view.js");
  const view = installView(PZ), panels = new Map();
  let request;
  function contextFor(clip, overlay) {
    const state = sessionFor(clip?.object);
    if (!state) return null;
    const project = editor.project, sequence = editor.sequence;
    const kind = state.pathHost ? "mask" : "shape";
    return {
      project, clip, overlay, onError: error => notify(error.message),
      get paths() {
        const rows = [];
        const visit = items => {
          for (const item of items || []) {
            if (item.kind === "path") {
              const host = state.pathFor(item.id), seek = host.seek;
              host.seek = frame => {
                state.pointer?.commit();
                state.finishNudge?.();
                if (state.pathController && state.sharedPathHost &&
                    (state.pathController.activeHost !== state.sharedPathHost ||
                      state.pathController.activePathId !== item.id)) {
                  state.pathInput?.notifyExternalSelection();
                  state.pathController.activate(state.sharedPathHost, item.id);
                }
                seek(frame);
              };
              rows.push({ id: item.id, kind, name: item.properties.name.get(), locked: state.pathLocked(item.id), host,
                property: item.properties.path });
            }
            else if (item.contents) visit(item.contents);
          }
        };
        if (state.valid()) visit(state.layer.contents);
        return rows;
      },
      observe(refresh) {
        const events = [project.ui.onChanged, sequence?.ui?.onClipMoved].filter(Boolean);
        for (const event of events) event.watch(refresh);
        return () => { for (const event of events) event.unwatch(refresh); };
      },
    };
  }
  function sync() {
    const visible = new Set();
    for (const element of document.querySelectorAll(".editorpanel")) {
      const timeline = element.pz_panel;
      if (!(timeline instanceof PZ.ui.timeline) || timeline.editor !== editor ||
          timeline.sequence !== editor.sequence || !timeline.keyframes) continue;
      const panel = timeline.keyframes, clips = timeline.tracks?.selection;
      const clip = clips?.length === 1 ? clips[0] : null, overlay = overlayFor(clip?.object);
      visible.add(panel);
      const previous = panels.get(panel), project = editor.project;
      if (previous?.clip === clip && previous.project === project && previous.overlay === overlay) continue;
      const context = project && contextFor(clip, overlay);
      const binding = previous?.binding || view.attach(panel, context);
      if (previous) binding.bind(context);
      panels.set(panel, { binding, clip, project, overlay });
    }
    for (const [panel, entry] of panels) {
      if (visible.has(panel)) continue;
      entry.binding.dispose();
      panels.delete(panel);
    }
  }
  // Panel discovery has no construction event to watch, so poll, but at most
  // four times a second instead of on every animation frame.
  let lastSync = -Infinity;
  function tick(now) {
    if (!(now - lastSync < 250)) { lastSync = Number.isFinite(now) ? now : lastSync; sync(); }
    request = window.requestAnimationFrame(tick);
  }
  tick();
  editor.onProjectChanged.watch(sync);
  onDispose(() => {
    window.cancelAnimationFrame(request);
    editor.onProjectChanged.unwatch(sync);
    view.dispose();
    panels.clear();
  });
  return sync;
}
module.exports = { install, connectObjectsPanel, findObjectsPanel, createAddRouting,
  installPathControls, installPathTimeline, installPathConversion };
