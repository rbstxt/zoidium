"use strict";

// Magic Looks setup window body: look presets, tool chain and parameter
// sections, including the rebuilding timer and cleanup.

module.exports = function createSetupWindow(deps) {
  const {
    state, readProp, readNum, round, make, controls,
    readChain, chainWrite, toolEnableKey, presetWrites, resetWrites, snapshotMs,
  } = deps;
  const { buildHsl, buildParams, buildWheels, buildCurves, buildScurve, buildFourway } = controls;


// Window body. Returns a cleanup that destroys widgets and listeners.
function buildBody(body, effect, session, view, handle) {
  if (effect.looksInstances) {
    const require = ZoidiumPluginApis.modules.createRequire(state.getAsset, { root: "./plugins/magic-looks/" });
    return require("./looks-instance-ui.js").mount({ state, body, effect, session, view,
      custom: { buildCurves, buildScurve, buildWheels, buildFourway,
        lut: { readProp, readNum, round, make } } });
  }
  const Looks = state.Looks;
  const ctl = state.ui.controls;
  const root = make("div", "lk-root");
  body.appendChild(root);
  let widgets = [];
  let busy = false;
  let lastSig = "";
  let disposed = false;

  function destroyWidgets() {
    widgets.forEach(function (w) { if (w && w.destroy) w.destroy(); });
    widgets = [];
  }

  function historySig() {
    const h = state.editor && state.editor.history;
    if (!h || !h.undoStack || !h.redoStack) return "";
    return h.undoStack.length + "/" + h.redoStack.length;
  }

  session.onCommit = function () { lastSig = historySig(); };

  function afterCommit() {
    rebuild();
  }

  function section(title, collapsed) {
    return ctl.section({ title: title, collapsed: !!collapsed });
  }

  function lookSection() {
    const sec = section("Look");
    const filter = view.filter;
    const groups = [];
    Looks.tools.PRESETS.forEach(function (p) {
      if (groups.indexOf(p.group) < 0) groups.push(p.group);
    });
    const listBox = make("div");
    function renderList() {
      const items = Looks.tools.PRESETS.filter(function (p) {
        if (filter.group !== "All" && p.group !== filter.group) return false;
        if (filter.text && p.name.toLowerCase().indexOf(filter.text) < 0) return false;
        return true;
      }).map(function (p) { return { id: p.id, title: p.name, detail: p.group }; });
      listBox.textContent = "";
      const list = ctl.list({
        items: items,
        value: view.look,
        emptyText: "No looks match.",
        onSelect: function (id) {
          const preset = Looks.tools.PRESETS.filter(function (p) { return p.id === id; })[0];
          if (!preset) return;
          view.look = id;
          session.commit(presetWrites(effect, preset));
          afterCommit();
        },
      });
      listBox.appendChild(list.element);
    }
    sec.body.appendChild(ctl.text({
      label: "Filter",
      placeholder: "Search looks",
      value: filter.text,
      onInput: function (v) {
        filter.text = String(v || "").trim().toLowerCase();
        renderList();
      },
    }).element);
    sec.body.appendChild(ctl.select({
      label: "Group",
      value: filter.group,
      options: [{ value: "All", label: "All" }].concat(groups.map(function (g) { return { value: g, label: g }; })),
      onChange: function (v) {
        filter.group = v;
        renderList();
      },
    }).element);
    sec.body.appendChild(listBox);
    renderList();
    sec.body.appendChild(ctl.buttonRow([{
      title: "Clear look",
      hint: "Reset every tool to its neutral default (the chain order is kept)",
      onClick: function () {
        view.look = null;
        session.commit(resetWrites(effect));
        afterCommit();
      },
    }]).element);
    return sec.element;
  }

  function chainSection() {
    const sec = section("Tool Chain");
    if (effect.looksLegacyFormat === "davidium") {
      sec.body.appendChild(ctl.note("Legacy look · fixed tool order").element);
      sec.body.appendChild(ctl.list({ items: Looks.tools.defaultChain().map(id => ({ id, title: Looks.tools.byId(id).name })),
        value: view.selectedTool, onSelect(id) { view.selectedTool = id; rebuild(); } }).element);
      return sec.element;
    }
    const chain = readChain(effect);
    const toolsById = Looks.tools.byId;
    const items = chain.map(function (id, i) {
      const tool = toolsById(id);
      const on = readNum(effect, toolEnableKey(id), Looks.tools.enabledDefault(tool)) === 1;
      return { id: id, title: (i + 1) + ". " + tool.name, detail: on ? "On" : "Off" };
    });
    sec.body.appendChild(ctl.list({
      items: items,
      value: view.selectedTool,
      emptyText: "The chain is empty. Add a tool below.",
      onSelect: function (id) {
        view.selectedTool = id;
        rebuild();
      },
    }).element);

    const idx = chain.indexOf(view.selectedTool);
    const pinned = Looks.tools.PINNED_TOOL;
    const canMove = idx >= 0 && view.selectedTool !== pinned;
    const above = idx > 0 ? chain[idx - 1] : null;
    const below = idx >= 0 && idx < chain.length - 1 ? chain[idx + 1] : null;
    function swap(a, b) {
      const next = chain.slice();
      next[a] = chain[b];
      next[b] = chain[a];
      return next;
    }
    const buttons = [];
    buttons.push({
      title: "Up",
      hint: "Move the selected tool earlier in the chain",
      onClick: function () {
        if (!canMove || !above || above === pinned) return;
        session.commit([chainWrite(swap(idx - 1, idx))]);
        afterCommit();
      },
    });
    buttons.push({
      title: "Down",
      hint: "Move the selected tool later in the chain",
      onClick: function () {
        if (!canMove || !below) return;
        session.commit([chainWrite(swap(idx, idx + 1))]);
        afterCommit();
      },
    });
    const selOn = idx >= 0 && readNum(effect, toolEnableKey(view.selectedTool), 1) === 1;
    buttons.push({
      title: selOn ? "Disable" : "Enable",
      hint: "Toggle the selected tool without removing it",
      onClick: function () {
        if (!view.selectedTool) return;
        const key = toolEnableKey(view.selectedTool);
        session.commit([{ key: key, value: selOn ? 0 : 1 }]);
        afterCommit();
      },
    });
    buttons.push({
      title: "Remove",
      hint: "Take the selected tool out of the chain (its values are kept)",
      variant: "danger",
      onClick: function () {
        if (idx < 0 || view.selectedTool === pinned) return;
        const next = chain.slice();
        next.splice(idx, 1);
        view.selectedTool = next[Math.min(idx, next.length - 1)] || null;
        session.commit([chainWrite(next)]);
        afterCommit();
      },
    });
    sec.body.appendChild(ctl.buttonRow(buttons).element);

    const inChain = {};
    chain.forEach(function (id) { inChain[id] = true; });
    const available = Looks.tools.TOOLS.filter(function (t) { return !inChain[t.id]; });
    if (available.length && chain.length < Looks.tools.MAX_CHAIN) {
      sec.body.appendChild(ctl.select({
        label: "Add tool",
        value: "",
        options: [{ value: "", label: "Choose a tool…" }].concat(available.map(function (t) {
          return { value: t.id, label: t.name };
        })),
        onChange: function (id) {
          if (!id) return;
          view.selectedTool = id;
          session.commit([chainWrite(chain.concat([id]))]);
          afterCommit();
        },
      }).element);
    }
    sec.body.appendChild(ctl.note("Lens Distortion always runs first and cannot be moved.").element);
    return sec.element;
  }

  function toolSection() {
    const sec = section("Parameters");
    const chain = readChain(effect);
    let tool = view.selectedTool ? Looks.tools.byId(view.selectedTool) : null;
    if (!tool) tool = Looks.tools.byId(chain[0] || Looks.tools.TOOLS[0].id);
    if (!tool) return sec.element;
    view.selectedTool = tool.id;
    sec.setCollapsed(false);
    const head = make("div", "lk-tool-head");
    head.appendChild(make("span", "lk-tool-name", tool.name));
    if (chain.indexOf(tool.id) < 0) {
      head.appendChild(make("span", "lk-tool-note", "Not in chain"));
    }
    sec.body.appendChild(head);
    sec.body.appendChild(ctl.buttonRow([{
      title: "Reset " + tool.name,
      hint: "Reset this tool's values to neutral",
      onClick: function () {
        const writes = resetWrites(effect).filter(function (w) {
          return toolKeysOf(tool).indexOf(w.key) >= 0;
        });
        session.commit(writes);
        afterCommit();
      },
    }]).element);
    sec.body.appendChild(ctl.checkbox({
      label: "Enabled",
      value: readNum(effect, toolEnableKey(tool.id), Looks.tools.enabledDefault(tool)) === 1,
      onChange: function (on) {
        session.commit([{ key: toolEnableKey(tool.id), value: on ? 1 : 0 }]);
        afterCommit();
      },
    }).element);
    if (tool.custom === "hsl") buildHsl(effect, session, tool, sec.body, afterCommit);
    else buildParams(effect, session, tool, sec.body, afterCommit);
    if (tool.custom === "curves") buildCurves(effect, session, tool, sec.body, widgets, afterCommit, view);
    else if (tool.custom === "scurve") buildScurve(effect, session, tool, sec.body, afterCommit);
    else if (tool.custom === "fourway") buildFourway(effect, session, tool, sec.body, widgets, afterCommit);
    else if (tool.custom === "lut") state.Looks.lutUI.buildLut({
      Looks: state.Looks, ctl: state.ui.controls, effect: effect, session: session,
      tool: tool, body: sec.body, view: view, afterCommit: afterCommit,
      readProp: readProp, readNum: readNum, round: round, make: make,
    });
    buildWheels(effect, session, tool, sec.body, widgets, afterCommit);
    return sec.element;
  }

  function toolKeysOf(tool) {
    const rec = Looks.tools.propMap()[tool.id];
    const keys = [rec.enable].concat(Object.keys(rec.params).map(function (k) { return rec.params[k]; }));
    Object.keys(rec.wheels).forEach(function (k) { keys.push.apply(keys, rec.wheels[k]); });
    if (rec.custom.hsl) keys.push.apply(keys, rec.custom.hsl.sat.concat(rec.custom.hsl.light));
    if (rec.custom.curvesJson) keys.push(rec.custom.curvesJson);
    if (rec.custom.scurveJson) keys.push(rec.custom.scurveJson);
    if (rec.custom.fourwayPreview) keys.push(rec.custom.fourwayPreview);
    if (rec.custom.fourway) {
      Object.keys(rec.custom.fourway).forEach(function (s) { keys.push.apply(keys, rec.custom.fourway[s]); });
    }
    if (rec.custom.lutName) keys.push(rec.custom.lutName, rec.custom.lutStrength, rec.custom.lutGamma, rec.custom.lutData);
    return keys;
  }

  function rebuild() {
    if (disposed) return;
    // Rebuilding controls must not move the user's scroll or drop a typed
    // field's focus. Remember the control's position within this tool panel.
    const fields = Array.from(root.querySelectorAll("input, select, textarea, button, canvas"));
    const active = root.ownerDocument.activeElement;
    const focusIndex = fields.indexOf(active);
    const focusTool = root.dataset.tool;
    const selection = active && typeof active.selectionStart === "number"
      ? [active.selectionStart, active.selectionEnd] : null;
    const scrollers = [body].concat(Array.from(root.querySelectorAll("*")));
    const scroll = scrollers.map(function (el) { return [el.scrollLeft || 0, el.scrollTop || 0]; });
    destroyWidgets();
    root.textContent = "";
    root.appendChild(lookSection());
    root.appendChild(chainSection());
    root.appendChild(toolSection());
    root.dataset.tool = view.selectedTool || "";
    if (focusIndex >= 0 && focusTool === root.dataset.tool) {
      const field = root.querySelectorAll("input, select, textarea, button, canvas")[focusIndex];
      if (field && typeof field.focus === "function") {
        field.focus({ preventScroll: true });
        if (selection && typeof field.setSelectionRange === "function") {
          try { field.setSelectionRange(selection[0], selection[1]); } catch (_err) { /* numeric input */ }
        }
      }
    }
    const nextScrollers = [body].concat(Array.from(root.querySelectorAll("*")));
    scroll.forEach(function (pos, i) {
      if (!nextScrollers[i]) return;
      nextScrollers[i].scrollLeft = pos[0];
      nextScrollers[i].scrollTop = pos[1];
    });
    lastSig = historySig();
  }

  function onDown() { busy = true; }
  function onUp() { busy = false; }
  root.addEventListener("pointerdown", onDown);
  const releases = ["pointerup", "pointercancel", "blur"].map(type => {
    if (handle?.listen) return handle.listen("window", type, onUp);
    window.addEventListener(type, onUp);
    return () => window.removeEventListener(type, onUp);
  });
  root.addEventListener("lostpointercapture", onUp);

  // Undo/redo and external edits rebuild the contents. Our own commits update
  // lastSig in session.onCommit, so they do not trigger a rebuild.
  const timer = setInterval(function () {
    if (busy || disposed) return;
    if (historySig() !== lastSig) rebuild();
  }, snapshotMs);

  rebuild();

  return function cleanup() {
    disposed = true;
    clearInterval(timer);
    destroyWidgets();
    root.removeEventListener("pointerdown", onDown);
    releases.forEach(release => release());
    root.removeEventListener("lostpointercapture", onUp);
    session.onCommit = null;
  };
}

  return { buildBody };
};
