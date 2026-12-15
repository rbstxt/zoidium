(function (global) {
  "use strict";
  const PZ = global.PZ, api = PZ?.zoidium?.markerGroups;
  const timeline = PZ?.ui?.timeline?.prototype, rows = PZ?.ui?.timeline?.keyframes?.prototype;
  const edit = PZ?.ui?.edit?.prototype, toolbar = PZ?.ui?.toolbar?.prototype;
  if (!api || !timeline || !rows || !edit || !toolbar) return;
  const css = `
    .zmg-list { white-space:normal; margin-top:2px; }
    .zmg-row { display:flex; align-items:center; gap:4px; width:158px; min-height:27px; }
    .zmg-row input[type=color] { flex:none; width:22px; height:20px; padding:0; border:1px solid var(--zui-border); background:none; }
    .zmg-row input[type=text] { flex:1; min-width:0; }
    .zmg-row[data-hidden=true] input[type=text] { color:var(--zui-text-muted); }
    .zmg-row .actionbutton { flex:none; width:20px; height:20px; }
    .zmg-row .actionbutton > * { width:16px; height:16px; fill:var(--zui-text); pointer-events:none; }
    .zmg-row[data-hidden=true] .zmg-visible > * { fill:var(--zui-text-faint); }
    .zmg-hint { width:158px; color:var(--zui-text-muted); font-size:var(--zui-font-size-small); }
  `;
  function ensureStyle(doc) {
    if (doc.getElementById("zoidium-marker-groups-style")) return;
    const style = doc.createElement("style"); style.id = "zoidium-marker-groups-style";
    style.textContent = css; doc.head.append(style);
  }
  function wrap(target, name, make) {
    target[name] = make(target[name]);
  }
  const markersOf = editor => editor?.sequence?.properties?.markers;
  const notify = (title, message) => global.ZoidiumUI?.notify({ title, message });

  /* Ruler labels */
  const subscriptions = new WeakMap();
  wrap(timeline, "sequenceChanged", original => function () {
    const result = original.apply(this, arguments), previous = subscriptions.get(this);
    if (previous) previous.observable.unwatch(previous.refresh);
    subscriptions.delete(this);
    const property = markersOf(this);
    if (property) {
      const refresh = () => { this.redrawMarkers(); refreshRow(this.keyframes, property); };
      const observable = api.changed(property);
      observable.watch(refresh); subscriptions.set(this, { observable, refresh });
    }
    return result;
  });
  wrap(timeline, "redrawMarkers", original => function () {
    const result = original.apply(this, arguments);
    this.markers = this.markers.filter(label => {
      const group = api.group(label.pz_marker);
      if (group?.hidden) { label.remove(); return false; }
      if (group) { label.style.color = group.color; label.style.borderLeftColor = group.color; }
      return true;
    });
    return result;
  });

  /* Markers keyframe row */
  const elementOf = (track, marker) => Array.from(track.children).find(element => element.pz_object === marker);
  function refreshRow(panel, property) {
    for (const track of Array.from(panel.container.getElementsByClassName("kftrack"))) {
      if (track.pz_object !== property) continue;
      for (const element of Array.from(track.children)) {
        if (element.pz_object && !property.keyframes.includes(element.pz_object)) panel.removeKeyframe(track, element.pz_object);
      }
      for (const marker of property.keyframes) {
        const element = elementOf(track, marker);
        if (api.isHidden(marker)) panel.removeKeyframe(track, marker);
        else if (element) panel.updateKeyframeColor(element);
        else panel.addKeyframe(track, marker);
      }
    }
  }
  wrap(rows, "addKeyframe", original => function (track, marker) {
    if (!api.isMarkers(track.pz_object)) return original.apply(this, arguments);
    if (api.isHidden(marker)) return undefined;
    const element = original.apply(this, arguments);
    // CM3 colours the element before it links the marker.
    this.updateKeyframeColor(element);
    return element;
  });
  wrap(rows, "removeKeyframe", original => function (track, marker) {
    // CM3 edits the parent row of the last element when it finds no match.
    if (api.isMarkers(track.pz_object) && !elementOf(track, marker)) return undefined;
    return original.apply(this, arguments);
  });
  wrap(rows, "updateKeyframeColor", original => function (element) {
    const result = original.apply(this, arguments);
    const group = api.isMarkers(element.parentElement?.pz_object) && api.group(element.pz_object);
    if (group) {
      element.style.backgroundColor = group.color;
      element.style.border = "1px solid color-mix(in srgb, " + group.color + " 70%, white)";
    }
    return result;
  });

  /* Snapping and marker commands */
  wrap(rows, "snap", original => function () {
    return api.withVisible(this.timeline.sequence?.properties.markers, () => original.apply(this, arguments));
  });
  wrap(PZ.ui.timeline.tracks.prototype, "snap", original => function () {
    return api.withVisible(this.sequence?.properties.markers, () => original.apply(this, arguments));
  });
  wrap(PZ.ui.properties.prototype, "toggleKeyframe", original => function (property, frame, value) {
    if (api.isMarkers(property) && value !== true) {
      const marker = property.getKeyframe(frame);
      // Do not delete a marker that the user cannot see.
      if (api.isHidden(marker)) {
        notify("This frame has a hidden marker.", `Show the marker group "${api.group(marker).name}" to edit it.`);
        return undefined;
      }
    }
    return original.apply(this, arguments);
  });
  wrap(toolbar, "create", original => function () {
    for (const button of this.buttons) {
      const direction = { "previous marker": -1, "next marker": 1 }[button.title];
      if (!direction) continue;
      const fn = button.fn;
      button.fn = function () {
        const property = markersOf(this.editor);
        if (!property?.keyframes.some(api.isHidden)) return fn.apply(this, arguments);
        const target = api.neighbour(property, this.editor.playback.currentFrame, direction);
        if (target) this.editor.playback.currentFrame = target.frame + property.frameOffset;
        return undefined;
      };
    }
    return original.apply(this, arguments);
  });

  /* Marker menu */
  // The diamond under the pointer belongs to the selection, or stands alone.
  function pickedMarkers(panel, marker) {
    const selected = [];
    for (const element of panel.timeline.keyframes.container.querySelectorAll(".kfobject.selected")) {
      if (element.parentElement.pz_object === panel.property) selected.push(element.pz_object);
    }
    return selected.includes(marker) ? selected : [marker];
  }
  function menuItems(view, marker) {
    const { editor } = view, property = markersOf(editor), items = [];
    // A right press on a diamond starts a native drag operation, which ends
    // before a menu item runs. The group edits check for an open operation.
    if (!property) return items;
    const groups = api.groups(property);
    if (marker && property.keyframes.includes(marker)) {
      const markers = pickedMarkers({ timeline: view, property }, marker);
      const names = new Set(markers.map(entry => api.group(entry)?.name ?? ""));
      const current = names.size === 1 ? Array.from(names)[0] : null;
      const assign = name => () => api.assign(editor, property, markers, name);
      items.push({ title: markers.length > 1 ? markers.length + " markers" : "Marker " + marker.value },
        { label: "No group", checked: current === "", action: assign("") });
      for (const group of groups) {
        items.push({ label: group.name, color: group.color, checked: current === group.name, action: assign(group.name) });
      }
      items.push({ label: "New group", checked: false, action: assign(api.nextName(property)) });
    }
    if (groups.length) items.push({ separator: true }, { title: "Visible marker groups" });
    for (const group of groups) {
      items.push({ label: group.name, color: group.color, checked: !group.hidden,
        action: () => api.update(editor, property, group.name, { hidden: !group.hidden }) });
    }
    return items;
  }
  // Ruler labels ignore the pointer, so find the label by its position. The
  // label that starts last is on top where labels overlap.
  function labelAt(view, x) {
    let best = null, left = -Infinity;
    for (const label of view.markers) {
      const rect = label.getBoundingClientRect();
      if (x >= rect.left - 4 && x <= Math.max(rect.right, rect.left + 8) && rect.left >= left) { best = label; left = rect.left; }
    }
    return best?.pz_marker || null;
  }
  function diamondAt(track, x) {
    for (const element of track.children) {
      const rect = element.getBoundingClientRect();
      if (element.pz_object && x >= rect.left - 2 && x <= rect.right + 2) return element.pz_object;
    }
    return null;
  }
  function showMenu(event, options) {
    if (!global.ZoidiumUI) return;
    event.preventDefault(); event.stopPropagation();
    global.ZoidiumUI.openMenu({ x: event.clientX, y: event.clientY, ...options });
  }
  // The keyboard context menu has no pointer position. Use the marker at the
  // playhead, or the selected markers.
  function keyboardMenu(view, event) {
    if (event.pointerType !== "") return;
    const property = markersOf(view.editor);
    if (!property) return;
    const at = property.getKeyframe(view.editor.playback.currentFrame - property.frameOffset);
    const selected = Array.from(view.keyframes.container.querySelectorAll(".kfobject.selected"))
      .find(element => element.parentElement.pz_object === property)?.pz_object;
    const marker = at && !api.isHidden(at) ? at : selected, items = menuItems(view, marker);
    if (!items.length) return;
    const rect = view.timerule.getBoundingClientRect();
    const x = marker ? view.frameToPx(marker.frame) - view.scrollBar.scrollLeft : 0;
    showMenu(event, { owner: view.timerule, focusReturn: event.target, items,
      x: rect.left + Math.max(0, Math.min(x, rect.width)), y: rect.bottom });
  }
  wrap(timeline, "create", original => function () {
    const result = original.apply(this, arguments);
    this.timerule.addEventListener("contextmenu", event => {
      const items = menuItems(this, labelAt(this, event.clientX));
      if (items.length) showMenu(event, { owner: this.timerule, focusReturn: this.el, items });
    });
    this.el.addEventListener("contextmenu", event => keyboardMenu(this, event));
    return result;
  });
  wrap(rows, "create", original => function () {
    const result = original.apply(this, arguments);
    this.container.addEventListener("contextmenu", event => {
      const track = event.target.closest?.(".kftrack");
      if (track && trackItems(track, event.clientX).length) showMenu(event, { owner: track, focusReturn: this.el, items: [] });
    });
    return result;
  });
  // Graph Editor 2 opens its own menu on a keyframe row. The extension adds
  // the marker items to every menu that a Markers row owns.
  function trackItems(track, x) {
    if (!track?.classList?.contains("kftrack") || !api.isMarkers(track.pz_object)) return [];
    const view = track.closest(".editorpanel")?.pz_panel;
    return view?.markers && markersOf(view.editor) === track.pz_object ? menuItems(view, diamondAt(track, x)) : [];
  }
  let menuRegistered = false;
  function registerMenu() {
    if (menuRegistered || !global.ZoidiumUI?.registerMenuExtension) return;
    menuRegistered = true;
    global.ZoidiumUI.registerMenuExtension({ id: "core/marker-groups", items(options) {
      const items = trackItems(options?.owner, options?.x);
      return items.length && options.items?.length ? [{ separator: true }, ...items] : items;
    } });
  }

  /* Group list in the Markers row of the properties panel */
  const lists = new WeakMap();
  function icon(doc, name, title, className) {
    const button = doc.createElement("button"); button.type = "button";
    button.className = "actionbutton " + className; button.title = title;
    button.setAttribute("aria-label", title); button.append(PZ.ui.generateIcon(name));
    return button;
  }
  function renderList(view, row, property, el) {
    const doc = row.ownerDocument, groups = api.groups(property), { editor } = view;
    // A keyboard user stays on the control that made the change.
    const line = Array.from(el.children).findIndex(child => child.contains(doc.activeElement));
    const control = line < 0 ? -1 : Array.from(el.children[line].children).indexOf(doc.activeElement);
    el.replaceChildren();
    for (const group of groups) {
      const line = doc.createElement("div"), color = doc.createElement("input"), name = doc.createElement("input");
      line.className = "zmg-row"; line.dataset.hidden = String(group.hidden === true);
      color.type = "color"; color.value = group.color; color.title = "Group color";
      color.setAttribute("aria-label", "Color of " + group.name);
      color.onchange = () => { if (!api.update(editor, property, group.name, { color: color.value })) color.value = group.color; };
      name.type = "text"; name.className = "pz-inputbox"; name.value = group.name;
      name.setAttribute("aria-label", "Group name");
      name.onchange = () => {
        const next = name.value.trim();
        if (next === group.name || api.update(editor, property, group.name, { name: next })) return;
        name.value = group.name;
        if (next) notify("Marker group not renamed.", `A group with the name "${next}" already exists.`);
      };
      name.onkeydown = event => {
        event.stopPropagation();
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") name.value = group.name;
        if (event.key === "Enter" || event.key === "Escape") name.blur();
      };
      const toggle = icon(doc, "visible", group.hidden ? "Show group" : "Hide group", "zmg-visible");
      toggle.setAttribute("aria-pressed", String(!group.hidden));
      toggle.onclick = () => api.update(editor, property, group.name, { hidden: !group.hidden });
      const remove = icon(doc, "remove", "Delete group (keeps its markers)", "zmg-remove");
      remove.onclick = () => api.remove(editor, property, group.name);
      line.append(color, name, toggle, remove); el.append(line);
    }
    if (!groups.length && property.keyframes.length) {
      const hint = doc.createElement("div"); hint.className = "zmg-hint";
      hint.textContent = "Right-click a marker on the timeline to group it."; el.append(hint);
    }
    if (el.parentElement !== row.children[1]) row.children[1].append(el);
    if (control >= 0) el.children[Math.min(line, groups.length - 1)]?.children[control]?.focus({ preventScroll: true });
  }
  wrap(edit, "generateListItem", original => function (parent, object) {
    const row = original.apply(this, arguments);
    if (!this.options.showPropertyControls || !api.isMarkers(object)) return row;
    ensureStyle(row.ownerDocument);
    const el = row.ownerDocument.createElement("div"); el.className = "zmg-list";
    // Keep the native row drag and shortcuts away from the fields.
    el.addEventListener("mousedown", event => event.stopPropagation());
    el.addEventListener("touchstart", event => event.stopPropagation());
    const render = () => renderList(this, row, object, el);
    const sources = [api.changed(object), object.onKeyframeCreated, object.onKeyframeDeleted];
    for (const source of sources) source.watch(render);
    lists.set(row, () => { for (const source of sources) source.unwatch(render); });
    render();
    return row;
  });
  wrap(edit, "unloadListItem", original => function (row) {
    lists.get(row)?.(); lists.delete(row);
    return original.apply(this, arguments);
  });

  global.addEventListener("zoidium:ready", registerMenu, { once: true });
  registerMenu();
})(window);
