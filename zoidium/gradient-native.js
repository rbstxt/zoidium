(function (global) {
  "use strict";
  const api = global.ZoidiumGradientEditor, M = global.ZoidiumGradientModel, C = global.PZ.ui.controls;
  const original = C.generateGradientInput;
  const reported = new WeakSet();
  function warn(property, error) {
    if (reported.has(property)) return;
    reported.add(property);
    console.warn("[Zoidium] Gradient control failed", error);
  }
  function propertyControl(property, options = {}) {
    const doc = global.document, box = doc.createElement("div"), anchor = doc.createElement("span");
    box.className = "editbox zge-property"; anchor.hidden = true; box.append(anchor);
    // addAll notifies open panels before load initializes the new properties.
    // Show an empty preview until the value arrives; do not write a default.
    const read = options.read || (() => ({ stops: property.get(box.pz_frame) ?? [] }));
    const write = options.write || (value => property.set(value.stops.map(s => ({ position: s.position, color: typeof s.color === "string" ? s.color : M.rgba(s.color) }))));
    let active = false, before, shown, history = null;
    function closeFailedOperation(target) {
      if (!target || target.operation === null) return;
      try {
        if (typeof target.discardOperation === "function") target.discardOperation();
        if (target.operation !== null) target.operation = null;
      } catch (_error) {
        try { target.operation = null; } catch (_assignError) { /* nothing else to clear */ }
      }
    }
    function readShown() {
      try { shown = JSON.stringify(read()); } catch (error) { warn(property, error); }
    }
    const widget = api.create({ ...options, document: doc, value: read(), readOnly: !!(property.definition.readOnly || property.animated && property.expression),
      onStart() {
        const candidate = box.closest("ul")?.pz_controls?.editor.history;
        if (!candidate || candidate.operation !== null) return false;
        let snapshot;
        try { snapshot = M.clone(property.get() ?? []); } catch (error) { warn(property, error); return false; }
        history = candidate; before = snapshot; active = true;
        try { C.editStart.call(anchor, property); }
        catch (error) {
          active = false;
          try { if (history.operation !== null) C.editFinish.call(anchor, property, true); } catch (_finishError) { /* fall back to discarding */ }
          closeFailedOperation(history);
          throw error;
        }
        return true;
      },
      onInput(value) {
        if (!active) return;
        write(value, box.pz_frame);
        readShown();
      },
      onFinish(cancel) {
        if (!active) return;
        active = false;
        if (cancel) {
          try { property.set(before, box.pz_frame); } catch (error) { warn(property, error); }
        }
        try { C.editFinish.call(anchor, property, cancel); } catch (error) { warn(property, error); }
        closeFailedOperation(history);
        history = null;
        readShown();
      },
    });
    box.append(widget.element);
    box.pz_update = frame => {
      box.pz_frame = frame;
      try {
        const value = read(), key = JSON.stringify(value);
        if (!active && key !== shown) { widget.set(value); shown = key; }
      } catch (error) { warn(property, error); }
    };
    box.pz_update(); return box;
  }
  function replacement(property) {
    if (!classic) {
      try { return propertyControl(property, { advanced: false, sampleColor: M.nativeSample }); }
      catch (error) { warn(property, error); }
    }
    return original.apply(this, arguments);
  }
  let classic;
  api.propertyControl = propertyControl;
  api.setClassic = flag => {
    flag = !!flag;
    if (classic === flag) return;
    classic = flag;

    global.ZoidiumUI.refreshEditors?.();
  };
  api.isClassic = () => classic;
  C.generateGradientInput = replacement;
  api.setClassic(false);
})(window);
