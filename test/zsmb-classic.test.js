"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createEstimator, createSmoothEstimator } = require("../plugins/smart-motion-blur-lite/estimator.js");

// Scalar reference. Each pixel holds one plane, including each component
// of the flow. Preserve the order of the four in-place scans.
function reference(current, previous, width, height, sensitivity) {
  const plane = (w, h, fn) => Float32Array.from({ length: w * h }, (_, i) => fn(i % w, Math.floor(i / w), i));
  const at = (a, w, h, x, y) => a[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  function sample(a, w, h, x, y) {
    const l = Math.floor(x), t = Math.floor(y), fx = x - l, fy = y - t;
    const row = j => (1 - fx) * at(a, w, h, l, j) + fx * at(a, w, h, l + 1, j);
    return (1 - fy) * row(t) + fy * row(t + 1);
  }
  function smooth(a, w, h, r) {
    const k = r === 2 ? [1, 4, 6, 4, 1] : Float32Array.from({ length: 2 * r + 1 }, (_, i) => 2 ** (-9 * (i - r) ** 2 / (r * r)));
    const total = k.reduce((s, v) => s + v);
    const weights = Float32Array.from(k, v => v / total);
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      a = plane(w, h, (x, y) => weights.reduce((s, v, j) => s + v * at(a, w, h, x + dx * (j - r), y + dy * (j - r)), 0));
    }
    return a;
  }
  function pyramid(rgba) {
    let w = width, h = height;
    let a = plane(w, h, (x, y, i) => 0.3 * rgba[i * 4] + 0.59 * rgba[i * 4 + 1] + 0.11 * rgba[i * 4 + 2]);
    const levels = [];
    while (w >= 6 && h >= 6) {
      const next = Math.floor(w / 2), rows = Math.floor(h / 2), low = smooth(a, w, h, 2);
      const sx = (w - 1) / (next - 1), sy = (h - 1) / (rows - 1);
      a = plane(next, rows, (x, y) => sample(low, w, h, x * sx, y * sy));
      w = next; h = rows;
      const base = smooth(a, w, h, 2);
      levels.push({ w, h, image: a.map((v, i) => v - base[i]) });
    }
    return levels;
  }
  const levels = pyramid(current), other = pyramid(previous);
  const depth = Math.max(0, levels.length + 2 * Math.log2(sensitivity));
  const start = Math.min(levels.length - 1, Math.floor(depth));
  function solve(level) {
    const { w, h, image } = levels[level], prior = other[level].image;
    const field = (fn) => plane(w, h, fn);
    const flow = level === start ? [field(() => 0), field(() => 0)] : solve(level + 1).map((a, axis) => {
      const { w: cols, h: rows } = levels[level + 1];
      const sx = (cols - 1) / (w - 1), sy = (rows - 1) / (h - 1);
      return field((x, y) => sample(a, cols, rows, x * sx, y * sy) / (axis ? sy : sx));
    });
    function sweep() {
      const score = (x, y, i) => {
        const u = x + flow[0][i], v = y + flow[1][i];
        if (u < 1 || v < 1 || u >= w - 1 || v >= h - 1) return Infinity;
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const d = image[(y + dy) * w + x + dx] - sample(prior, w, h, u + dx, v + dy);
          sum += d * d;
        }
        return sum;
      };
      for (const step of [1, -1, w, -w]) {
        for (let k = 0; k < w * h; k++) {
          const i = step > 0 ? k : w * h - k - 1, x = i % w, y = Math.floor(i / w);
          if (!x || !y || x === w - 1 || y === h - 1) continue;
          if (score(x, y, i - step) < score(x, y, i)) for (const a of flow) a[i] = a[i - step];
        }
      }
      for (const a of flow) a.set(field((x, y) => a[Math.min(h - 2, Math.max(y, 1)) * w + Math.min(w - 2, Math.max(x, 1))]));
    }
    const gradient = [1, w].map((step, axis) => Float64Array.from(image, (_, i) => {
      const p = axis ? Math.floor(i / w) : i % w;
      const l = p ? step : 0, r = p < (axis ? h : w) - 1 ? step : 0;
      return (image[i + r] - image[i - l]) / (l && r ? 2 : 1);
    }));
    const [xx, xy, yy] = [[0, 0], [0, 1], [1, 1]].map(([a, b]) => smooth(field((x, y, i) => gradient[a][i] * gradient[b][i]), w, h, 7));
    for (let round = 0; round < 3; round++) {
      const [u, v] = gradient.map(g => smooth(field((x, y, i) => {
        const px = x + flow[0][i], py = y + flow[1][i];
        if (px < 0 || py < 0 || px > w - 1 || py > h - 1) return 0;
        return Math.fround(g[i]) * (sample(prior, w, h, px, py) - image[i]);
      }), w, h, 7));
      for (let i = 0; i < image.length; i++) {
        const det = xx[i] * yy[i] - xy[i] * xy[i];
        if (Math.abs(det) <= 40) continue;
        flow[0][i] -= (yy[i] * u[i] - xy[i] * v[i]) / det;
        flow[1][i] -= (xx[i] * v[i] - xy[i] * u[i]) / det;
      }
      for (const a of flow) a.set(smooth(a, w, h, 5));
      if (!level && round === 1) sweep();
    }
    if (level) sweep();
    if (level === start) for (const a of flow) a.set(a.map(v => v * (depth - start)));
    return flow;
  }
  const [x, y] = solve(0), result = new Float32Array(x.length * 4);
  const sx = (width - 1) / (levels[0].w - 1), sy = (height - 1) / (levels[0].h - 1);
  for (let i = 0; i < x.length; i++) result.set([x[i] * sx, y[i] * sy, 0, 1], 4 * i);
  return result;
}

test("classic preview and export match the scalar recursion across odd and even sizes", () => {
  const preview = createSmoothEstimator(), direct = createEstimator();
  for (const [w, h, s] of [[51, 37, 0.7], [32, 24, 1], [19, 15, 0.5]]) {
    let seed = 17;
    const a = Uint8Array.from({ length: w * h * 4 }, () => (seed = Math.imul(seed, 1664525) + 1013904223) >>> 24);
    const b = a.slice();
    b.copyWithin(0, 4 * (w + 2));
    const expected = reference(a, b, w, h, s);
    assert.deepEqual(direct.estimate(a, b, w, h, s).data, expected);
    assert.deepEqual(preview.estimate(a, b, w, h, s).data, expected);
  }
});

test("a worker can transfer the field and repeat the estimate without changing its bytes", async () => {
  const { Worker } = require("node:worker_threads");
  const { once } = require("node:events");
  const w = 65, h = 39;
  const a = Uint8Array.from({ length: w * h * 4 }, (_, i) => (i * 79 ^ (i >> 5)) & 255);
  const b = a.slice();
  b.copyWithin(0, 12);
  const args = [a, b, w, h, 0.713, 520, 312];
  const expected = createSmoothEstimator().estimate(...args).data;
  const worker = new Worker(`
    const { parentPort, workerData } = require("node:worker_threads");
    const estimator = require(workerData).createSmoothEstimator();
    parentPort.on("message", args => {
      const { data } = estimator.estimate(...args);
      parentPort.postMessage(data, [data.buffer]);
    });
  `, { eval: true, workerData: require.resolve("../plugins/smart-motion-blur-lite/estimator.js") });
  try {
    for (let i = 0; i < 2; i++) {
      worker.postMessage(args);
      const [data] = await once(worker, "message");
      assert.deepEqual(data, expected);
    }
  } finally {
    await worker.terminate();
  }
});
