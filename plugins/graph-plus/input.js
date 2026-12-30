"use strict";
const { clampZoom } = require("./view.js");
const limit = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const finite = n => Number.isFinite(n) ? n : 0;
const WHEEL_KEY = "zoidium.graph-plus.wheel-mode";
function normalizeWheelMode(mode) {
  return mode === "zoom" || mode === "pan" ? mode : "auto";
}
function readWheelMode(storage) {
  try { return normalizeWheelMode(storage?.getItem(WHEEL_KEY)); } catch (_error) { return "auto"; }
}
function writeWheelMode(storage, mode) {
  const normalized = normalizeWheelMode(mode);
  try { storage?.setItem(WHEEL_KEY, normalized); } catch (_error) { /* Session preference still applies. */ }
  return normalized;
}
function autoWheelKind(event) {
  const x = finite(event.deltaX), y = finite(event.deltaY);
  if (event.deltaMode > 0) return "zoom";
  if (x) return "pan";
  const legacy = finite(event.wheelDeltaY);
  if (legacy && legacy % 120 === 0) return "zoom";
  return Math.abs(y) < 40 ? "pan" : "zoom";
}
// Retain the initial device classification through small inertial tails.
function classifyWheel(event, previous, now, mode) {
  mode = normalizeWheelMode(mode);
  let kind;
  if (event.ctrlKey) kind = "zoom";
  else if (mode !== "auto") kind = mode;
  else if (previous && now - previous.time < 220 && previous.ctrl === false) kind = previous.kind;
  else kind = autoWheelKind(event);
  return { kind, time: now, ctrl: !!event.ctrlKey };
}
function wheelView(view, event, gesture, pointer, ruler) {
  const result = { ...view };
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.height : 1;
  const dx = limit(finite(event.deltaX) * unit, -2000, 2000);
  const dy = limit(finite(event.deltaY) * unit, -2000, 2000);
  if (event.shiftKey && !event.ctrlKey) result.centerX += (dx || dy) * view.zoomX;
  else if (gesture.kind === "pan" && !event.altKey) {
    result.centerX += dx * view.zoomX;
    if (!ruler) result.centerY += dy * view.zoomY;
  } else {
    // Physical Ctrl+wheel uses the same action as pinch, with a smaller
    // gain for discrete notches so a Windows wheel does not jump 3x.
    const gain = event.ctrlKey && Math.abs(dy) < 40 ? .01 : .002;
    const factor = Math.exp(limit(dy * gain, -2, 2));
    const yOnly = event.altKey && !ruler;
    if (!yOnly) {
      result.zoomX = clampZoom(view.zoomX * factor, "x");
      result.centerX += (pointer.x - view.width / 2) * (view.zoomX - result.zoomX);
    }
    if (!ruler && (yOnly || event.ctrlKey)) {
      result.zoomY = clampZoom(view.zoomY * factor, "y");
      result.centerY += (pointer.y - view.height / 2) * (view.zoomY - result.zoomY);
    }
  }
  result.centerX = limit(result.centerX, -1e12, 1e12);
  result.centerY = limit(result.centerY, -1e12, 1e12);
  return result;
}
module.exports = { classifyWheel, wheelView, readWheelMode, writeWheelMode, normalizeWheelMode, WHEEL_KEY };
