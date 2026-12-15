(function installPropertyHistory(global) {
  "use strict";

  const Properties = global.PZ?.ui?.properties;
  if (Properties && !Properties.getStoredValue) {
    // set() writes a stored key, while get() can interpolate or evaluate an
    // expression. History must retain the value that set() actually replaces.
    function getStoredValue(property, frame) {
      // A derived property (for example a field of view computed from the focal
      // length) keeps no value of its own. Its setter takes what get() returns.
      if (property.zoidiumDerived) return JSON.parse(JSON.stringify(property.get(frame)));
      if (property.objects) return Array.from(property.objects, child => getStoredValue(child, frame));
      if (property.keyframes && typeof property.getClosestKeyframeIndex === "function") {
        return JSON.parse(JSON.stringify(property.keyframes[property.getClosestKeyframeIndex(frame)].value));
      }
      return JSON.parse(JSON.stringify(property.get(frame)));
    }
    Properties.getStoredValue = getStoredValue;
    const setValue = Properties.prototype.setValue;
    Properties.prototype.setValue = function (command) {
      if (command.oldValue === undefined) {
        const property = this.editor.project.addressLookup(command.property);
        command = { ...command, oldValue: getStoredValue(property, command.frame) };
      }
      return setValue.call(this, command);
    };
  }

  // A default can be a function that writes the property itself, for example the
  // two keyframes of a clip's Time. CM3's reset() ran it outside the history and
  // on top of the old keyframes, so undo could not bring those back.
  const reset = Properties?.prototype?.reset;
  if (typeof reset === "function" && !reset.__zoidiumComputedDefaults) {
    Properties.prototype.reset = function resetComputedDefault(property) {
      const write = property?.objects ? null : property?.getDefaultValue?.();
      if (typeof write !== "function") return reset.apply(this, arguments);
      const address = property.getAddress();
      if (!property.keyframes) {
        const oldValue = Properties.getStoredValue(property, 0);
        write(property);
        this.setValue({ property: address, frame: 0, oldValue });
        return;
      }
      const list = property.keyframes, current = list.splice(0, list.length);
      let defaults;
      try { write(property); }
      finally { defaults = list.splice(0, list.length); list.push(...current); }
      for (const { frame } of current.reverse()) this.deleteKeyframe({ property: address, frame });
      if (property.animated) this.setAnimated({ property: address, animated: false });
      for (const data of defaults) this.createKeyframe({ property: address, data });
    };
    Properties.prototype.reset.__zoidiumComputedDefaults = true;
  }

  // An expression makes its property count as animated, also in the saved data.
  // A property that only had an expression came back as animated after the clip
  // was restored or the project reopened. Save its own state instead, and store
  // that state for undo.
  const Keyframes = global.PZ?.property?.dynamic?.keyframes?.prototype;
  if (Keyframes && !Keyframes.toJSON.__zoidiumOwnAnimated) {
    const { toJSON, load } = Keyframes;
    Keyframes.toJSON = function toJSONWithOwnAnimated() {
      const data = toJSON.apply(this, arguments);
      if (this.expression) data.animated = Boolean(this._animated);
      return data;
    };
    Keyframes.toJSON.__zoidiumOwnAnimated = true;
    Keyframes.load = function loadOwnAnimated(data) {
      const result = load.apply(this, arguments);
      // Undo can pass a deleted property, and older projects hold the text of
      // the expression as the animated state.
      const own = data instanceof global.PZ.property.dynamic.keyframes ? data._animated : this._animated;
      if (this._animated && this._animated !== own || own && own !== true) this._animated = Boolean(own);
      return result;
    };
    const setAnimated = Properties?.prototype?.setAnimated;
    if (setAnimated) Properties.prototype.setAnimated = function setOwnAnimated(command) {
      const before = this.editor.project.addressLookup(command.property)._animated;
      const result = setAnimated.apply(this, arguments);
      const operation = this.editor.history.operation, inverse = operation?.[operation.length - 1]?.params;
      if (inverse && before !== undefined) inverse.animated = Boolean(before);
      return result;
    };
  }

  // Joining the two handles of a keyframe recomputes the second one from the
  // first with sin() and cos(), so undoing a split left 1e-15 for 0. Keep the
  // handles that were there.
  const setContinuousTangent = Properties?.prototype?.setContinuousTangent;
  if (typeof setContinuousTangent === "function" && !setContinuousTangent.__zoidiumExactHandles) {
    Properties.prototype.setContinuousTangent = function setTangentWithExactHandles(command) {
      const property = this.editor.project.addressLookup(command.property), key = property.getKeyframe(command.frame);
      const handles = key && [key.controlPoints[0].slice(), key.controlPoints[1].slice()];
      const operation = this.editor.history.operation, start = operation?.length;
      const result = setContinuousTangent.apply(this, arguments);
      if (command.controlPoints) {
        key.controlPoints[0].splice(0, 2, ...command.controlPoints[0]);
        key.controlPoints[1].splice(0, 2, ...command.controlPoints[1]);
        property.onKeyframeChanged.update(key);
      }
      const inverse = operation?.length > start ? operation[operation.length - 1].params : null;
      if (inverse && handles) inverse.controlPoints = handles;
      return result;
    };
    Properties.prototype.setContinuousTangent.__zoidiumExactHandles = true;
  }

  // Resetting the properties of a layer or a clip also reset the ones that the
  // panel does not show. The layer's resolution became zero, so the layer
  // disappeared, and an image layer, a model or a clip lost its file.
  const resetAll = Properties?.prototype?.resetAll;
  if (typeof resetAll === "function" && !resetAll.__zoidiumShownOnly) {
    Properties.prototype.resetAll = function resetShownProperties(list) {
      const PZ = global.PZ, owner = PZ.propertyList && list instanceof PZ.propertyList ? list.parentObject : null;
      if (![PZ.clip, PZ.layer, PZ.object3d].some(Type => typeof Type === "function" && owner instanceof Type)) {
        return resetAll.apply(this, arguments);
      }
      return resetAll.call(this, Array.from(list).filter(property => property === list.name
        || property.definition.visible !== false && !property.definition.readOnly));
    };
    Properties.prototype.resetAll.__zoidiumShownOnly = true;
  }

  // Undo and redo run their commands inside an open operation. A command that
  // throws leaves it open, and then neither of them works again. Take the partial
  // step back and keep the entry for another try: the object it edits may still be
  // loading. An entry that fails twice is dropped, so it cannot block older steps.
  // A held key tries again within milliseconds, so those tries do not count while
  // an object loads, unless the loading never ends.
  const History = global.PZ?.ui?.history;
  const firstFailure = new WeakMap(), longestLoading = 5000;
  function recoverHistory(history, stack, entry, method, error) {
    const partial = history.operation || [];
    history.operation = [];
    try { for (let index = partial.length - 1; index >= 0; index--) partial[index].execute(); }
    catch (_rollbackError) { /* The original failure is the one to report. */ }
    history.operation = null;
    const now = Date.now(), first = firstFailure.get(entry);
    if (first === undefined) firstFailure.set(entry, now);
    if (first === undefined || now - first < longestLoading && history.zoidiumIsLoading?.()) stack.push(entry);
    console.error(`[Zoidium] ${method} failed:`, error);
  }
  for (const [method, stackName] of [["undo", "undoStack"], ["redo", "redoStack"]]) {
    const original = History?.prototype?.[method];
    if (typeof original !== "function" || original.__zoidiumGuarded) continue;
    const guarded = function guardedHistoryStep() {
      const stack = this[stackName];
      if (!stack?.length || this.operation !== null) return original.apply(this, arguments);
      const entry = stack.pop();
      stack.push(entry);
      try { return original.apply(this, arguments); }
      catch (error) {
        recoverHistory(this, stack, entry, method, error);
        return undefined;
      }
    };
    guarded.__zoidiumGuarded = true;
    History.prototype[method] = guarded;
  }

  // A property edit ends in editFinish, which writes the value and then closes
  // the history operation. If the write throws, that close never runs and the
  // open operation swallows every later edit, so undo and redo stop working.
  // Guard both editFinish and Input.prototype.dragEnd so inputs bound before
  // installation also discard the leaked operation and restore the body cursor.
  let lastEditHistory = null;
  // { row, property, controls } of the edit between editStart and editFinish.
  let openEdit = null;
  function historyForControl(element) {
    return element?.parentElement?.closest?.("ul")?.pz_controls?.editor?.history || lastEditHistory;
  }
  function discardOpenHistory(element) {
    const history = historyForControl(element);
    lastEditHistory = null;
    if (!history || history.operation === null) return;
    try {
      history.discardOperation();
    } catch (_discardError) {
      // Force-clear as a last resort if discardOperation itself fails.
      history.operation = null;
    }
  }

  // A property's change handler can rebuild the panel that holds the input. The
  // detached row no longer leads to its panel, so CM3's editFinish throws and the
  // edit would be discarded. Close it with the panel remembered by editStart.
  function finishDetachedEdit(element, property, unchanged) {
    const row = element?.parentElement, edit = openEdit;
    if (!edit || !row || edit.row !== row || edit.property !== property) return false;
    if (row.closest?.("ul")?.pz_controls) return false;
    const { editor, propertyOps } = edit.controls;
    if (!editor?.history?.operation || !propertyOps) return false;
    let inProject = false;
    try { inProject = property.parentProject === editor.project; } catch (_detached) {}
    const frame = row.pz_frame, oldValue = row.pz_oldValue;
    delete row.pz_frame; delete row.pz_oldValue; delete row.pz_normalized;
    if (!inProject) { editor.history.discardOperation(); return true; }
    propertyOps.setValue({ property: property.getAddress(), frame, oldValue });
    if (unchanged) editor.history.discardOperation();
    else editor.history.finishOperation();
    return true;
  }

  const Controls = global.PZ?.ui?.controls;
  if (Controls && typeof Controls.editStart === "function" && !Controls.editStart.__zoidiumGuarded) {
    const editStart = Controls.editStart;
    const guardedStart = function guardedEditStart(property, noLink) {
      const controls = this?.parentElement?.closest?.("ul")?.pz_controls || null;
      lastEditHistory = controls?.editor?.history || null;
      openEdit = controls ? { row: this.parentElement, property, controls } : null;
      return editStart.call(this, property, noLink);
    };
    guardedStart.__zoidiumGuarded = true;
    Controls.editStart = guardedStart;
  }
  if (Controls && typeof Controls.editFinish === "function" && !Controls.editFinish.__zoidiumGuarded) {
    const editFinish = Controls.editFinish;
    const guarded = function guardedEditFinish(property, unchanged) {
      try {
        const result = finishDetachedEdit(this, property, unchanged)
          ? undefined : editFinish.call(this, property, unchanged);
        lastEditHistory = null;
        return result;
      } catch (error) {
        discardOpenHistory(this);
        // User-facing text stays English; this is a recovery diagnostic.
        console.error("[Zoidium] Property edit failed:", error);
        return undefined;
      } finally {
        openEdit = null;
      }
    };
    guarded.__zoidiumGuarded = true;
    Controls.editFinish = guarded;
  }

  // The number input sets the body cursor to "move" on drag start and clears
  // it at the end of the same handler. Any throw above that line leaves the
  // cursor stuck, and pre-bound editFinish copies bypass the static wrapper
  // above, so close any leaked operation and always reset the cursor here.
  const Input = global.PZ?.ui?.input;
  if (Input?.prototype && typeof Input.prototype.dragEnd === "function" && !Input.prototype.dragEnd.__zoidiumGuarded) {
    const dragEnd = Input.prototype.dragEnd;
    const guarded = function guardedDragEnd(event) {
      try {
        return dragEnd.call(this, event);
      } catch (error) {
        discardOpenHistory(this?.ctx?.el);
        throw error;
      } finally {
        if (typeof document !== "undefined" && document.body?.style) document.body.style.cursor = "";
      }
    };
    guarded.__zoidiumGuarded = true;
    Input.prototype.dragEnd = guarded;
  }
})(typeof window !== "undefined" ? window : globalThis);
