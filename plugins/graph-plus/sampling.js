"use strict";
const { expressionOf, evaluatedValue } = require("./property-state.js");

// Subdivide in screen space. Seed intervals prevent symmetric oscillations
// from hiding between equal endpoints and midpoints.
function easingPoints(fn, width, height, tolerance = 0.35) {
  const start = fn(0), end = fn(1);
  const nearStart = fn(1e-10), nearEnd = fn(1 - 1e-10);
  const absH = Math.abs(height);
  const jumpStart = Math.abs(start - nearStart) * absH > tolerance;
  const jumpEnd = Math.abs(end - nearEnd) * absH > tolerance;
  const evaluate = u => u === 0 && jumpStart ? nearStart : u === 1 && jumpEnd ? nearEnd : fn(u);
  const result = [[0, start]];
  if (jumpStart) result.push([0, nearStart]);
  let remaining = 4096;
  function split(a, va, b, vb, vm, depth) {
    const m = (a + b) / 2;
    const vq = evaluate((3 * a + b) / 4);
    const vr = evaluate((a + 3 * b) / 4);
    const error = Math.max(Math.abs(vm - (va + vb) / 2),
      Math.abs(vq - (3 * va + vb) / 4), Math.abs(vr - (va + 3 * vb) / 4)) * absH;
    if (remaining > 1 && depth < 24 && (error > tolerance || (b - a) * width > 8)) {
      remaining--;
      split(a, va, m, vm, vq, depth + 1);
      split(m, vm, b, vb, vr, depth + 1);
    } else result.push([b, vb]);
  }
  let a = 0, va = evaluate(0);
  for (let i = 0; i < 32; i++) {
    const b = (i + 1) / 32, vb = evaluate(b);
    split(a, va, b, vb, evaluate((a + b) / 2), 0);
    a = b; va = vb;
  }
  if (jumpEnd) result.push([1, end]);
  return result;
}

// A redraw shares at most 1,024 host evaluations and 6 ms between tracks.
// Sampling resumes across redraws; a synchronous host call is not preemptible.
// Wide frames use finer spacing, capped at 64 samples per frame.
class ExpressionSamples {
  constructor(now = () => performance.now()) { this.now = now; this.cache = new WeakMap(); }
  invalidate() { this.cache = new WeakMap(); }
  sample(property, start, end, zoom, budget = { deadline: this.now() + 6, remaining: 1024 }) {
    const step = Math.min(1, Math.max(zoom * 2, 1 / 64));
    const first = Math.floor(start / step) * step;
    const last = Math.ceil(end / step) * step;
    const expression = expressionOf(property);
    const key = [expression?.source, first, last, step].join("|");
    const old = this.cache.get(property);
    if (old?.key === key && old.expression === expression && old.complete) return old;
    const record = old?.key === key && old.expression === expression ? old : {
      key, expression, points: [], next: first, complete: false, elapsedMs: 0,
    };
    const begin = this.now();
    while (record.next <= last && budget.remaining > 0 && this.now() < budget.deadline) {
      const frame = record.next;
      let value;
      try { value = evaluatedValue(property, frame); } catch (_error) { value = NaN; }
      record.points.push([frame, typeof value === "number" ? value : NaN]);
      record.next += step;
      budget.remaining--;
    }
    record.complete = record.next > last;
    record.elapsedMs += this.now() - begin;
    this.cache.set(property, record);
    return record;
  }
}
// Builds the SVG path of sampled expression values in screen pixels. When
// several samples fall in one pixel column (a fast expression seen zoomed
// out), that column becomes one vertical stroke from its lowest to its
// highest value, like an audio waveform. A zigzag through every sample made
// those columns look like noise. Returns dense: true when any column was
// reduced.
function expressionPath(points, toX, toY) {
  let d = "", connected = false, dense = false;
  let colCount = 0, colFloor = 0, colX = 0, colFirst = 0, colLast = 0, colLow = 0, colHigh = 0;
  const flush = () => {
    if (!colCount) return;
    if (colCount === 1) {
      d += (connected ? " L " : " M ") + colX + " " + colFirst;
    } else {
      dense = true;
      const x = colFloor + 0.5;
      // Enter at the first value and leave at the last, so neighbouring
      // columns connect where the samples do.
      d += (connected ? " L " : " M ") + x + " " + colFirst + " L " + x + " " + colLow + " L " + x + " " + colHigh + " L " + x + " " + colLast;
    }
    connected = true;
    colCount = 0;
  };
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    if (!Number.isFinite(point[1])) { flush(); connected = false; continue; }
    const sx = toX(point[0]), sy = toY(point[1]), fl = Math.floor(sx);
    if (colCount && fl !== colFloor) flush();
    if (!colCount) {
      colFloor = fl; colX = sx; colFirst = sy; colLast = sy; colLow = sy; colHigh = sy; colCount = 1;
    } else {
      if (sy < colLow) colLow = sy;
      if (sy > colHigh) colHigh = sy;
      colLast = sy;
      colCount++;
    }
  }
  flush();
  return { d, dense };
}
module.exports = { easingPoints, ExpressionSamples, expressionPath };
