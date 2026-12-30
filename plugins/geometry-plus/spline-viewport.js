"use strict";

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
        best = { index: Math.ceil(i / 24) + 1, value: sample(u) };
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
  function project(value) {
    const v = new THREE.Vector3(...value).applyMatrix4(owner.threeObj.matrixWorld).project(camera);
    if (Math.abs(v.z) > 1) return null;
    return { x: (1 + v.x) * overlay.width / 2, y: (1 - v.y) * overlay.height / 2 };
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
    const key = JSON.stringify([rect.left - parent.left, rect.top - parent.top, width, height, dots, selected]);
    if (key === lastDraw) return;
    lastDraw = key;
    const ctx = overlay.getContext("2d");
    Object.assign(overlay.style, { left: rect.left - parent.left - view.el.clientLeft + "px",
      top: rect.top - parent.top - view.el.clientTop + "px", width: rect.width + "px", height: rect.height + "px" });
    ctx.clearRect(0, 0, width, height);
    ctx.lineWidth = 1.5 * scale;
    for (let i = 1; i <= dots.length; i++) {
      const p = dots[i - 1];
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (selected === i ? 6 : 5) * scale, 0, Math.PI * 2);
      ctx.fillStyle = selected === i ? "#50e0d0" : "#fff";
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
  function splice(index, insert) {
    const records = [];
    for (let i = insert ? index : index + 1; i <= owner.activePointCount(); i++) records.push(point(i));
    const data = JSON.parse(JSON.stringify(records));
    if (insert) data.unshift(undefined);
    replacePoints(editor, create, owner.getAddress(), index, data);
  }
  function consume(e) { e.preventDefault(); e.stopImmediatePropagation(); }
  function start(e) {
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
    const time = frame();
    const hit = !selected && count < limit && nearest(owner.zoidiumSplineAt(time), project, cursor,
      owner.properties.closed.get(time) ? count : count - 1, radius);
    if (!selected && !hit) return;
    consume(e);
    const world = Array.from(owner.threeObj.matrixWorld.elements);
    if (!fields.invertMatrix(world)) return;
    const cameraWorld = Array.from(camera.matrixWorld.elements);
    const inverse = new THREE.Matrix4().getInverse(camera.projectionMatrix).elements;
    const value = hit ? hit.value : position(selected);
    const center = fields.transformPoint(world, value);
    const plane = event => fields.viewPlanePoint([event.clientX, event.clientY], rect, cameraWorld, inverse, center, cameraWorld.slice(8, 11));
    const anchor = plane(e);
    if (!anchor) return;
    if (hit) {
      history.startOperation();
      selected = hit.index;
      splice(selected, true);
    }
    const property = point(selected);
    if (property.expression || property.objects.some(axis => axis.expression)) return;
    if (!hit) history.startOperation();
    const oldValue = position(selected);
    for (const axis of property.objects) ops.startEdit(axis, time);
    if (hit) property.set(value, time);
    const controls = view.widget3d.controls;
    drag = { id: e.pointerId, property, time, oldValue, value, anchor, plane, world, hit, visible: controls.visible };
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
    d.property.set(d.value.map((v, i) => v + delta[i]), d.time);
  }
  function finish(cancel) {
    if (!drag) return;
    const d = drag;
    drag = null;
    view.widget3d.controls.visible = d.visible;
    if (canvas.hasPointerCapture(d.id)) canvas.releasePointerCapture(d.id);
    if (history.operation === null) return;
    ops.setValue({ property: d.property.getAddress(), frame: d.time, oldValue: d.oldValue });
    if (cancel || (!d.changed && !d.hit)) history.discardOperation();
    else history.finishOperation();
  }
  function end(e) {
    if (drag?.id !== e.pointerId) return;
    move(e);
    finish(false);
  }
  function key(e) {
    if (!owner || e.isComposing || e.target.closest?.("input,textarea,select,[contenteditable=true]")) return;
    if (e.key === "Escape" && (drag || selected)) {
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
    [window, "pointercancel", cancel], [window, "blur", cancel], [window, "keydown", key], [canvas, "touchstart", blockTouch]];
  for (const [target, name, fn] of listeners) target.addEventListener(name, fn, { capture: true, passive: false });
  const events = [objects.onListChanged, view.onEditChanged, editor.onProjectChanged];
  for (const event of events) event.watch(sync);
  sync();
  return () => {
    for (const event of events) event.unwatch(sync);
    for (const [target, name, fn] of listeners) target.removeEventListener(name, fn, true);
    finish(true);
    window.cancelAnimationFrame(raf);
    overlay?.remove();
    if (owner) canvas.style.touchAction = oldTouch;
  };
}

module.exports = { install, nearest, replacePoints };
