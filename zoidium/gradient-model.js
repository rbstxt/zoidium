(function (global) {
  "use strict";
  const clamp = v => Math.min(1, Math.max(0, Number.isFinite(Number(v)) ? Number(v) : 0));
  const clone = v => JSON.parse(JSON.stringify(v));
  function color(value) {
    if (Array.isArray(value)) return [0, 1, 2, 3].map(i => clamp(value[i] ?? (i === 3 ? 1 : 0)));
    const parts = /rgba?\(([^)]*)\)/.exec(String(value))?.[1].split(",").map(Number) || [];
    return [clamp(parts[0] / 255), clamp(parts[1] / 255), clamp(parts[2] / 255), clamp(parts[3] ?? 1)];
  }
  const rgba = c => `rgba(${255*c[0]}, ${255*c[1]}, ${255*c[2]}, ${c[3]})`;
  function copyOwn(value) {
    const out = {};
    if (!value || typeof value !== "object" || Array.isArray(value)) return out;
    for (const key of Object.keys(value)) {
      if (key !== "__proto__" && key !== "constructor" && key !== "prototype") out[key] = value[key];
    }
    return out;
  }
  function normalizeColor(value) {
    if (typeof value === "string") {
      const match = /^\s*rgba?\(([^)]*)\)\s*$/i.exec(value);
      if (match) {
        const parts = match[1].split(",").map(Number);
        const channels = parts.slice(0, 3);
        const alpha = parts.length === 4 ? parts[3] : 1;
        if ((parts.length === 3 || parts.length === 4) && channels.every(n => Number.isFinite(n) && n >= 0 && n <= 255)
          && Number.isFinite(alpha) && alpha >= 0 && alpha <= 1) return value;
      }
      return rgba(color(value));
    }
    return color(value);
  }
  function normalizeStop(stop, opacity) {
    const source = stop && typeof stop === "object" && !Array.isArray(stop) ? stop : {};
    const out = copyOwn(source);
    out.position = clamp(source.position);
    if (opacity) out.alpha = clamp(source.alpha ?? 1);
    else out.color = normalizeColor(source.color);
    if (source.midpoint === undefined || source.midpoint === null) delete out.midpoint;
    else out.midpoint = clamp(source.midpoint);
    return out;
  }
  function normalizeStops(stops, opacity) {
    return Array.isArray(stops) ? stops.map(stop => normalizeStop(stop, opacity)) : [];
  }
  function normalize(value) {
    const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const out = copyOwn(source);
    out.stops = normalizeStops(source.stops);
    if (Array.isArray(source.opacityStops)) out.opacityStops = normalizeStops(source.opacityStops, true);
    else delete out.opacityStops;
    return out;
  }
  function midpoint(t, m = .5) {
    m = m == null ? .5 : clamp(m);
    if (m === .5) return t;
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return t <= m ? .5 * t / Math.max(m, 1e-12) : .5 + .5 * (t-m) / Math.max(1-m, 1e-12);
  }
  function reverse(stops, cyclic = false) {
    const list = normalizeStops(stops).sort((a, b) => a.position-b.position);
    return list.map((s, i) => {
      const next = { ...s, position: 1-s.position }; delete next.midpoint;
      const previous = i ? list[i-1] : cyclic ? list[list.length-1] : null;
      if (previous?.midpoint !== undefined) next.midpoint = 1-previous.midpoint;
      return next;
    }).reverse();
  }
  function sample(stops, t) {
    const list = (Array.isArray(stops) ? stops : []).slice().sort((a, b) => clamp(a?.position)-clamp(b?.position));
    if (!list.length) return [1, 1, 1, 1];
    t = clamp(t);
    const first = clamp(list[0]?.position);
    if (t <= first) return color(list[0]?.color);
    let i = 0; while (i < list.length-1 && t > clamp(list[i+1]?.position)) i++;
    const a = list[i], b = list[Math.min(i+1, list.length-1)];
    const aPosition = clamp(a?.position), bPosition = clamp(b?.position);
    const c = color(a?.color), d = color(b?.color);
    const f = bPosition > aPosition ? midpoint((t-aPosition)/(bPosition-aPosition), a?.midpoint) : 0;
    return c.map((v, j) => v+(d[j]-v)*f);
  }
  // Match the classic picker's byte-space arithmetic and string formatting
  // when adding native stops, including fractional RGB channels.
  function nativeSample(stops, t) {
    const list = normalizeStops(stops).sort((a, b) => a.position-b.position);
    if (!list.length) return [1, 1, 1, 1];
    t = clamp(t);
    let i = 0; while (i < list.length && list[i].position < t) i++;
    if (list.length === 1 || i === 0) return list[0].color;
    if (i === list.length) return list[list.length-1].color;
    const parse = text => {
      const values = Array.isArray(text)
        ? [0, 1, 2, 3].map(index => index < 3 ? Number(text[index]) * 255 : Number(text[index] ?? 1))
        : String(text).slice(String(text).indexOf("(")+1, -1).split(",").map(parseFloat);
      return [0, 1, 2, 3].map(index => {
        const value = values[index];
        const max = index < 3 ? 255 : 1;
        if (!Number.isFinite(value)) return index < 3 ? 0 : 1;
        return Math.min(max, Math.max(0, value));
      });
    };
    const a = list[i-1], b = list[i];
    const c = parse(a.color), d = parse(b.color), f = (t-a.position)/(b.position-a.position);
    return "rgba("+c.map((n, j) => n+f*(d[j]-n)).join(", ")+")";
  }
  const api = { clamp, clone, color, rgba, midpoint, reverse, sample, nativeSample, normalize, normalizeStops };
  if (typeof module === "object" && module.exports) module.exports = api;
  else global.ZoidiumGradientModel = api;
})(typeof window === "object" ? window : globalThis);
