"use strict";
// The Masks section in the layer properties (the clip Edit panel): one row
// per mask (mask-row-view.js) and the Add mask menu. Every edit is one undo
// step through the shared mask session (mask-host.js, editor-model.js), so
// the preview overlay, history and saving stay in sync. Drawing the rows
// never writes, so opening the panel leaves saved data unchanged.
const { createMaskSession, maskSessionFor } = require("./mask-host.js");
const { renderMaskRow } = require("./mask-row-view.js");
const { createGraphRows } = require("./mask-graph-rows.js");
const { installMaskAddresses } = require("./mask-address.js");
const { createPathKeyControls } = require("./editor-actions.js");
const { nativeIcon } = require("./editor-icons.js");
const metadata = require("./mask-metadata.js");
const shapes = require("./mask-shapes.js");

const STYLE = `
.zoidium-masks{grid-column:1/-1;grid-template-columns:inherit;container-type:inline-size;margin:3px 0 -4px}
.mask-row-view{grid-template-columns:inherit}
.mask-line{display:grid;box-sizing:border-box;grid-template-columns:inherit;grid-column-gap:5px;align-items:center;min-height:28px;border-top:1px solid var(--zui-border-soft);color:var(--zui-text)}
.mask-label,.mask-value{display:flex;align-items:center;min-width:0;box-sizing:border-box}
.mask-label{white-space:nowrap}
.mask-value{gap:4px;padding:0 5px}
.mask-title .mask-label{padding-left:50px}
.mask-row-head .mask-label{padding-left:30px}
.mask-property .mask-label{padding-left:66px}
.mask-label .actionbutton{margin-right:5px}
.mask-add{display:flex;align-items:center;gap:5px;margin-left:-2px;padding:1px 3px;border:1px solid transparent;color:var(--zui-text);font:inherit;white-space:nowrap;outline:0}
.mask-add:hover,.mask-row-name:hover{color:var(--zui-text-bright)}
.mask-add:focus-visible,.mask-row-name:focus-visible,.mask-row-expander:focus-visible{outline:1px solid var(--zui-accent-strong);outline-offset:-1px}
.mask-row-color{flex:none;width:13px;height:13px;margin:0 6px 0 1px;padding:0;border:1px solid var(--zui-border);background:none}
.mask-row-color::-webkit-color-swatch-wrapper{padding:0}
.mask-row-color::-webkit-color-swatch{border:0;border-radius:0}
.mask-row-color:focus-visible{outline:1px solid var(--zui-text-bright)}
.mask-row-name{flex:1;min-width:0;height:26px;padding:0;border:0;overflow:hidden;text-overflow:ellipsis;color:inherit;font:inherit;text-align:left;outline:0}
.mask-row-name-input{flex:1;min-width:0;font-size:inherit}
.mask-row-view.is-selected .mask-row-head{background:color-mix(in srgb,var(--zui-accent) 55%,transparent)}
.mask-row-view.is-active .mask-row-head{background:var(--zui-accent);color:var(--zui-text-bright)}
.mask-row-view.is-disabled .mask-row-name,.mask-row-enable[aria-pressed=false]{opacity:.45}
.mask-value .actionbutton:hover svg{fill:var(--zui-text-bright)}
.mask-value select{max-width:100%;min-width:0}
.mask-unit{color:var(--zui-text-muted)}
.zoidium-path-keys-row:not([data-key-state=off])+.mask-unit{display:none}
@container (max-width:320px){
.mask-line{grid-template-columns:128px minmax(0,1fr)}
.mask-title{grid-template-columns:92px minmax(0,1fr)}
.mask-title .mask-label,.mask-property .mask-label{padding-left:37px}
.mask-row-head .mask-label{padding-left:17px}
.mask-label .actionbutton{margin-left:-22px;margin-right:1px}
.mask-value{gap:1px;padding-right:0}
}
@container (max-width:200px){.mask-add span{display:none}}`;

function isMaskable(PZ, object) {
  return object instanceof PZ.layer.scene || object instanceof PZ.layer.adjustment;
}

// Panel state, never saved. Without a choice by the user, a single mask
// starts expanded and a list starts collapsed.
const expansion = new Map();
let renaming = null;
// The number control being dragged or typed in. The rows must not be rebuilt
// under it.
let editing = null;

function rowCallbacks({ session, layer, refresh, hooks }) {
  const { s, host } = session;
  const change = work => {
    s.mutate(() => {
      const masks = host.readLive();
      host.write(work(masks) || masks);
    });
    refresh();
  };
  const activate = (id, additive) => {
    hooks.activate(layer, id, additive);
    refresh();
  };
  const callbacks = {
    onActivate: activate,
    onToggleExpand(id) {
      expansion.set(id, !isExpanded(id, host.contents().length));
      refresh();
    },
    onEdit(id, edit) {
      change(masks => edit(masks.find(mask => mask.id === id)));
    },
    onNumberStart(element) {
      editing = element;
      s.pointer?.cancel();
      s.finishNudge?.();
      s.gesture.begin();
    },
    onNumber(id, key, value) {
      if (!s.gesture.active) return;
      const masks = host.readLive();
      masks.find(mask => mask.id === id)[key] = value;
      host.write(masks);
      s.preview();
    },
    onNumberFinish(element) {
      s.gesture.finish();
      // Tab moves to the next control before the rows are rebuilt.
      window.setTimeout(() => {
        if (editing !== element) return;
        editing = null;
        refresh();
      });
    },
    onStartRename(id) {
      if (!s.pathLocked(id)) renaming = id;
      refresh();
    },
    onRename(id, name) {
      renaming = null;
      const current = host.contents().find(mask => mask.id === id).properties.name.get();
      if (name.trim() && name !== current) change(masks => metadata.rename(masks, id, name.trim()));
      else refresh();
    },
    onToggleLock(id) {
      change(masks => metadata.setLocked(masks, id, !metadata.isLocked(masks.find(mask => mask.id === id))));
    },
    onDelete(id) {
      s.mutate(() => { s.sharedPathHost.deletePath(id); }, [id]);
      refresh();
    },
    onMenu(id, position) {
      const masks = host.contents(), index = masks.findIndex(mask => mask.id === id);
      const locked = !!s.pathLocked(id);
      const rect = position.anchor?.getBoundingClientRect();
      const x = position.x ?? rect.left, y = position.y ?? rect.bottom;
      const move = step => () => {
        s.moveMasks(id, step);
        refresh();
      };
      hooks.openMenu({ ...position, items: [
        { label: "Rename", shortcut: "F2", disabled: locked, action: () => callbacks.onStartRename(id) },
        { label: "Duplicate", action() {
          let copy;
          change(data => {
            const result = metadata.duplicate(data, id, s.nextId);
            copy = result.id;
            return result.masks;
          });
          if (copy) activate(copy);
        } },
        { label: locked ? "Unlock" : "Lock", action: () => callbacks.onToggleLock(id) },
        { separator: true },
        { label: "Move up", disabled: index === 0, action: move(-1) },
        { label: "Move down", disabled: index === masks.length - 1, action: move(1) },
        { separator: true },
        hooks.convert(layer, id, x, y),
        { separator: true },
        { label: "Delete", disabled: locked, action: () => callbacks.onDelete(id) },
      ] });
    },
  };
  return callbacks;
}

function isExpanded(id, count) {
  return expansion.get(id) ?? count === 1;
}

function addMaskButton(document, { session, layer, refresh, hooks }) {
  const { s } = session;
  const add = document.createElement("button");
  add.type = "button";
  add.className = "mask-add";
  add.title = "Add a mask to this layer";
  add.setAttribute("aria-haspopup", "menu");
  add.appendChild(nativeIcon("add"));
  const label = document.createElement("span");
  label.textContent = "Add mask";
  add.appendChild(label);
  function addCentered(kind) {
    let id;
    s.mutate(() => {
      id = shapes.insertShape(s, kind, shapes.centeredBox(kind, layer.properties.resolution.get()));
    });
    if (!id) return;
    // The new mask is the one to edit; close the others.
    expansion.clear();
    expansion.set(id, true);
    hooks.activate(layer, id);
    refresh();
  }
  add.addEventListener("click", event => {
    event.stopPropagation();
    hooks.openMenu({ anchor: add, items: [
      { title: "Add centered" },
      ...shapes.SHAPES.map(({ id, label }) => ({ label, action: () => addCentered(id) })),
      { separator: true },
      { title: "Draw in the preview" },
      ...shapes.SHAPES.map(({ id, label }) => ({ label, action: () => hooks.draw(id),
        hint: "Drag in the preview. Shift keeps the sides equal, Alt draws from the center." })),
      { label: "Pen", shortcut: "Q", action: () => hooks.draw("pen"), hint: "Click in the preview to place points" },
    ] });
  });
  return add;
}

// Keyboard focus survives a rebuild: the same control of the same mask, or
// Add mask when that mask is gone.
function focusedControl(container) {
  const element = container.ownerDocument.activeElement;
  if (!element || !container.contains(element)) return null;
  const id = element.closest(".mask-row-view")?.getAttribute("data-mask-id");
  return { id, key: controlKey(element) };
}
function controlKey(element) {
  return element.className.match(/mask-row-\S+/)?.[0] || element.title;
}

function renderMasksSection(document, container, view) {
  const { session } = view, { s } = session, masks = session.host.readLive();
  const focused = focusedControl(container);
  container.textContent = "";
  const title = document.createElement("div"), label = document.createElement("div"), value = document.createElement("div");
  title.className = "mask-line mask-title";
  label.className = "mask-label";
  label.textContent = "Masks";
  value.className = "mask-value";
  const add = addMaskButton(document, view);
  value.appendChild(add);
  title.appendChild(label);
  title.appendChild(value);
  container.appendChild(title);
  const callbacks = rowCallbacks(view), items = session.host.contents();
  const rows = masks.map(mask => {
    const keys = createPathKeyControls(document, () => ({ state: s, id: mask.id }));
    const row = renderMaskRow(document, mask, {
      active: s.activeId === mask.id,
      selected: s.activeId === mask.id || s.maskSelection.has(mask.id),
      expanded: isExpanded(mask.id, masks.length),
      renaming: renaming === mask.id,
      keys,
      path: items.find(item => item.id === mask.id)?.properties.path,
    }, callbacks);
    container.appendChild(row);
    return { row, keys, id: mask.id };
  });
  container.pz_updatePathKeys = () => rows.forEach(({ keys }) => keys.update());
  const input = renaming && container.querySelector(".mask-row-name-input");
  if (input) {
    input.focus();
    input.select();
  } else if (focused) {
    const row = rows.find(entry => entry.id === focused.id)?.row;
    const control = row && [...row.querySelectorAll("button, input, select, span")]
      .find(node => controlKey(node) === focused.key);
    (control || row?.querySelector(".mask-row-name") || add).focus({ preventScroll: true });
  }
}

// Refresh the Properties rows only when controller activation changes the
// active mask. Vertex selection changes must not replace focused controls.
function watchPathSelection(session, refresh) {
  const state = session.s, previous = state.onPathSelection;
  const signature = () => JSON.stringify([state.activeId, state.maskSelection?.getSelected()]);
  let previousSelection = signature();
  function changed() {
    previous?.();
    const selection = signature();
    if (previousSelection === selection) return;
    previousSelection = selection;
    refresh();
  }
  state.onPathSelection = changed;
  return () => { if (state.onPathSelection === changed) state.onPathSelection = previous; };
}

function installMaskPanels(context, Content, { overlay, activate, transfer, paths }) {
  const PZ = window.PZ, editor = window.CM;
  if (!PZ?.ui?.edit?.prototype) throw Error("Layer masks require the native property panels");
  const prototype = PZ.ui.edit.prototype;
  const original = prototype.generateListItem;
  const originalUnload = prototype.unloadListItem;
  function sessionFor(layer) {
    const session = maskSessionFor(layer, () => createMaskSession({ PZ, editor, project: editor.project, nativeLayer: layer, Content,
      notify: text => context.ui.notify({ title: "Masks", message: text }) }));
    // The panel can open before the preview overlay mounts.
    paths.register("mask", layer, session.s);
    return session;
  }
  // Live sections re-render their contents on project changes without
  // disturbing the surrounding native panel.
  const live = new Set(), watched = new Map(), graphRows = new Map();
  let request = null;
  function updateKeys() {
    request = null;
    for (const entry of live) {
      if (!entry.container.isConnected || !entry.session.s.valid()) entry.dispose();
      else entry.container.pz_updatePathKeys();
    }
    if (live.size) request = window.requestAnimationFrame(updateKeys);
  }
  function refreshLive() {
    for (const [row, rows] of graphRows) if (row.isConnected) rows.update();
    if (editing?.isConnected) return;
    for (const entry of live) {
      if (!entry.container.isConnected) { entry.dispose(); continue; }
      try {
        renderMasksSection(entry.container.ownerDocument, entry.container, entry);
      } catch (_error) { /* Panel torn down mid-edit. */ }
    }
  }
  function track(entry) {
    const { container, session } = entry;
    for (const existing of live) if (existing.container === container) existing.dispose(false);
    let watcher = watched.get(session);
    if (!watcher) {
      watcher = { count: 0, dispose: watchPathSelection(session, refreshLive) };
      watched.set(session, watcher);
    }
    watcher.count++;
    entry.dispose = (remove = true) => {
      if (!live.delete(entry)) return;
      if (--watcher.count === 0) { watcher.dispose(); watched.delete(session); }
      if (remove) container.remove();
    };
    live.add(entry);
    if (request === null) request = window.requestAnimationFrame(updateKeys);
    return entry.dispose;
  }
  const style = document.createElement("style");
  style.textContent = STYLE;
  document.head.appendChild(style);
  context.lifecycle.onDispose(() => style.remove());
  const cleanups = new WeakMap();
  function maskListItem(container, object) {
    const row = original.apply(this, arguments);
    try {
      if (isMaskable(PZ, object)) {
        cleanups.get(row)?.();
        const session = sessionFor(object);
        if (this.options?.showPropertyControls === false) {
          const rows = createGraphRows(this, row, session.host.contents);
          graphRows.set(row, rows);
          cleanups.set(row, () => { graphRows.delete(row); rows.dispose(); });
          return row;
        }
        let section = row.querySelector(":scope > .zoidium-masks");
        if (!section) {
          section = row.ownerDocument.createElement("div");
          section.className = "zoidium-masks";
          row.appendChild(section);
        }
        const view = { container: section, session, layer: object, refresh: refreshLive, hooks: {
          activate, draw: overlay.draw, convert: transfer.conversionCommand,
          openMenu: options => context.ui.openMenu({ document: row.ownerDocument, owner: section, ...options }),
        } };
        renderMasksSection(row.ownerDocument, section, view);
        cleanups.set(row, track(view));
      }
    } catch (_error) { /* Never break native rows. */ }
    return row;
  }
  function maskUnloadListItem(row) {
    try { cleanups.get(row)?.(); cleanups.delete(row); } catch (_error) { /* ignore */ }
    return originalUnload.apply(this, arguments);
  }
  prototype.generateListItem = maskListItem;
  prototype.unloadListItem = maskUnloadListItem;
  installMaskAddresses(PZ, layer => sessionFor(layer).host.contents(), context.lifecycle.onDispose);
  let changedEvent;
  const rewatch = () => {
    changedEvent?.unwatch(refreshLive);
    changedEvent = editor.project?.ui?.onChanged;
    changedEvent?.watch(refreshLive);
  };
  rewatch();
  const projectChanged = () => {
    for (const entry of live) if (entry.session.s.project !== editor.project) entry.dispose();
    rewatch();
  };
  editor.onProjectChanged.watch(projectChanged);
  context.lifecycle.onDispose(() => {
    if (prototype.generateListItem === maskListItem) prototype.generateListItem = original;
  });
  context.lifecycle.onDispose(() => {
    if (prototype.unloadListItem === maskUnloadListItem) prototype.unloadListItem = originalUnload;
  });
  context.lifecycle.onDispose(() => {
    for (const entry of [...live]) entry.dispose();
    for (const rows of graphRows.values()) rows.dispose();
    graphRows.clear();
    if (request !== null) window.cancelAnimationFrame(request);
    changedEvent?.unwatch(refreshLive);
    try { editor.onProjectChanged.unwatch(projectChanged); } catch (_error) { /* ignore */ }
  });
  return { sessionFor };
}

module.exports = { installMaskPanels, renderMasksSection, watchPathSelection };
