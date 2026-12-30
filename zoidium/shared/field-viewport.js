// Zoidium shared field viewport guides and dragging.
//
// Classic-script module loaded immediately after shared/fields.js. It keeps
// one reference-counted BoxHelper/generateInput3 installation for every
// plugin that exposes the shared field rows.
(function initializeFieldViewport(global) {
  "use strict";

  var fields = global.ZoidiumSharedFields;
  if (!fields) return;

  var dot = function (a, b) { return a.reduce(function (sum, v, i) { return sum + v * b[i]; }, 0); };
  var subtract = function (a, b) { return a.map(function (v, i) { return v - b[i]; }); };
  var normalize = function (a) {
    var length = Math.hypot.apply(Math, a);
    return length > 1e-10 ? a.map(function (v) { return v / length; }) : null;
  };

  function transformPoint(matrix, point) {
    var p = [point[0], point[1], point[2], 1];
    var q = [0, 1, 2, 3].map(function (row) {
      return p.reduce(function (sum, v, col) { return sum + matrix[col * 4 + row] * v; }, 0);
    });
    return q.slice(0, 3).map(function (v) { return v / q[3]; });
  }

  // Unproject through the camera that draws the helper, intersect the frozen
  // view plane, then convert points through the owner's full world inverse.
  function viewPlanePoint(screen, rect, cameraWorld, projectionInverse, center, normal) {
    if (!rect.width || !rect.height) return null;
    var x = (screen[0] - rect.left) / rect.width * 2 - 1;
    var y = 1 - (screen[1] - rect.top) / rect.height * 2;
    var near = transformPoint(cameraWorld, transformPoint(projectionInverse, [x, y, -1]));
    var far = transformPoint(cameraWorld, transformPoint(projectionInverse, [x, y, 1]));
    var direction = subtract(far, near), denominator = dot(direction, normal);
    if (Math.abs(denominator) < 1e-10) return null;
    var distance = dot(subtract(center, near), normal) / denominator;
    var point = near.map(function (v, i) { return v + direction[i] * distance; });
    return point.every(Number.isFinite) ? point : null;
  }

  function localDelta(start, end, worldMatrix) {
    var inverse = fields.invertMatrix(worldMatrix);
    return inverse ? subtract(transformPoint(inverse, end), transformPoint(inverse, start)) : null;
  }

  function localViewAxis(normal, worldMatrix) {
    var inverse = fields.invertMatrix(worldMatrix);
    if (!inverse) return null;
    var origin = transformPoint(inverse, [0, 0, 0]);
    return normalize(subtract(transformPoint(inverse, normal), origin));
  }

  function screenAngle(start, end, center) {
    var a = subtract(start, center), b = subtract(end, center);
    if (Math.hypot.apply(Math, a) < 8 || Math.hypot.apply(Math, b) < 8) return 0;
    // Screen Y points down; the view normal points toward the camera.
    return Math.atan2(a[1] * b[0] - a[0] * b[1], dot(a, b));
  }

  function rotateField(rotation, axis, angle) {
    if (Math.abs(angle) < 1e-12) return rotation.slice();
    var c = Math.cos(angle), s = Math.sin(angle);
    var spin = function (v) {
      var cross = [axis[1] * v[2] - axis[2] * v[1], axis[2] * v[0] - axis[0] * v[2], axis[0] * v[1] - axis[1] * v[0]];
      return v.map(function (n, i) { return n * c + cross[i] * s + axis[i] * dot(axis, v) * (1 - c); });
    };
    var bases = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(function (v) { return spin(fields.rotateXYZ(v, rotation)); });
    var x = bases[0], y = bases[1], z = bases[2];
    var pitch = Math.asin(Math.max(-1, Math.min(1, -x[2])));
    var regular = Math.abs(Math.cos(pitch)) > 1e-8;
    return [regular ? Math.atan2(y[2], z[2]) : 0, pitch,
      regular ? Math.atan2(x[1], x[0]) : Math.atan2(-y[0], y[1])].map(function (v) { return v * 180 / Math.PI; });
  }

  function resizeField(scale, delta) {
    var factor = Math.exp(Math.max(-12, Math.min(12, (delta[0] - delta[1]) / 150)));
    return scale.map(function (value) { return Math.max(0.01, value * factor); });
  }

  function ownerOf(root) {
    return root && (root.__zoidiumFieldOwner || root.__zoidiumEffectorOwner) || null;
  }

  function ownerProperties(owner) {
    return owner && (owner.zoidiumFieldProperties || owner.properties) || null;
  }

  // Transient editor state. No property definitions or project records are added.
  function installFieldEdit(PZ, THREE) {
    var controls = PZ.ui && PZ.ui.controls, originalInput = controls && controls.generateInput3;
    var editor = global.CM, ui = global.ZoidiumUI;
    var viewport = editor && editor.mainViewport;
    if (!originalInput || !viewport || !viewport.canvas || !ui || !ui.controls) return { isEditing: function () { return false; }, dispose: function () {} };
    var document = viewport.canvas.ownerDocument, window = document.defaultView;
    var propertyOps = new PZ.ui.properties(editor);
    var views = new Set();
    var originalCursor = viewport.canvas.style.cursor;
    var owner = null, drag = null, disposed = false;
    var hiddenControls = null;

    function selection() {
      var objects = viewport.helper3d && viewport.helper3d.objects;
      return objects && objects.length === 1 ? objects[0] : null;
    }
    function isEditing(target) { return !disposed && !!target && owner === target && selection() === target && viewport.renderMode; }
    function refresh() {
      for (var reference of views) {
        var view = reference.deref();
        if (!view) { views.delete(reference); continue; }
        view.toggle.set(isEditing(view.owner));
        view.hint.hidden = !isEditing(view.owner);
      }
      if (owner) {
        if (!hiddenControls) hiddenControls = { controls: viewport.widget3d.controls, visible: viewport.widget3d.controls.visible };
        hiddenControls.controls.visible = false;
        viewport.canvas.style.cursor = "move";
      } else {
        if (hiddenControls) hiddenControls.controls.visible = hiddenControls.visible;
        hiddenControls = null;
        viewport.canvas.style.cursor = originalCursor;
      }
    }
    function setOwner(target) {
      finish(true);
      owner = target && selection() === target && viewport.renderMode ? target : null;
      refresh();
    }
    function patchedInput(property) {
      var element = originalInput.apply(this, arguments);
      // A later wrapper can keep this function in the chain after disposal.
      if (disposed) return element;
      var target = property.parentObject;
      var props = ownerProperties(target);
      var markerOwner = target && target.threeObj && ownerOf(target.threeObj);
      if (property !== (props && props.fieldPosition) || !markerOwner) return element;
      var toggle = ui.controls.checkbox({ label: "Edit field in viewport", value: isEditing(target),
        onChange: function (enabled) { setOwner(enabled ? target : null); } });
      toggle.element.style.cssText = "grid-template-columns:minmax(0,1fr) auto;padding:3px 0;width:190px;max-width:100%";
      toggle.element.querySelector(".zoidium-field-label").style.whiteSpace = "normal";
      var hint = document.createElement("div");
      hint.textContent = "Drag to move. Shift-drag to rotate. Alt-drag to resize. Escape to cancel.";
      hint.style.cssText = "color:var(--zui-text-muted);font-size:var(--zui-font-size-small);white-space:normal;width:190px;max-width:100%;overflow-wrap:break-word";
      hint.hidden = !isEditing(target);
      element.append(toggle.element, hint);
      var view = { owner: target, toggle: toggle, hint: hint };
      // The DOM owns this view; weak references do not retain deleted objects.
      toggle.element.__zoidiumFieldView = view;
      views.add(new WeakRef(view));
      return element;
    }
    controls.generateInput3 = patchedInput;

    function consume(event) { event.preventDefault(); event.stopImmediatePropagation(); }
    function start(event) {
      if (event.button !== 0 || event.target !== viewport.canvas || !isEditing(owner) || editor.history.operation !== null) return;
      var mode = event.altKey ? "scale" : event.shiftKey ? "rotation" : "position";
      var props = ownerProperties(owner);
      var property = props[{ position: "fieldPosition", rotation: "fieldRotation", scale: "fieldScale" }[mode]];
      var axes = property.objects || [property];
      if (property.expression || axes.some(function (axis) { return axis.definition.readOnly || axis.expression; })) return;
      var frame = editor.playback.currentFrame - property.frameOffset;
      var camera = viewport.camera; // renderMode renders this camera, not the project camera.
      camera.updateMatrixWorld(true);
      owner.threeObj.updateMatrixWorld(true);
      var world = Array.from(owner.threeObj.matrixWorld.elements);
      if (!localDelta([0, 0, 0], [0, 0, 0], world)) return;
      var position = props.fieldPosition.get(frame).slice();
      var center = transformPoint(world, position);
      var cameraWorld = Array.from(camera.matrixWorld.elements);
      var normal = [cameraWorld[8], cameraWorld[9], cameraWorld[10]];
      var projectionInverse = Array.from(new THREE.Matrix4().getInverse(camera.projectionMatrix).elements);
      var rect = viewport.canvas.getBoundingClientRect();
      var screen = [event.clientX, event.clientY];
      var point = viewPlanePoint(screen, rect, cameraWorld, projectionInverse, center, normal);
      if (!point) return;
      var projected = new THREE.Vector3(center[0], center[1], center[2]).project(camera);
      var screenCenter = [rect.left + (projected.x + 1) * rect.width / 2, rect.top + (1 - projected.y) * rect.height / 2];
      var initialValue = property.get(frame).slice();
      editor.history.startOperation();
      // Vector groups have independent animated axes, just like CM3's typed row.
      for (var axis of axes) propertyOps.startEdit(axis, frame);
      drag = { target: owner, mode: mode, property: property, frame: frame, initialValue: initialValue, world: world, cameraWorld: cameraWorld, projectionInverse: projectionInverse, center: center,
        normal: normal, rect: rect, screen: screen, point: point, screenCenter: screenCenter, changed: false };
      consume(event);
    }
    function move(event) {
      if (!drag) return;
      var d = drag, screen = [event.clientX, event.clientY];
      var value;
      if (d.mode === "position") {
        var point = viewPlanePoint(screen, d.rect, d.cameraWorld, d.projectionInverse, d.center, d.normal);
        var delta = point && localDelta(d.point, point, d.world);
        if (!delta) return;
        value = d.initialValue.map(function (v, i) { return v + delta[i]; });
      } else if (d.mode === "rotation") {
        var axis = localViewAxis(d.normal, d.world);
        value = rotateField(d.initialValue, axis, screenAngle(d.screen, screen, d.screenCenter));
      } else value = resizeField(d.initialValue, screen.map(function (v, i) { return v - d.screen[i]; }));
      d.changed = value.some(function (v, i) { return Math.abs(v - d.initialValue[i]) > 1e-9; });
      d.property.set(value, d.frame);
      consume(event);
    }
    function finish(cancel) {
      if (!drag) return;
      var d = drag; drag = null;
      propertyOps.setValue({ property: d.property.getAddress(), frame: d.frame, oldValue: d.initialValue });
      if (cancel || !d.changed) editor.history.discardOperation();
      else editor.history.finishOperation();
    }
    function end(event) {
      if (!drag || event.button !== 0) return;
      move(event); finish(); consume(event);
    }
    function key(event) {
      if (event.key !== "Escape" || !owner || event.isComposing || event.keyCode === 229 ||
          (event.target && event.target.closest && event.target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])"))) return;
      if (drag) finish(true); else setOwner(null);
      consume(event);
    }
    function changed() {
      if (!owner) return;
      if (!isEditing(owner)) { setOwner(null); return; }
      var project = null;
      try { project = owner.parentProject; } catch (_detached) {}
      if (project !== editor.project) setOwner(null);
    }
    function blur() { finish(true); }
    // Capture before native camera and object controls. With the toggle off,
    // every event follows CM3's untouched path.
    viewport.canvas.addEventListener("mousedown", start, true);
    document.addEventListener("mousemove", move, true);
    document.addEventListener("mouseup", end, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("blur", blur);
    var observables = [viewport.helper3d.objects && viewport.helper3d.objects.onListChanged, viewport.onEditChanged, editor.onProjectChanged];
    for (var observable of observables) if (observable && observable.watch) observable.watch(changed);

    return { isEditing: isEditing, dispose: function () {
      if (disposed) return;
      setOwner(null); disposed = true;
      viewport.canvas.removeEventListener("mousedown", start, true);
      document.removeEventListener("mousemove", move, true);
      document.removeEventListener("mouseup", end, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", blur);
      for (var item of observables) if (item && item.unwatch) item.unwatch(changed);
      if (controls.generateInput3 === patchedInput) controls.generateInput3 = originalInput;
      for (var reference of views) {
        var view = reference.deref();
        if (view) { view.toggle.element.remove(); view.hint.remove(); }
      }
      views.clear();
    } };
  }

  // CM3 constructs BoxHelper at selection time. Field guides use that same
  // editor-only layer, never the scene's render/export layer or a separate panel.
  function installFieldHelpers(THREE, fieldEdit) {
    var Original = THREE.BoxHelper, helpers = new Set();
    if (!Original || !THREE.LineSegments || !THREE.LineBasicMaterial) return function () {};
    var ownsEdit = false;
    if (!fieldEdit) {
      fieldEdit = installFieldEdit(global.PZ || {}, THREE);
      ownsEdit = true;
    }
    function FieldHelper(root, color) {
      for (var staleHelper of helpers) if (!staleHelper.parent) {
        staleHelper.geometry.dispose(); staleHelper.material.dispose(); helpers.delete(staleHelper);
      }
      var owner = ownerOf(root);
      if (!owner) return new Original(root, color);
      var props = ownerProperties(owner);
      var geometry = new THREE.BufferGeometry();
      geometry.addAttribute("position", new THREE.BufferAttribute(new Float32Array(4096 * 3), 3));
      geometry.attributes.position.dynamic = true;
      geometry.setDrawRange(0, 0);
      var material = new THREE.LineBasicMaterial({ color: 0xffa040, depthTest: false, transparent: true, opacity: 0.8 });
      var helper = new THREE.LineSegments(geometry, material);
      helper.frustumCulled = false;
      helper.layers.set(1);
      helper.update = function () {
        var frame = owner._effectorFrame || 0;
        var field = fields.fieldForBounds(fields.fieldFromProperties(props, frame, owner._legacyField), owner._fieldBounds);
        var editing = fieldEdit.isEditing(owner);
        if (material.color && material.color.setHex) material.color.setHex(editing ? 0x50e0d0 : 0xffa040);
        var key = JSON.stringify([field, editing]);
        if (helper._fieldKey !== key) {
          helper._fieldKey = key;
          var points = fields.fieldGuidePoints(field);
          if (editing) for (var axis = 0; axis < 3; axis++) {
            for (var sign of [-1, 1]) points.push.apply(points, field.position.map(function (v, i) { return v + (i === axis ? sign * 5 : 0); }));
          }
          geometry.attributes.position.array.set(points);
          geometry.attributes.position.needsUpdate = true;
          geometry.setDrawRange(0, points.length / 3);
        }
        helper.matrixAutoUpdate = false;
        helper.matrix.copy(root.matrixWorld);
        helper.matrixWorld.copy(root.matrixWorld);
      };
      helper.onBeforeRender = helper.update;
      helper.update();
      helpers.add(helper);
      return helper;
    }
    FieldHelper.prototype = Original.prototype;
    THREE.BoxHelper = FieldHelper;
    return function () {
      if (ownsEdit) fieldEdit.dispose();
      if (THREE.BoxHelper === FieldHelper) THREE.BoxHelper = Original;
      for (var staleHelper of helpers) {
        if (staleHelper.parent) staleHelper.parent.remove(staleHelper);
        staleHelper.geometry.dispose(); staleHelper.material.dispose();
      }
      helpers.clear();
    };
  }

  var installations = [];

  function acquireViewport(PZ, THREE) {
    var record = null;
    for (var item of installations) {
      if (item.PZ === PZ && item.THREE === THREE) { record = item; break; }
    }
    if (!record) {
      var edit = installFieldEdit(PZ, THREE);
      var disposeHelpers = installFieldHelpers(THREE, edit);
      record = { PZ: PZ, THREE: THREE, edit: edit, disposeHelpers: disposeHelpers, count: 0 };
      installations.push(record);
    }
    record.count += 1;
    var released = false;
    return {
      isEditing: record.edit.isEditing,
      release: function () {
        if (released) return;
        released = true;
        record.count -= 1;
        if (record.count > 0) return;
        record.disposeHelpers();
        record.edit.dispose();
        installations.splice(installations.indexOf(record), 1);
      },
    };
  }

  fields.mountOverlay = function (viewport, className, label) {
    const canvas = viewport.canvas.ownerDocument.createElement("canvas");
    canvas.className = className;
    canvas.setAttribute("aria-label", label);
    canvas.tabIndex = 0;
    canvas.style.cssText = "position:absolute;touch-action:none;z-index:1;outline:none";
    viewport.el.append(canvas);
    return canvas;
  };

  fields.transformPoint = transformPoint;
  fields.viewPlanePoint = viewPlanePoint;
  fields.localDelta = localDelta;
  fields.localViewAxis = localViewAxis;
  fields.screenAngle = screenAngle;
  fields.rotateField = rotateField;
  fields.resizeField = resizeField;
  fields.installFieldEdit = installFieldEdit;
  fields.installFieldHelpers = installFieldHelpers;
  fields.acquireViewport = acquireViewport;
})(typeof globalThis !== "undefined" ? globalThis : this);
