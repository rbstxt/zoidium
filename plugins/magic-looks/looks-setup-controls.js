"use strict";

// Magic Looks setup window controls: property rows and custom widget builders
// (color wheels, HSL sliders, curves, S-curve and four-way ranges).

module.exports = function createSetupControls(deps) {
  const { state, readProp, readNum, round, make } = deps;


function numberValue(v, scale) {
  return round(Number(v) * scale);
}

// Scrubbable number or slider for a numeric catalog param.
function buildNumber(effect, session, prm, key, afterCommit) {
  const C = state.ui.controls;
  const pct = !!(prm.percent && prm.fraction);
  const scale = pct ? 100 : 1;
  const label = String(prm.label || key).replace(/:$/, "");
  const value = readNum(effect, key, Number(prm.def) || 0);
  const hasRange = isFinite(prm.min) && isFinite(prm.max);
  const options = {
    label: label,
    value: numberValue(value, scale),
    min: isFinite(prm.min) ? numberValue(prm.min, scale) : undefined,
    max: isFinite(prm.max) ? numberValue(prm.max, scale) : undefined,
    step: prm.step * scale,
    unit: pct ? "%" : undefined,
    onInput: function (v) { session.live(key, round(v / scale)); },
    onChange: function (v) {
      session.commit([{ key: key, value: round(v / scale) }]);
      afterCommit();
    },
  };
  if (hasRange) return C.slider(options);
  return C.number(options);
}

function buildToggle(effect, session, prm, key, afterCommit) {
  return state.ui.controls.checkbox({
    label: String(prm.label || key).replace(/:$/, ""),
    value: readNum(effect, key, prm.def) === 1,
    onChange: function (on) {
      session.commit([{ key: key, value: on ? 1 : 0 }]);
      afterCommit();
    },
  });
}

function buildChoice(effect, session, prm, key, afterCommit) {
  const options = (prm.options || []).map(function (label, i) {
    return { value: String(i), label: label };
  });
  return state.ui.controls.select({
    label: String(prm.label || key).replace(/:$/, ""),
    value: String(Math.max(0, Math.round(readNum(effect, key, 0)))),
    options: options,
    onChange: function (v) {
      session.commit([{ key: key, value: Number(v) || 0 }]);
      afterCommit();
    },
  });
}

// Color wheel plus RGB readouts for one wheel triple (R, G, B prop keys).
function buildWheel(effect, session, triple, label, widgets, afterCommit) {
  const C = state.Looks.color;
  const W = state.Looks.widgets;
  const ctl = state.ui.controls;
  const wrap = make("div", "lk-wheel-block");
  const holder = make("div", "lk-wheel-holder");
  wrap.appendChild(holder);
  const readRgb = function () {
    return triple.map(function (k) { return readNum(effect, k, 1); });
  };
  const rgb0 = readRgb();
  const wheel = new W.ColorWheel(holder, {
    size: 168,
    initial: C.tintToDot(rgb0[0], rgb0[1], rgb0[2]),
  });
  widgets.push(wheel);
  const readouts = [];
  const names = ["R", "G", "B"];
  const readoutsBox = make("div", "lk-readouts");
  names.forEach(function (name, i) {
    const row = ctl.number({
      label: label + " " + name,
      value: rgb0[i],
      min: 0,
      max: 4,
      step: 0.005,
      onInput: function (v) { session.live(triple[i], round(v)); },
      onChange: function (v) {
        session.commit([{ key: triple[i], value: round(v) }]);
        afterCommit();
      },
    });
    readouts.push(row);
    readoutsBox.appendChild(row.element);
  });
  wrap.appendChild(readoutsBox);
  wheel.onInput(function (dot, rgb) {
    triple.forEach(function (k, i) { session.live(k, round(rgb[i])); });
    readouts.forEach(function (row, i) { row.set(round(rgb[i])); });
  });
  wheel.onCommit(function (dot, rgb) {
    session.commit(triple.map(function (k, i) { return { key: k, value: round(rgb[i]) }; }));
    afterCommit();
  });
  return wrap;
}

function buildParams(effect, session, tool, body, afterCommit) {
  const ctl = state.ui.controls;
  const rec = state.Looks.tools.propMap()[tool.id];
  let current = body;
  for (const prm of tool.params || []) {
    if (prm.kind === "section") {
      if (prm.label) {
        const sec = ctl.section({ title: prm.label });
        body.appendChild(sec.element);
        current = sec.body;
      }
      continue;
    }
    const key = rec.params[prm.key];
    if (!key) continue;
    let row = null;
    if (prm.kind === "number") row = buildNumber(effect, session, prm, key, afterCommit);
    else if (prm.kind === "toggle") row = buildToggle(effect, session, prm, key, afterCommit);
    else if (prm.kind === "choice") row = buildChoice(effect, session, prm, key, afterCommit);
    if (row) current.appendChild(row.element);
  }
}

function buildWheels(effect, session, tool, body, widgets, afterCommit) {
  const rec = state.Looks.tools.propMap()[tool.id];
  const groups = [];
  (tool.wheels || []).forEach(function (w) { groups.push({ title: w.label, wheel: w }); });
  (tool.extraWheels || []).forEach(function (grp) {
    (grp.wheels || []).forEach(function (w) {
      groups.push({ title: grp.section || w.label, wheel: w });
    });
  });
  groups.forEach(function (g) {
    const triple = rec.wheels[g.wheel.key];
    if (!triple) return;
    const sec = state.ui.controls.section({ title: g.title });
    sec.body.appendChild(buildWheel(effect, session, triple, g.title, widgets, afterCommit));
    body.appendChild(sec.element);
  });
}

function buildHsl(effect, session, tool, body, afterCommit) {
  const ctl = state.ui.controls;
  const rec = state.Looks.tools.propMap()[tool.id];
  const hues = state.Looks.tools.HSL_HUES;
  const groups = [
    { title: "Hue/Saturation", keys: rec.custom.hsl.sat },
    { title: "Hue/Lightness", keys: rec.custom.hsl.light },
  ];
  groups.forEach(function (g) {
    const sec = ctl.section({ title: g.title });
    g.keys.forEach(function (key, i) {
      sec.body.appendChild(ctl.slider({
        label: hues[i].name,
        value: readNum(effect, key, 0),
        min: -1, max: 1, step: 0.01,
        onInput: function (v) { session.live(key, round(v)); },
        onChange: function (v) {
          session.commit([{ key: key, value: round(v) }]);
          afterCommit();
        },
      }).element);
    });
    body.appendChild(sec.element);
  });
}

function buildCurves(effect, session, tool, body, widgets, afterCommit, view) {
  const ctl = state.ui.controls;
  const W = state.Looks.widgets;
  const rec = state.Looks.tools.propMap()[tool.id];
  const key = rec.custom.curvesJson;
  const channels = readCurves(effect, key);
  const channelNames = ["RGB", "Red", "Green", "Blue"];
  const sel = ctl.select({
    label: "Channel",
    value: view.curveChannel,
    options: channelNames.map(function (n) { return { value: n, label: n }; }),
    onChange: function (v) {
      view.curveChannel = v;
      pad.setChannel(v);
    },
  });
  body.appendChild(sel.element);
  const pad = new W.CurvesPad(body, { channels: channels, channel: view.curveChannel, width: 300, height: 200,
    selectedPoint: view.curveSelectedPoint || 0, onSelectionChange(index) { view.curveSelectedPoint = index; } });
  widgets.push(pad);
  pad.onInput(function (chs) { session.live(key, JSON.stringify(chs)); });
  pad.onCommit(function (chs) {
    session.commit([{ key: key, value: JSON.stringify(chs) }]);
    afterCommit();
  });
  body.appendChild(ctl.buttonRow([{
    title: "Reset curves",
    onClick: function () {
      session.commit([{ key: key, value: JSON.stringify(state.Looks.tools.defaultToolState(tool).x.curves.channels) }]);
      afterCommit();
    },
  }]).element);
  body.appendChild(ctl.note("Click adds a point, drag moves it, right-click removes it.").element);
}

function readCurves(effect, key) {
  const raw = readProp(effect, key);
  try {
    const parsed = JSON.parse(String(raw || ""));
    if (parsed && parsed.Red && parsed.Green && parsed.Blue) {
      return { RGB: parsed.RGB || [{ x: 0, y: 0 }, { x: 1, y: 1 }], Red: parsed.Red, Green: parsed.Green, Blue: parsed.Blue };
    }
  } catch (_err) { /* identity below */ }
  return { RGB: [{ x: 0, y: 0 }, { x: 1, y: 1 }], Red: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
    Green: [{ x: 0, y: 0 }, { x: 1, y: 1 }], Blue: [{ x: 0, y: 0 }, { x: 1, y: 1 }] };
}

function readScurve(effect, key) {
  const def = state.Looks.tools.defaultScurve();
  let shape = null;
  try { shape = JSON.parse(String(readProp(effect, key) || "")); } catch (_err) { shape = null; }
  if (!shape || typeof shape !== "object") return def;
  return Object.assign(def, shape);
}

// S-curve controls edit numbers; the handle geometry is rederived from them.
function reshapeScurve(s) {
  const C = state.Looks.color;
  const m = C.clamp(s.midpoint, 0.05, 0.95);
  const k = C.clamp(s.contrast, 0.2, 4);
  const b = (C.clamp(s.brightness, 0, 1) - 0.5) * 0.5;
  const c1x = C.clamp(m - 0.28, 0, 1);
  const c2x = C.clamp(m + 0.28, 0, 1);
  s.c1 = { x: c1x, y: C.clamp(m + (c1x - m) * k + b, 0, 1) };
  s.c2 = { x: c2x, y: C.clamp(m + (c2x - m) * k + b, 0, 1) };
  s.p0 = { x: 0, y: C.clamp(s.black, 0, 1) };
  s.p3 = { x: 1, y: C.clamp(s.white, 0, 1) };
  return s;
}

function buildScurve(effect, session, tool, body, afterCommit) {
  const ctl = state.ui.controls;
  const rec = state.Looks.tools.propMap()[tool.id];
  const key = rec.custom.scurveJson;
  const defs = [
    { k: "black", label: "Black Point", min: 0, max: 1, step: 0.005 },
    { k: "white", label: "White Point", min: 0, max: 1, step: 0.005 },
    { k: "contrast", label: "Contrast", min: 0.2, max: 4, step: 0.01 },
    { k: "midpoint", label: "Midpoint", min: 0.05, max: 0.95, step: 0.005 },
    { k: "brightness", label: "Brightness", min: 0, max: 1, step: 0.005 },
  ];
  const shape = readScurve(effect, key);
  defs.forEach(function (d) {
    body.appendChild(ctl.slider({
      label: d.label,
      value: Number(shape[d.k]) || 0,
      min: d.min, max: d.max, step: d.step,
      onInput: function (v) {
        shape[d.k] = round(v);
        session.live(key, JSON.stringify(reshapeScurve(shape)));
      },
      onChange: function (v) {
        shape[d.k] = round(v);
        session.commit([{ key: key, value: JSON.stringify(reshapeScurve(shape)) }]);
        afterCommit();
      },
    }).element);
  });
}

function buildFourway(effect, session, tool, body, widgets, afterCommit) {
  const ctl = state.ui.controls;
  const rec = state.Looks.tools.propMap()[tool.id];
  const previewKey = rec.custom.fourwayPreview;
  body.appendChild(ctl.checkbox({
    label: "Ranges Preview",
    value: readNum(effect, previewKey, 0) === 1,
    onChange: function (on) {
      session.commit([{ key: previewKey, value: on ? 1 : 0 }]);
      afterCommit();
    },
  }).element);
  const grid = make("div", "lk-fourway");
  [["Shadows", "shadows"], ["Highlights", "highlights"], ["Midtones", "midtones"], ["Global", "global"]]
    .forEach(function (pair) {
      const cell = make("div", "lk-four-cell");
      cell.appendChild(make("div", "lk-four-name", pair[0]));
      cell.appendChild(buildWheel(effect, session, rec.custom.fourway[pair[1]], pair[0], widgets, afterCommit));
      grid.appendChild(cell);
    });
  body.appendChild(grid);
}

  return {
    buildNumber,
    buildToggle,
    buildChoice,
    buildWheel,
    buildParams,
    buildWheels,
    buildHsl,
    buildCurves,
    readCurves,
    readScurve,
    reshapeScurve,
    buildScurve,
    buildFourway,
  };
};
