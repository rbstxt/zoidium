"use strict";

const { splitHandles, SPLINE_DEFAULT_POINT_POSITIONS: arch } = require("./spline-math.js");

// Keep complete axis tracks when the following points change numbers.
// Resolve the address again on undo, since the object can be deleted and restored.
function replacePoints(editor, create, address, start, records) {
  const owner = editor.project.addressLookup(address);
  const p = owner.properties;
  const previous = [];
  for (let i = start; i <= owner.activePointCount(); i++) previous.push(p["point" + i]);
  const saved = JSON.parse(JSON.stringify(previous));
  editor.history.pushCommand(() => replacePoints(editor, create, address, start, saved));
  const changed = {};
  records.forEach((data, i) => {
    const point = create(start + i);
    point.load(data);
    changed["point" + (start + i)] = point;
  });
  p.points.set(start - 1 + records.length);
  p.addAll(changed);
}

function nearest(sample, project, cursor, spans, radius) {
  let best = null, a = project(sample(0));
  const steps = spans * 24;
  for (let i = 1; i <= steps; i++) {
    const b = project(sample(i / steps));
    if (a && b) {
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((cursor.x - a.x) * dx + (cursor.y - a.y) * dy) / (dx * dx + dy * dy)));
      const distance = Math.hypot(cursor.x - a.x - dx * t, cursor.y - a.y - dy * t);
      if (distance < radius) {
        radius = distance;
        const u = (i - 1 + t) / steps;
        best = { index: Math.ceil(i / 24) + 1, value: sample(u), t: ((i - 1) % 24 + t) / 24 };
      }
    }
    a = b;
  }
  return best;
}

function install({ window, PZ, apis }, definition, limit) {
  const { CM: editor, THREE } = window;
  const { mainViewport: view, history } = editor;
  const { canvas, camera } = view;
  const fields = apis.fields;
  const ops = new PZ.ui.properties(editor);
  const create = i => PZ.property.create(definition(i));
  const objects = view.helper3d.objects;
  let owner, overlay, selected, drag, raf, oldTouch, lastDraw;
  const frame = () => editor.playback.currentFrame - owner.properties.point1.frameOffset;
  const point = i => owner.properties["point" + i];
  const position = i => point(i).get(frame()).slice();
  let pen = null;
  const buttons = new Set();
  function refreshButtons() {
    for (const ref of buttons) {
      const button = ref.deref();
      if (!button) buttons.delete(ref);
      else button.textContent = pen ? "Finish" : "Draw spline";
    }
  }
  function stopPen() {
    if (!pen) return;
    canvas.style.cursor = pen.cursor;
    view.widget3d.updateMode();
    pen = null;
    selected = null;
    refreshButtons();
  }
  const unregister = apis.propertyControls.register("geometry-plus.spline-pen", {
    type: PZ.property.type.NUMBER,
    create(property) {
      const row = PZ.ui.controls.generateInput(property);
      const button = window.document.createElement("button");
      button.type = "button";
      button.title = "Click to add points. Click the first point to close. Press Enter or Escape to finish.";
      button.style.cssText = "margin-left:8px;padding:2px 7px;color:inherit;background:#ffffff12;border:1px solid #ffffff30;border-radius:4px;cursor:pointer;font:inherit";
      button.onclick = () => {
        if (pen) return stopPen();
        view.edit = true;
        if (owner !== property.parentObject) return;
        pen = { cursor: canvas.style.cursor };
        canvas.style.cursor = "crosshair";
        view.widget3d.controls.visible = false;
        selected = null;
        refreshButtons();
      };
      buttons.add(new WeakRef(button));
      refreshButtons();
      row.append(button);
      return row;
    },
  });
  function project(value) {
    const v = new THREE.Vector3(...value).applyMatrix4(owner.threeObj.matrixWorld).project(camera);
    if (Math.abs(v.z) > 1) return null;
    return { x: (1 + v.x) * overlay.width / 2, y: (1 - v.y) * overlay.height / 2 };
  }
  const bezier = () => owner.properties.interpolation.value === "Bezier";
  function grips() {
    const result = [];
    if (!bezier()) return result;
    const handles = owner.properties.handles.value;
    for (let i = 1; i <= owner.activePointCount(); i++) {
      const pair = handles[i - 1];
      if (!pair) continue;
      const base = position(i);
      pair.forEach((offset, side) => {
        if (!offset.some(Boolean)) return;
        const value = base.map((n, axis) => n + offset[axis]);
        const screen = project(value);
        if (screen) result.push({ i, side, value, screen });
      });
    }
    return result;
  }
  function draw() {
    raf = window.requestAnimationFrame(draw);
    const rect = canvas.getBoundingClientRect(), parent = view.el.getBoundingClientRect();
    const scale = window.devicePixelRatio;
    const width = Math.round(rect.width * scale), height = Math.round(rect.height * scale);
    if (overlay.width !== width || overlay.height !== height) {
      overlay.width = width;
      overlay.height = height;
    }
    const dots = Array.from({ length: owner.activePointCount() }, (_, i) => project(position(i + 1)));
    const ends = grips();
    const key = JSON.stringify([rect.left - parent.left, rect.top - parent.top, width, height, dots, ends, selected, !!pen]);
    if (key === lastDraw) return;
    lastDraw = key;
    const ctx = overlay.getContext("2d");
    Object.assign(overlay.style, { left: rect.left - parent.left - view.el.clientLeft + "px",
      top: rect.top - parent.top - view.el.clientTop + "px", width: rect.width + "px", height: rect.height + "px" });
    ctx.clearRect(0, 0, width, height);
    ctx.lineWidth = 1.5 * scale;
    for (const { i, screen } of ends) {
      const base = dots[i - 1];
      if (!base) continue;
      ctx.strokeStyle = ctx.fillStyle = "#50e0d0";
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(screen.x, screen.y);
      ctx.stroke();
      ctx.fillRect(screen.x - 4 * scale, screen.y - 4 * scale, 8 * scale, 8 * scale);
    }
    for (let i = 1; i <= dots.length; i++) {
      const p = dots[i - 1];
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (selected === i ? 6 : 5) * scale, 0, Math.PI * 2);
      ctx.fillStyle = pen && i === 1 ? "#ffb44e" : selected === i ? "#50e0d0" : "#fff";
      ctx.strokeStyle = "#17507a";
      ctx.fill();
      ctx.stroke();
    }
  }
  function sync() {
    const next = view.renderMode && objects.length === 1 && objects[0].zoidiumSplineAt ? objects[0] : null;
    if (next === owner) return;
    if (owner) {
      finish(true);
      stopPen();
      window.cancelAnimationFrame(raf);
      overlay.remove();
      canvas.style.touchAction = oldTouch;
    }
    selected = null;
    owner = next;
    if (!owner) return;
    lastDraw = null;
    oldTouch = canvas.style.touchAction;
    canvas.style.touchAction = "none";
    overlay = fields.mountOverlay(view, "spline-overlay", "Spline points");
    overlay.style.pointerEvents = "none";
    overlay.tabIndex = -1;
    draw();
  }
  function setHandles(value) {
    ops.setValue({ property: owner.properties.handles.getAddress(), value });
  }
  function splice(index, insert, hit) {
    const handles = owner.properties.handles.value.slice();
    if (insert && hit && bezier()) {
      const next = index > owner.activePointCount() ? 1 : index;
      splitHandles(handles, index - 2, next - 1, position(index - 1), position(next), hit.t);
      setHandles(handles);
    } else if (handles.length >= index) {
      if (insert) handles.splice(index - 1, 0, null);
      else handles.splice(index - 1, 1);
      setHandles(handles);
    }
    const records = [];
    for (let i = insert ? index : index + 1; i <= owner.activePointCount(); i++) records.push(point(i));
    const data = JSON.parse(JSON.stringify(records));
    if (insert) data.unshift(undefined);
    replacePoints(editor, create, owner.getAddress(), index, data);
  }
  function consume(e) { e.preventDefault(); e.stopImmediatePropagation(); }
  function start(e) {
    // After a click elsewhere, Delete belongs to what was clicked.
    if (e.target !== canvas) selected = null;
    if (!owner || e.target !== canvas || e.button !== 0 || history.operation !== null) return;
    const rect = canvas.getBoundingClientRect(), scale = window.devicePixelRatio;
    const cursor = { x: (e.clientX - rect.left) * scale, y: (e.clientY - rect.top) * scale };
    let radius = (e.pointerType === "touch" ? 18 : 9) * scale;
    const count = owner.activePointCount();
    selected = null;
    for (let i = 1; i <= count; i++) {
      const p = project(position(i));
      if (!p) continue;
      const distance = Math.hypot(cursor.x - p.x, cursor.y - p.y);
      if (distance < radius) { selected = i; radius = distance; }
    }
    let grip;
    if (!pen) for (const end of grips()) {
      const distance = Math.hypot(cursor.x - end.screen.x, cursor.y - end.screen.y);
      if (distance < radius) { selected = end.i; grip = end; radius = distance; }
    }
    const time = frame();
    // The first click replaces only the unanimated starter arch. Keep two
    // coincident points until the second click meets the minimum point count.
    const first = pen && !owner.properties.handles.value.some(Boolean) && count === arch.length && arch.every((v, i) =>
      !point(i + 1).animated && position(i + 1).every((n, axis) => n === v[axis]));
    const last = pen && position(count);
    const second = pen && count === 2 && !point(2).animated && position(1).every((n, i) => n === last[i]);
    const closed = owner.properties.closed;
    if (pen && !first && !second && selected === 1) {
      consume(e);
      if (!closed.expression && !closed.get(time)) {
        history.startOperation();
        ops.startEdit(closed, time);
        ops.setValue({ property: closed.getAddress(), frame: time, value: 1 });
        history.finishOperation();
      }
      stopPen();
      return;
    }
    if (pen && count === limit) { consume(e); stopPen(); return; }
    const hit = pen
      ? { index: first ? 1 : second ? 2 : count + 1, value: first ? [0, 0, 0] : last }
      : !selected && count < limit && nearest(owner.zoidiumSplineAt(time), project, cursor,
        closed.get(time) ? count : count - 1, radius);
    if (!selected && !hit) return;
    consume(e);
    const world = Array.from(owner.threeObj.matrixWorld.elements);
    const local = fields.invertMatrix(world);
    if (!local) return;
    const cameraWorld = Array.from(camera.matrixWorld.elements);
    const inverse = new THREE.Matrix4().getInverse(camera.projectionMatrix).elements;
    const center = fields.transformPoint(world, grip?.value || hit?.value || position(selected));
    const plane = event => fields.viewPlanePoint([event.clientX, event.clientY], rect, cameraWorld, inverse, center, cameraWorld.slice(8, 11));
    const anchor = plane(e);
    if (!anchor) return;
    const value = pen ? fields.transformPoint(local, anchor) : hit ? hit.value : position(selected);
    if (hit) {
      history.startOperation();
      selected = hit.index;
      if (first) replacePoints(editor, create, owner.getAddress(), 1, [undefined, undefined]);
      else if (!second) splice(selected, true, !pen && hit);
    }
    const pull = bezier() && (pen || grip || (e.altKey && !hit));
    const property = pull && !hit ? owner.properties.handles : point(selected);
    if (property.expression || property.objects?.some(axis => axis.expression)) return;
    if (!hit) history.startOperation();
    const handles = owner.properties.handles.value;
    const oldValue = pull && !hit ? handles : position(selected);
    for (const axis of property.objects || []) ops.startEdit(axis, time);
    if (hit) property.set(value, time);
    if (first) point(2).set(value, time);
    const controls = view.widget3d.controls;
    drag = { id: e.pointerId, property, time, oldValue, value, anchor, plane, world, hit, first, pull, handles, grip, visible: controls.visible };
    controls.visible = false;
    canvas.setPointerCapture(e.pointerId);
  }
  function move(e) {
    if (drag?.id !== e.pointerId) return;
    consume(e);
    const d = drag, target = d.plane(e);
    if (!target) return;
    const delta = fields.localDelta(d.anchor, target, d.world);
    d.changed = delta.some(n => Math.abs(n) > 1e-8);
    if (d.pull) {
      const handles = d.handles.slice(), i = selected - 1;
      if (d.grip) {
        const pair = handles[i].slice(), side = d.grip.side;
        pair[side] = pair[side].map((v, axis) => v + delta[axis]);
        handles[i] = pair;
      } else if (d.changed) handles[i] = [delta.map(v => -v), delta];
      owner.properties.handles.set(handles);
      return;
    }
    const value = d.value.map((v, i) => v + delta[i]);
    d.property.set(value, d.time);
    if (d.first) point(2).set(value, d.time);
  }
  function finish(cancel) {
    if (!drag) return;
    const d = drag;
    drag = null;
    view.widget3d.controls.visible = d.visible;
    if (canvas.hasPointerCapture(d.id)) canvas.releasePointerCapture(d.id);
    if (history.operation === null) return;
    if (d.pull && d.hit) ops.setValue({ property: owner.properties.handles.getAddress(), oldValue: d.handles });
    ops.setValue({ property: d.property.getAddress(), frame: d.time, oldValue: d.oldValue });
    if (cancel || (!d.changed && !d.hit)) history.discardOperation();
    else history.finishOperation();
    if (cancel && d.hit) selected = null;
    if (pen && owner.activePointCount() === limit) stopPen();
  }
  function end(e) {
    if (drag?.id !== e.pointerId) return;
    move(e);
    finish(false);
  }
  function key(e) {
    if (!owner || e.isComposing || e.target.closest?.("input,textarea,select,[contenteditable=true]")) return;
    if (pen && !drag && (e.key === "Enter" || e.key === "Escape")) {
      consume(e);
      stopPen();
    } else if (e.key === "Escape" && (drag || selected)) {
      consume(e);
      if (drag) finish(true);
      else selected = null;
    } else if (selected && (e.key === "Delete" || e.key === "Backspace")) {
      consume(e);
      if (history.operation !== null || owner.activePointCount() <= 2 || !point(selected)) return;
      history.startOperation();
      splice(selected, false);
      history.finishOperation();
      selected = null;
    }
  }
  const cancel = () => finish(true);
  const blockTouch = e => { if (drag && e.target === canvas) consume(e); };
  const listeners = [[window, "pointerdown", start], [window, "pointermove", move], [window, "pointerup", end],
    [window, "pointercancel", cancel], [window, "blur", cancel], [window, "keydown", key], [canvas, "touchstart", blockTouch], [canvas, "touchmove", blockTouch]];
  for (const [target, name, fn] of listeners) target.addEventListener(name, fn, { capture: true, passive: false });
  const events = [objects.onListChanged, view.onEditChanged, editor.onProjectChanged];
  for (const event of events) event.watch(sync);
  sync();
  return () => {
    for (const event of events) event.unwatch(sync);
    for (const [target, name, fn] of listeners) target.removeEventListener(name, fn, true);
    finish(true);
    stopPen();
    unregister();
    for (const ref of buttons) ref.deref()?.remove();
    window.cancelAnimationFrame(raf);
    overlay?.remove();
    if (owner) canvas.style.touchAction = oldTouch;
  };
}

module.exports = { install, nearest, replacePoints };
