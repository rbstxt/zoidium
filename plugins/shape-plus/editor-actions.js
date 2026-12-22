"use strict";
const { selectionKey, selectionPart } = require("./editor-selection.js");
const g = require("./editor-geometry.js");
const { createMenu } = require("./editor-menu.js");
const xf = require("./editor-transform.js");
const { pickTarget, parentOf } = require("./editor-pick.js");
const { PREFS_MIN_PX, PREFS_MAX_PX } = require("./path-feedback.js");
const { isEditableTarget, isComposingEvent } = require("./path-input.js");
const { icon, nativeIcon } = require("./editor-icons.js");
function createPathKeyControls(document, target) {
  const element = document.createElement("div");
  element.className = "zoidium-path-keys";
  element.setAttribute("data-zoidium-path-control", "");
  const button = (label, image, run) => {
    const control = document.createElement("button");
    control.type = "button";
    control.className = "actionbutton";
    control.title = label;
    control.setAttribute("aria-label", label);
    control.setAttribute("data-zoidium-path-control", "");
    control.appendChild(image);
    control.addEventListener("click", event => {
      event.stopPropagation();
      const { state, id } = target();
      if (state && id) run(state, id);
      update();
    });
    return control;
  };
  const stopwatch = nativeIcon("stopwatch");
  const animation = button("Toggle path animation", stopwatch, (s, id) => s.setPathAnimation(id));
  const prev = button("Previous path keyframe", icon(document, "previous"), (s, id) => s.seekPathKey(id, -1));
  const diamond = button("Toggle path keyframe", icon(document, "keyframe"), (s, id) => s.togglePathKey(id));
  const next = button("Next path keyframe", icon(document, "next"), (s, id) => s.seekPathKey(id, 1));
  element.append(animation, prev, diamond, next);
  function update() {
    const { state, id } = target();
    element.style.display = id ? "" : "none";
    const status = state?.pathKeyState(id) || "hollow";
    const key = { hollow: "off", outlined: "armed", filled: "keyed" }[status];
    animation.disabled = diamond.disabled = !id || !!state?.pathLocked(id);
    animation.setAttribute("aria-pressed", String(key !== "off"));
    // The colors of CM3's own stopwatch.
    stopwatch.style.fill = key === "off" ? "var(--zui-bg)" : "hsl(200, 60%, 45%)";
    diamond.setAttribute("aria-pressed", String(key === "keyed"));
    diamond.setAttribute("data-key-state", key);
    element.setAttribute("data-key-state", key);
  }
  update();
  return { element, animation, update };
}
function installActions(s, root, options = {}) {
  const shapes = options.shapes !== false;
  let nudge = null;
  const menu = createMenu(s.document, root, s.context?.ui || s.window.ZoidiumUI);
  s.closeMenu = () => menu.close(false);
  const mac = /Mac|iPhone|iPad/.test(s.window.navigator?.platform || "");
  const key = (text) => (mac ? text.replace("Ctrl+Shift+", "\u21e7\u2318").replace("Ctrl+", "\u2318") : text);
  const display = s.canvasApi;
  const settings = s.context?.ui?.openWindow && {
    label: "Path Display Settings…",
    action: () => s.context.ui.openWindow({
      id: "shape-plus/path-display", title: "Path Display Settings",
      width: 300, height: 150, resizable: false,
      mount(body) {
        const prefs = display.displayPrefs();
        for (const [key, label] of [["vertexSize", "Vertex size (px)"], ["handleSize", "Handle size (px)"]]) {
          const control = s.context.ui.controls.number({
            label, value: prefs[key], min: PREFS_MIN_PX, max: PREFS_MAX_PX, step: 1,
            onChange: value => display.setDisplaySize(key, value),
          });
          body.appendChild(control.element);
        }
      },
    }),
  };
  // Right-click selects what is under the pointer first, like a click, then
  // shows one menu for that selection. Empty space offers new shapes there.
  s.openItemMenu = (x, y, point, vertex) => {
    const item = s.active(),
      many = s.treeSelection.size > 1,
      path = !many && item?.kind === "path",
      primitive = !many && ["rectangle", "ellipse", "polystar", "text"].includes(item?.kind);
    const local = point && s.canvasApi.local(point, { matrix: s.insertionMatrix() });
    const add = (kind) => () =>
      s.mutate(() => {
        s.addItem(kind, local || [0, 0], { paints: ["fill"], strokeWidth: undefined });
      });
    const entries = [];
    if (!item) {
      const entries = [];
      if (shapes) {
        entries.push(
          { label: "Add Text", action: add("text"), disabled: !local },
          { label: "Add Rectangle", action: add("rectangle"), disabled: !local },
          { label: "Add Ellipse", action: add("ellipse"), disabled: !local },
          { label: "Add Polystar", action: add("polystar"), disabled: !local },
          { separator: true },
        );
      }
      entries.push({ label: "Pen", shortcut: "P", action: () => s.setTool?.("pen") });
      if (settings) entries.push(settings);
      menu.open(x, y, entries, { title: shapes ? "Shape+" : "Mask", focusReturn: s.canvas });
      return;
    }
    if (vertex) entries.push({
      label: "Set First Vertex",
      disabled: vertex.locked,
      action: () => s.setFirstVertex(vertex.pathId, vertex.vertexId),
    }, { separator: true });
    if (path)
      entries.push(
        { label: Number(item.properties.closed.get()) === 1 ? "Open Path" : "Close Path", action: s.closePath },
        { label: "Reverse Path Direction", action: s.reverse },
        { separator: true },
        ...["corner", "smooth", "symmetric", "independent"].map((mode) => ({
          label: mode[0].toUpperCase() + mode.slice(1) + " Points",
          action: () => s.setMode(mode),
          disabled: !s.selection.size,
        })),
        { separator: true },
      );
    if (primitive && shapes) entries.push({ label: "Convert to Path", action: s.convert }, { separator: true });
    if (path) entries.push({ label: "Keyframe Path", action: () => s.togglePathKey() }, { separator: true });
    const animatorLabels = { position: "Position", scale: "Scale", rotation: "Rotation", skew: "Skew", skewAxis: "Skew Axis", anchor: "Anchor Point", tracking: "Tracking Amount", charOffset: "Character Offset", groupingAlignment: "Grouping Alignment" };
    const axisOf = (node) => Object.keys(node.properties || {}).filter(key => key.startsWith("axis_")).map(key => ({ key, label: node.properties[key].definition?.name || key.slice(5) }));
    const flagOf = (node, key) => { try { return Number(node.properties["enabled_" + key]?.get()) === 1; } catch (_error) { return false; } };
    if (!many && item?.kind === "text") {
      const choices = [...Object.entries(animatorLabels).map(([key, label]) => ({ key, label })), ...axisOf(item)];
      entries.push({ label: "Add Text Animator", action: () => menu.open(x, y, choices.map(({ key, label }) => ({
        label, action: () => s.addAnimator(item.id, key),
      })), { title: "Add Text Animator", focusReturn: s.canvas }) }, { separator: true });
    }
    if (!many && item?.kind === "textAnimator") {
      const fixed = Object.entries(animatorLabels).map(([key, label]) => ({ key, label }));
      const choices = [...fixed, ...axisOf(item)];
      const on = choices.filter(({ key }) => flagOf(item, key)), off = choices.filter(({ key }) => !flagOf(item, key));
      let wiggly = false;
      try { wiggly = Number(item.properties.wigglyOn?.get()) === 1; } catch (_error) { /* Detached item. */ }
      entries.push(
        { label: "Add Property", disabled: !off.length, action: () => menu.open(x, y, off.map(({ key, label }) => ({
          label, action: () => s.setAnimatorFlag(item.id, key, 1),
        })), { title: "Add Property", focusReturn: s.canvas }) },
        { label: "Remove Property", disabled: !on.length, action: () => menu.open(x, y, on.map(({ key, label }) => ({
          label, action: () => s.setAnimatorFlag(item.id, key, 0),
        })), { title: "Remove Property", focusReturn: s.canvas }) },
        wiggly
          ? { label: "Remove Wiggly Selector", action: () => s.setAnimatorFlag(item.id, "wiggly", 0) }
          : { label: "Add Wiggly Selector", action: () => s.setAnimatorFlag(item.id, "wiggly", 1) },
        { separator: true },
      );
    }
    entries.push(
      ...(shapes ? [
        { label: "Add Fill", action: () => s.treeAction("paint", "fill") },
        { label: "Add Stroke", action: () => s.treeAction("paint", "stroke") },
        { separator: true },
        { label: "Group", shortcut: key("Ctrl+G"), action: () => s.treeAction("group") },
        { label: "Ungroup", shortcut: key("Ctrl+Shift+G"), action: () => s.treeAction("ungroup"), disabled: many || item.kind !== "group" },
      ] : []),
      { label: "Bring Forward", shortcut: key("Ctrl+]"), action: () => s.treeAction("forward") },
      { label: "Send Backward", shortcut: key("Ctrl+["), action: () => s.treeAction("backward") },
      { separator: true },
      ...(shapes ? [{ label: "Rename", action: () => s.rename(s.activeId), disabled: many }] : []),
      { label: "Duplicate", shortcut: key("Ctrl+D"), action: () => s.treeAction("duplicate") },
      { label: "Delete", shortcut: "Del", action: () => s.treeAction("delete") },
    );
    if (settings) entries.push({ separator: true }, settings);
    const name = item.properties.name?.get?.() || item.kind;
    menu.open(x, y, entries, { title: many ? s.treeSelection.size + " items" : name, focusReturn: s.canvas });
  };
  function finishNudge(cancel = false) {
    if (!nudge) return;
    nudge = null;
    s.gesture.finish(cancel);
    if (!s.pathController?.disposed && s.pathController?.gesture?.kind === "nudge") s.pathController.endGesture(cancel);
    s.refresh(true);
  }
  s.finishNudge = finishNudge;
  function keydown(event) {
    if (globalThis.ZoidiumTrackSwitches?.isLocked(s.layer)) return;
    if (isComposingEvent(event) || isEditableTarget(event.target) || s.pathShortcuts && !s.pathShortcuts.allows(event)) return;
    const key = event.key.toLowerCase(),
      command = event.metaKey || event.ctrlKey;
    // The viewport shortcut listener owns path commands before they reach
    // the overlay. Other Shape+ commands keep their existing canvas scope.
    // On an active path these keys belong to the path shortcuts, except Enter
    // during a drag or nudge, which still commits it below. Non-path items
    // keep their Shape+ handling (Delete removes the selected item).
    if (s.pathInput && s.active()?.kind === "path" && (key === "escape" || key === "delete" || key === "backspace" ||
        key === "enter" && !s.pointer.active && !nudge)) return;
    const consume = () => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    if (command && ["z", "y"].includes(key)) {
      consume();
      s.pointer.cancel();
      finishNudge(true);
      if (key === "y" || event.shiftKey) s.editor.history.redo();
      else s.editor.history.undo();
      s.refresh(true);
      return;
    }
    if (key === "escape") {
      if (s.pointer.active || nudge) {
        s.pointer.cancel();
        finishNudge(true);
        consume();
        return;
      }
      if (s.tool === "pen" && !s.penFinished) {
        s.penFinished = true;
        s.refresh();
        consume();
        return;
      }
      if (s.selection.size) {
        s.selection.clear();
        s.refresh();
        consume();
        return;
      }
      if (s.treeSelection.size) {
        // Step out of a group like AE, then clear the selection.
        const parent = s.treeSelection.size === 1 && parentOf(s.layer.contents, s.activeId);
        if (parent) s.selectItem(parent);
        else s.clearSelection();
        consume();
      }
      return;
    }
    if (command && (key === "]" || key === "[")) {
      consume();
      s.treeAction(key === "]" ? "forward" : "backward");
      return;
    }
    if (command && key === "a" && s.active()?.kind === "path") {
      consume();
      s.selection = new Set(s.active().vertexIds.map((id) => selectionKey(id)));
      s.refresh();
      return;
    }
    if (command && key === "d") {
      consume();
      s.treeAction("duplicate");
      return;
    }
    if (command && key === "g") {
      consume();
      s.treeAction(event.shiftKey ? "ungroup" : "group");
      return;
    }
    if (command) return;
    if (key === "enter") {
      consume();
      s.pointer.commit();
      finishNudge();
      s.penFinished = true;
      s.refresh();
      return;
    }
    if (key === "delete" || key === "backspace") {
      consume();
      if (s.selection.size) s.deleteAnchors();
      else s.treeAction("delete");
      return;
    }
    const direction = {
      arrowleft: [-1, 0],
      arrowright: [1, 0],
      arrowup: [0, 1],
      arrowdown: [0, -1],
    }[key];
    if (direction && s.pathLocked?.(s.activeId)) return;
    if (direction && !(s.active()?.kind === "path" && s.selection.size) && s.treeSelection.size) {
      // No anchors selected: arrows move the selected items themselves.
      consume();
      s.pointer.commit();
      if (!nudge) {
        if (!s.gesture.begin()) return;
        nudge = { frame: s.localFrame(), target: s.activeId };
        s.pathController?.beginGesture({ kind: "nudge" });
      }
      try {
        if (!xf.nudge(s, [...s.treeSelection].filter(id => !s.pathLocked?.(id)), g.mul(direction, event.shiftKey ? 10 : 1))) finishNudge(true);
      } catch (error) {
        finishNudge(true);
        s.message(error.message);
      }
      return;
    }
    if (direction && s.active()?.kind === "path" && s.selection.size) {
      consume();
      s.pointer.commit();
      if (!nudge) {
        if (!s.gesture.begin()) return;
        nudge = { frame: s.localFrame(), target: s.activeId };
        s.pathController?.beginGesture({ kind: "nudge" });
      }
      const item = s.active(),
        points = s.pathPoints(),
        delta = g.mul(direction, event.shiftKey ? 10 : 1);
      try {
        points.forEach((vertex, i) => {
          const id = item.vertexIds[i];
          if (s.selection.has(selectionKey(id)))
            vertex.point = g.add(vertex.point, delta);
          else
            for (const side of ["in", "out"])
              if (s.selection.has(selectionKey(id, side)))
                points[i] = g.handle(
                  points[i],
                  side,
                  g.add(vertex[side], delta),
                  item.vertexModes[id] || "corner",
                );
        });
        s.setPoints(points);
      } catch (error) {
        finishNudge(true);
        s.message(error.message);
      }
    }
  }
  function keyup(event) {
    if (event.code === "Space" && !s.pathInput) {
      s.space = false;
      if (!isComposingEvent(event) && !isEditableTarget(event.target)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }
    if (event.key.startsWith("Arrow")) finishNudge();
  }
  // Losing focus ends a nudge but keeps it; only Escape and undo roll back.
  function blur() {
    s.space = false;
    finishNudge();
    s.closeMenu();
  }
  function context(event) {
    if (event.target !== s.canvas) return;
    event.preventDefault();
    event.stopPropagation();
    if (!s.valid()) return;
    s.pointer.commit();
    const r = s.canvas.getBoundingClientRect(),
      point = [event.clientX - r.left, event.clientY - r.top];
    const vertex = s.pointer.contextTarget?.(point);
    const entry = vertex ? null : s.canvasApi.itemAt(point);
    if (vertex && vertex.pathId !== s.activeId) {
      s.pathController.activate(s.sharedPathHost, vertex.pathId);
    } else if (entry) {
      const target = pickTarget(s.layer.contents, entry.item.id, s.treeSelection);
      if (!s.treeSelection.has(target)) s.selectItem(target);
    } else if (!vertex && s.tool === "select" && !s.selection.size) s.clearSelection();
    s.openItemMenu(event.clientX, event.clientY, point, vertex);
  }
  const keyRoot = s.canvas;
  keyRoot.addEventListener("keydown", keydown, true);
  keyRoot.addEventListener("keyup", keyup, true);
  root.addEventListener("contextmenu", context);
  const focusout = () =>
    s.window.queueMicrotask(() => {
      // A pointer drag keeps running under pointer capture even if another
      // element takes focus mid-drag; it ends on release.
      if (!keyRoot.contains(s.document.activeElement) && !menu.element?.contains(s.document.activeElement)) blur();
    });
  keyRoot.addEventListener("focusout", focusout);
  s.window.addEventListener("blur", blur);
  const keys = s.pathKeyState && createPathKeyControls(s.document, () => ({
    state: s, id: s.active()?.kind === "path" ? s.activeId : null,
  }));
  if (keys) {
    keys.element.classList.add("zoidium-path-keys-overlay");
    keyRoot.parentElement.appendChild(keys.element);
  }
  return {
    check() {
      keys?.update();
      if (
        nudge &&
        (nudge.frame !== s.localFrame() || nudge.target !== s.activeId)
      )
        finishNudge();
    },
    dispose() {
      blur();
      keyRoot.removeEventListener("keydown", keydown, true);
      keyRoot.removeEventListener("keyup", keyup, true);
      root.removeEventListener("contextmenu", context);
      keyRoot.removeEventListener("focusout", focusout);
      s.window.removeEventListener("blur", blur);
      keys?.element.remove();
    },
  };
}
const PATH_CONTROL = "[data-zoidium-path-control], .zoidium-masks button";
const GRAPH = ".g2-editor, .g2-host";

function installPathShortcuts({ paths, viewport, document, window, session, routeTool, suspendPen, exitMask, maskActive }) {
  let composing = false;
  const within = (root, target) => !!target && root.contains(target);
  const isScope = target => within(viewport.el, target) || !!target?.closest?.(PATH_CONTROL);
  function focusOptions(target = document.activeElement, button = false) {
    const active = document.activeElement;
    const graphFocused = !!(active?.closest?.(GRAPH) || target?.closest?.(GRAPH));
    const viewportFocused = !graphFocused && !isEditableTarget(active) && !isEditableTarget(target) &&
      (button ? isScope(target) : isScope(active) && isScope(target));
    return { viewportFocused, graphFocused, composing };
  }
  function apply(result, s) {
    switch (result.action) {
      case "select-pen": case "select-points": case "temporary-select": case "restore-tool":
        routeTool(result.tool);
        break;
      case "exit-mask":
        exitMask?.();
        break;
      case "defer-to-layer":
        if (paths.controller.tool !== "select") paths.controller.setTool("select");
        if (maskActive?.()) exitMask?.();
        else routeTool("select");
        break;
      case "cancel-gesture":
        s?.pointer.cancel();
        s?.finishNudge(true);
        break;
      case "finish-drawing":
        if (s) { s.penFinished = true; s.refresh(); }
        break;
      case "delete-vertices":
        s?.deleteAnchors();
        break;
      case "blocked-locked":
        s?.message(result.message);
        break;
      case "defer-to-native":
        if (result.reason === "native-command" && result.key === "t") suspendPen?.();
        break;
    }
  }
  function dispatch(event, button = false) {
    if (event.defaultPrevented || !viewport.enabled) return;
    const s = session(), controller = paths.controller;
    if (s) s.pathShortcuts = shortcuts;
    const options = focusOptions(event.target, button);
    const selected = viewport.objects?.length === 1 ? viewport.objects[0] : null;
    const host = s?.sharedPathHost || paths.hostForLayer(selected?.object || selected);
    const activeHere = !!host && controller.activeHost === host && host.hasPath(controller.activePathId);
    if (options.viewportFocused && !composing && !isComposingEvent(event) && s) {
      if (!controller.ownsFocus()) controller.claimFocus();
    } else if (controller.ownsFocus()) controller.releaseFocus();
    const result = paths.input.handleKeyDown(event, {
      ...options,
      activeHere: activeHere || !!s && !!controller.gesture,
      maskEditing: !!maskActive?.(),
      selectedAnchors: s && activeHere ? [...s.selection].filter(key => !selectionPart(key).side).length : 0,
      locked: activeHere && host.isLocked(controller.activePathId),
    });
    if (result.action === "defer-to-viewport" && within(viewport.el, document.activeElement) &&
        within(viewport.el, event.target) && s?.pointer.setSpaceHeld?.(true)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    apply(result, s);
    return result;
  }
  const down = event => dispatch(event);
  const up = event => {
    const s = session();
    if (event.code === "Space" || event.key === " " || event.key === "Spacebar") s?.pointer.setSpaceHeld?.(false);
    apply(paths.input.handleKeyUp(event), s);
  };
  const blur = () => {
    paths.controller.releaseFocus();
    const s = session();
    s?.pointer.commit();
    s?.pointer.setSpaceHeld?.(false);
    s?.finishNudge();
    apply(paths.input.handleBlur(), s);
  };
  const windowBlur = () => { composing = false; blur(); };
  const focusin = event => {
    const controller = paths.controller;
    if (session() && focusOptions(event.target).viewportFocused && !composing && !controller.ownsFocus()) controller.claimFocus();
  };
  const focusout = event => {
    if (isScope(event.target) && !focusOptions(event.relatedTarget).viewportFocused) blur();
  };
  const compositionStart = () => {
    composing = true;
    session()?.pointer.setSpaceHeld?.(false);
  };
  const compositionEnd = () => { composing = false; };
  const viewportPress = event => {
    if ((event.target === viewport.canvas || event.target === viewport.el) && !isEditableTarget(event.target)) {
      viewport.el.focus({ preventScroll: true });
    }
  };
  const hadTabIndex = viewport.el.hasAttribute("tabindex");
  if (!hadTabIndex) viewport.el.tabIndex = -1;
  viewport.el.addEventListener("pointerdown", viewportPress, true);
  document.addEventListener("keydown", down, true);
  document.addEventListener("keyup", up, true);
  document.addEventListener("focusin", focusin, true);
  document.addEventListener("focusout", focusout, true);
  document.addEventListener("compositionstart", compositionStart, true);
  document.addEventListener("compositionend", compositionEnd, true);
  window.addEventListener("blur", windowBlur);
  const shortcuts = {
    allows(event) {
      const options = focusOptions(event.target);
      return options.viewportFocused && !options.composing;
    },
    tool(key, event) {
      // Native toolbar buttons call the same dispatcher as the keyboard.
      const target = event.currentTarget;
      return dispatch({ key, target, ctrlKey: event.ctrlKey, metaKey: event.metaKey,
        altKey: event.altKey, shiftKey: event.shiftKey }, true);
    },
    dispose() {
      blur();
      viewport.el.removeEventListener("pointerdown", viewportPress, true);
      if (!hadTabIndex) viewport.el.removeAttribute("tabindex");
      document.removeEventListener("keydown", down, true);
      document.removeEventListener("keyup", up, true);
      document.removeEventListener("focusin", focusin, true);
      document.removeEventListener("focusout", focusout, true);
      document.removeEventListener("compositionstart", compositionStart, true);
      document.removeEventListener("compositionend", compositionEnd, true);
      window.removeEventListener("blur", windowBlur);
    },
  };
  return shortcuts;
}
module.exports = { installActions, installPathShortcuts, createPathKeyControls };
