"use strict";

// ExpressText+ Voronoi shatter cells and chunk poses.

const { isLetterSelected, numberValue, strengthWeight, vector3 } = require("./expresstext-select.js");
const { delayRank } = require("./expresstext-random.js");
const { applyFieldWeight, isRepeatableProps, letterContext, prepareField, readProp, readVector, resolveSelectionPlan, samplePreparedField } = require("./expresstext-eval.js");

/* ------------------------------------------------- voronoi chunks */

// Halton low-discrepancy value in [0,1) for spreading shatter sites.
function haltonSequence(index, base) {
  let f = 1;
  let r = 0;
  let i = Math.max(1, Math.floor(numberValue(index, 1)));
  const b = Math.max(2, Math.floor(numberValue(base, 2)));
  while (i > 0) {
    f /= b;
    r += f * (i % b);
    i = Math.floor(i / b);
  }
  return r;
}

// Partition letter triangles into voronoi cells: seeded sites spread
// over the glyph bounds, each triangle assigned to its nearest site.
// Pure array math (no THREE): positions/normals/uvs are flat per-triangle
// arrays; returns per nonempty cell { position, normal, uv, center }.
function splitVoronoiCells(positions, normals, uvs, count, seed) {
  // Live geometry hands typed arrays (Float32Array), tests hand plain
  // arrays: accept any indexable array-like.
  const pos = positions && typeof positions.length === "number" ? positions : [];
  const triCount = Math.floor(pos.length / 9);
  const want = Math.max(1, Math.min(64, Math.floor(numberValue(count, 8))));
  if (triCount <= 0) return [];
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    if (pos[i] < minX) minX = pos[i];
    if (pos[i] > maxX) maxX = pos[i];
    if (pos[i + 1] < minY) minY = pos[i + 1];
    if (pos[i + 1] > maxY) maxY = pos[i + 1];
    if (pos[i + 2] < minZ) minZ = pos[i + 2];
    if (pos[i + 2] > maxZ) maxZ = pos[i + 2];
  }
  const seedNum = numberValue(seed, 1);
  const seedFrac = seedNum - Math.floor(seedNum) + (seedNum < 0 ? 1 : 0);
  const spanX = maxX > minX ? maxX - minX : 1;
  const spanY = maxY > minY ? maxY - minY : 1;
  const spanZ = maxZ > minZ ? maxZ - minZ : 1;
  const sites = [];
  const siteCount = Math.min(want, triCount);
  for (let s = 0; s < siteCount; s += 1) {
    const jx = (haltonSequence(s + 1, 2) + seedFrac * 0.6180339887) % 1;
    const jy = (haltonSequence(s + 1, 3) + seedFrac * 0.3819660113) % 1;
    const jz = (haltonSequence(s + 1, 5) + seedFrac * 0.5) % 1;
    sites.push([minX + spanX * jx, minY + spanY * jy, minZ + spanZ * jz]);
  }
  const cells = sites.map(() => ({ tris: [], center: [0, 0, 0] }));
  for (let t = 0; t < triCount; t += 1) {
    const cx = (pos[t * 9] + pos[t * 9 + 3] + pos[t * 9 + 6]) / 3;
    const cy = (pos[t * 9 + 1] + pos[t * 9 + 4] + pos[t * 9 + 7]) / 3;
    const cz = (pos[t * 9 + 2] + pos[t * 9 + 5] + pos[t * 9 + 8]) / 3;
    let best = 0;
    let bestD = Infinity;
    for (let s = 0; s < sites.length; s += 1) {
      const dx = cx - sites[s][0];
      const dy = cy - sites[s][1];
      const dz = cz - sites[s][2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    cells[best].tris.push(t);
  }
  const nor = normals && typeof normals.length === "number" ? normals : [];
  const uv = uvs && typeof uvs.length === "number" ? uvs : [];
  const hasNormals = nor.length >= triCount * 9;
  const hasUvs = uv.length >= triCount * 6;
  const out = [];
  for (const cell of cells) {
    if (!cell.tris.length) continue;
    const position = [];
    const normal = [];
    const uvOut = [];
    let ccx = 0;
    let ccy = 0;
    let ccz = 0;
    for (const t of cell.tris) {
      for (let k = 0; k < 9; k += 1) position.push(pos[t * 9 + k]);
      if (hasNormals) {
        for (let k = 0; k < 9; k += 1) normal.push(nor[t * 9 + k]);
      }
      if (hasUvs) {
        for (let k = 0; k < 6; k += 1) uvOut.push(uv[t * 6 + k]);
      }
      ccx += (pos[t * 9] + pos[t * 9 + 3] + pos[t * 9 + 6]) / 3;
      ccy += (pos[t * 9 + 1] + pos[t * 9 + 4] + pos[t * 9 + 7]) / 3;
      ccz += (pos[t * 9 + 2] + pos[t * 9 + 5] + pos[t * 9 + 8]) / 3;
    }
    const n = cell.tris.length;
    out.push({ position, normal, uv: uvOut, center: [ccx / n, ccy / n, ccz / n] });
  }
  return out;
}

// Chunk pose from summed totals: offset along the letter-center
// direction, tumble by signed spin. Pure (no THREE).
function voronoiChunkPose(chunkCenter, letterCenter, explode, spin, signs) {
  const cc = vector3(chunkCenter, [0, 0, 0]);
  const lc = vector3(letterCenter, [0, 0, 0]);
  const dx = cc[0] - lc[0];
  const dy = cc[1] - lc[1];
  const dz = cc[2] - lc[2];
  const len = Math.hypot(dx, dy, dz);
  const dir = len > 1e-9 ? [dx / len, dy / len, dz / len] : [0, 1, 0];
  const ex = numberValue(explode, 0);
  const sp = vector3(spin, [0, 0, 0]);
  const sg = vector3(signs, [1, 1, 1]);
  return {
    offset: [dir[0] * ex, dir[1] * ex, dir[2] * ex],
    rotation: [sp[0] * sg[0], sp[1] * sg[1], sp[2] * sg[2]],
  };
}

const VORONOI_KEYS = [
  "voronoiEnable", "voronoiLetters", "voronoiDelayOrder", "voronoiSeed", "voronoiDelay",
  "voronoiStrength", "voronoiField", "voronoiFieldPosition", "voronoiFieldScale",
  "voronoiFieldFalloff", "voronoiFieldCurve", "voronoiExplode", "voronoiSpin",
];

function prepareVoronoiLayers(stack, frame, list, plainLists, aux) {
  const out = [];
  for (let i = 0; i < stack.length; i += 1) {
    const layer = stack[i];
    if (!layer || layer.kind !== "voronoi") continue;
    const props = layer.props;
    if (!isRepeatableProps(props, VORONOI_KEYS)) {
      out.push({ fallback: layer });
      continue;
    }
    if (!numberValue(readProp(props, "voronoiEnable", frame, 1), 1)) continue;
    const strength = strengthWeight(readProp(props, "voronoiStrength", frame, 100));
    if (strength <= 0) continue;
    const { selected, order, ranks } = resolveSelectionPlan(props, "voronoi", frame, list, plainLists);
    if (selected !== null && selected.size === 0) continue;
    const field = prepareField(props, "voronoi", frame, aux);
    const delayStep = numberValue(readProp(props, "voronoiDelay", frame, 0), 0);
    if (delayStep === 0) {
      const spin = readVector(props, "voronoiSpin", frame, [0, 0, 0]);
      out.push({
        fast: true, selected, strength, field,
        explode: numberValue(readProp(props, "voronoiExplode", frame, 0), 0),
        sx: spin[0], sy: spin[1], sz: spin[2],
      });
    } else {
      out.push({
        fast: false, props, selected, order, ranks,
        slots: Math.max(1, order.length), strength, field,
        delayOrder: readProp(props, "voronoiDelayOrder", frame, 0),
        seed: readProp(props, "voronoiSeed", frame, 1),
        delayStep,
      });
    }
  }
  return out;
}

function updateVoronoiChunks(entry, voronoiLayers, frame, globalIndex, globalList, plainLists, aux) {
  let explode = 0;
  let spinX = 0;
  let spinY = 0;
  let spinZ = 0;
  let chunkWeight = 0;
  for (let vi = 0; vi < voronoiLayers.length; vi += 1) {
    const item = voronoiLayers[vi];
    if (item.fallback) {
      const layer = item.fallback;
      if (!numberValue(readProp(layer.props, "voronoiEnable", frame, 1), 1)) continue;
      const ctx = letterContext(layer.props, "voronoi", frame, globalIndex, globalList, plainLists);
      if (!isLetterSelected(ctx.selected, globalIndex)) continue;
      const w = applyFieldWeight(ctx.strength, layer.props, "voronoi", frame, entry.base, aux);
      if (!(w > 0)) continue;
      const local = frame - ctx.delay;
      explode += numberValue(readProp(layer.props, "voronoiExplode", local, 0), 0) * w;
      const sv = readVector(layer.props, "voronoiSpin", local, [0, 0, 0]);
      spinX += sv[0] * w; spinY += sv[1] * w; spinZ += sv[2] * w;
      chunkWeight += w;
      continue;
    }
    if (item.selected !== null && !item.selected.has(globalIndex)) continue;
    const w = item.field ? item.strength * samplePreparedField(item.field, entry.base) : item.strength;
    if (!(w > 0)) continue;
    if (item.fast) {
      explode += item.explode * w;
      spinX += item.sx * w; spinY += item.sy * w; spinZ += item.sz * w;
    } else {
      const posIdx = item.ranks ? item.ranks.get(globalIndex) ?? -1 : item.order.indexOf(globalIndex);
      const local = frame - delayRank(item.delayOrder, posIdx, item.slots, item.seed) * item.delayStep;
      explode += numberValue(readProp(item.props, "voronoiExplode", local, 0), 0) * w;
      const sv = readVector(item.props, "voronoiSpin", local, [0, 0, 0]);
      spinX += sv[0] * w; spinY += sv[1] * w; spinZ += sv[2] * w;
    }
    chunkWeight += w;
  }
  const shattered = chunkWeight > 0;
  try { entry.mesh.visible = !shattered; } catch (_vis) {}
  if (!shattered) {
    if (entry.chunksVisible !== false) {
      for (let ci = 0; ci < entry.chunks.length; ci += 1) entry.chunks[ci].node.visible = false;
      entry.chunksVisible = false;
    }
    return;
  }
  entry.chunksVisible = true;
  const ax = entry.anchor.position.x;
  const ay = entry.anchor.position.y;
  const az = entry.anchor.position.z;
  const arot = entry.anchor.rotation;
  const ra = Array.isArray(arot?.args) && arot.args.length >= 3 ? arot.args : null;
  const rx = ra ? ra[0] : (arot.x || 0);
  const ry = ra ? ra[1] : (arot.y || 0);
  const rz = ra ? ra[2] : (arot.z || 0);
  const rOrder = ra ? (ra[3] || "XYZ") : (arot.order || "XYZ");
  for (let ci = 0; ci < entry.chunks.length; ci += 1) {
    const chunk = entry.chunks[ci];
    const node = chunk.node;
    node.visible = true;
    const dir = chunk.dir;
    if (dir) {
      node.position.set(ax + dir[0] * explode, ay + dir[1] * explode, az + dir[2] * explode);
      node.rotation.set(rx + spinX * chunk.sign[0], ry + spinY * chunk.sign[1], rz + spinZ * chunk.sign[2], rOrder);
    } else {
      const pose = voronoiChunkPose(chunk.center, entry.chunkCenter, explode, [spinX, spinY, spinZ], chunk.sign);
      node.position.set(ax + pose.offset[0], ay + pose.offset[1], az + pose.offset[2]);
      node.rotation.set(rx + pose.rotation[0], ry + pose.rotation[1], rz + pose.rotation[2], rOrder);
    }
    node.scale.copy(entry.anchor.scale);
  }
}

module.exports = { haltonSequence, prepareVoronoiLayers, splitVoronoiCells, updateVoronoiChunks, voronoiChunkPose };
