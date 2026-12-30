"use strict";

// ExpressText+ Split-letter rendering and world transforms.

const { MAX_ANCESTOR_DEPTH, PZ_EULER_ORDERS, REPEATER_MAX_COPIES, LETTERS_SCOPE_PER_TEXT, state } = require("./expresstext-constants.js");
const { isLetterSelected, numberValue } = require("./expresstext-select.js");
const { hashLattice } = require("./expresstext-random.js");
const { applyFieldWeight, blankControls, letterContext, mayUseSharedField, readProp, withLetterReads } = require("./expresstext-eval.js");
const { prepareVoronoiLayers, splitVoronoiCells, updateVoronoiChunks } = require("./expresstext-voronoi.js");
const { evaluateStack, evaluateStackInto, plainListsAt } = require("./expresstext-delay.js");
const { EFFECTOR_PIVOT_KEYS, stackLayersFor } = require("./expresstext-sections.js");
const { collectExpressObjects, copyMeshState, createLetterShapes, expressContainerOf, finiteBox, getAncestorObject, getExpressCenterOffset, getExpressLayout, getExpressProperties, getExpressTextCenter, lettersScopeOf, propertyValue, repeaterCopyOffset, repeaterCopyOpacity, repeaterSpecsFor } = require("./expresstext-layout.js");
const { collectLetterRun, containerLetterRun, containerTexts, createFieldSampler, createSplineObjectResolver, expressUpdateOf, layoutLetterCount, letterRunFor, ownTransformOf, runForText, textsForRun, textWorldOf, throughParent } = require("./expresstext-run.js");

const splitTextCleanup = new FinalizationRegistry(reference => state.splitTexts.delete(reference));

function getSplitState(textObject) {
  let splitState = state.splitStates.get(textObject);
  if (splitState) return splitState;
  splitState = {
    textReference: new WeakRef(textObject),
    signature: null,
    fullGeometry: null,
    emptyGeometry: null,
    lastExtrudeOptions: null,
    renderRoot: null,
    entries: [],
  };
  state.splitStates.set(textObject, splitState);
  // The shutdown index must not own the text's project after replacement.
  state.splitTexts.add(splitState.textReference);
  splitTextCleanup.register(textObject, splitState.textReference, splitState.textReference);
  return splitState;
}

function disposeExpressRendering(splitState) {
  if (!splitState) return;
  if (splitState.renderRoot?.parent) {
    splitState.renderRoot.parent.remove(splitState.renderRoot);
  }
  for (const entry of splitState.entries || []) {
    entry.geometry?.dispose?.();
    for (const copy of entry.copies || []) {
      try {
        if (copy.ownMaterial) copy.mesh.material?.dispose?.();
      } catch (_material) {}
    }
    for (const chunk of entry.chunks || []) {
      try {
        chunk.geometry?.dispose?.();
      } catch (_chunk) {}
    }
  }
  // The native mesh can still reference this placeholder until the next build.
  splitState.renderRoot = null;
  splitState.entries = [];
  splitState.signature = null;
  splitState.sigParts = null;
  splitState.repeatLayers = null;
  // lastExtrudeOptions survives on purpose: the next build reads it as
  // the fallback when the live mesh holds the empty swap (restore drops
  // the whole state instead).
}

function retainNativeGeometry(textObject, splitState) {
  const geometry = textObject.threeObj?.geometry;
  if (!geometry || geometry === splitState.emptyGeometry || geometry === splitState.fullGeometry) return;
  splitState.fullGeometry?.dispose?.();
  splitState.fullGeometry = geometry;
}

function restoreExpressRendering(textObject) {
  const splitState = state.splitStates.get(textObject);
  if (!splitState) return;
  try {
    if (splitState.fullGeometry && textObject.threeObj) {
      retainNativeGeometry(textObject, splitState);
      textObject.threeObj.geometry = splitState.fullGeometry;
    }
  } catch (_error) {}
  disposeExpressRendering(splitState);
  splitState.emptyGeometry?.dispose?.();
  state.splitStates.delete(textObject);
  state.splitTexts.delete(splitState.textReference);
  splitTextCleanup.unregister(splitState.textReference);
}

function expressSignature(textObject) {
  try {
    const text = propertyValue(textObject.properties?.text, 0, "");
    const size = propertyValue(textObject.properties?.size, 0, [20, 3]);
    const spacing = propertyValue(textObject.properties?.spacing, 0, 0);
    const font = textObject.font?.font3d;
    // Extrusion and centering ride the signature too: flipping bevel,
    // caps, detail or the center point rebuilds the letters with the
    // source geometry's current options instead of holding stale ones.
    // The preserved last build fills the gaps the empty swap leaves.
    const positionMode = propertyValue(textObject.properties?.positionMode, 0, 0);
    let splitState = null;
    try {
      splitState = state.splitStates.get(textObject) || null;
    } catch (_split) {}
    const extrude = sourceExtrudeOptions(textObject, splitState);
    return JSON.stringify([
      text,
      size,
      spacing,
      !!(font && font.data),
      positionMode,
      extrude,
    ]);
  } catch (_error) {
    return null;
  }
}

// BufferGeometry attribute with three.js version tolerance (r91 uses
// addAttribute, newer uses setAttribute); arrays ride Float32Array.
function setChunkAttribute(THREE, geometry, name, array, itemSize) {
  if (!array || !array.length || !geometry) return;
  try {
    const attribute = new THREE.BufferAttribute(new Float32Array(array), itemSize);
    if (typeof geometry.setAttribute === "function") geometry.setAttribute(name, attribute);
    else if (typeof geometry.addAttribute === "function") geometry.addAttribute(name, attribute);
  } catch (_attr) {}
}

// Flat triangle arrays for the splitter from either geometry flavor:
// live r91 letters are legacy Geometry (vertices/faces/faceVertexUvs),
// newer three (and the tests) hand BufferGeometry attributes. Returns
// { positions, normals, uvs } as plain arrays, or null.
function geometryTriangleArrays(geometry) {
  try {
    const attrs = geometry && geometry.attributes;
    if (attrs && attrs.position && attrs.position.array && attrs.position.array.length) {
      return {
        positions: attrs.position.array,
        normals: attrs.normal && attrs.normal.array ? attrs.normal.array : [],
        uvs: attrs.uv && attrs.uv.array ? attrs.uv.array : [],
      };
    }
    const vertices = geometry && geometry.vertices;
    const faces = geometry && geometry.faces;
    const hasFaces =
      vertices && faces && typeof vertices.length === "number" && typeof faces.length === "number";
    if (!hasFaces || !faces.length) return null;
    const uvLayer = geometry.faceVertexUvs && geometry.faceVertexUvs[0];
    const positions = [];
    const normals = [];
    const uvs = [];
    for (let f = 0; f < faces.length; f += 1) {
      const face = faces[f];
      const index = [face.a, face.b, face.c];
      for (const vi of index) {
        const v = vertices[vi];
        positions.push(v ? v.x : 0, v ? v.y : 0, v ? v.z : 0);
      }
      const vertexNormals =
        face.vertexNormals && face.vertexNormals.length === 3 ? face.vertexNormals : null;
      for (let k = 0; k < 3; k += 1) {
        const n = vertexNormals ? vertexNormals[k] : face.normal;
        normals.push(n ? n.x : 0, n ? n.y : 0, n ? n.z : 0);
      }
      const faceUvs = uvLayer && uvLayer[f];
      for (let k = 0; k < 3; k += 1) {
        const t = faceUvs && faceUvs[k];
        uvs.push(t ? t.x : 0, t ? t.y : 0);
      }
    }
    return { positions, normals, uvs };
  } catch (_geometry) {
    return null;
  }
}

// Euler angles from either a live THREE.Euler (.x/.y/.z/.order) or the
// test fake (.args); [x, y, z, order].
function eulerParts(euler) {
  if (!euler) return [0, 0, 0, "XYZ"];
  if (Array.isArray(euler.args) && euler.args.length >= 3) {
    return [euler.args[0], euler.args[1], euler.args[2], euler.args[3] || "XYZ"];
  }
  return [euler.x || 0, euler.y || 0, euler.z || 0, euler.order || "XYZ"];
}

// Extrude option keys we carry from the source geometry. Scalar-only:
// shapes/fonts stay out so the rebuild signature stays tiny.
const EXTRUDE_OPTION_KEYS = [
  "size",
  "height",
  "amount",
  "depth",
  "curveSegments",
  "detail",
  "steps",
  "bevelEnabled",
  "bevelThickness",
  "bevelSize",
  "bevelSizeInner",
  "bevelShift",
  "bevelSegments",
  "bevelDetail",
  "bevelRound",
  "bevelProfile",
  "bevelTension",
  "bevelOffset",
  "bevelSide",
];

// The source mesh's own extrusion settings for letter geometry, read from
// every shape the live geometry takes: Text+ builds ExtrudeGeometry
// (parameters.options with the full bevel/cap suite), stock TextGeometry
// keeps its construction options under parameters.parameters. The newest
// successful build stays as the final pool: after a build the live mesh
// holds our empty swap, and the signature must keep reading the options
// the letters were built from — never a change.
function sourceExtrudeOptions(textObject, splitState) {
  const out = {};
  try {
    const live =
      textObject && textObject.threeObj && textObject.threeObj.geometry;
    const last =
      splitState && splitState.lastExtrudeOptions;
    const pools = [];
    const params = live && live.parameters;
    if (params && typeof params === "object") {
      pools.push(params.options, params.parameters, params);
    }
    if (last && typeof last === "object") pools.push(last);
    for (const pool of pools) {
      if (!pool || typeof pool !== "object") continue;
      for (const key of EXTRUDE_OPTION_KEYS) {
        if (out[key] === undefined && pool[key] !== undefined) {
          out[key] = pool[key];
        }
      }
    }
    // r91 extrudes by `amount` (from TextGeometry `height`); map it when
    // the pools only carried the other name.
    if (out.amount === undefined && out.height !== undefined) out.amount = out.height;
    if (out.depth === undefined && out.amount !== undefined) out.depth = out.amount;
    // Fixed key order: the signature must read back byte-identical no
    // matter which pool carried each value.
    const normalized = {};
    for (const key of EXTRUDE_OPTION_KEYS) {
      if (out[key] !== undefined) normalized[key] = out[key];
    }
    return normalized;
  } catch (_options) {
    return {};
  }
}

function buildExpressRendering(textObject, splitState, repeatCounts, voronoiSpec) {
  const THREE = state.THREE;
  const sourceMesh = textObject.threeObj;
  const font = textObject.font?.font3d;
  if (!THREE || !sourceMesh || !font) return false;
  disposeExpressRendering(splitState);
  const rawText = propertyValue(textObject.properties?.text, 0, "");
  const rawSize = propertyValue(textObject.properties?.size, 0, [20, 3]);
  const size = Array.isArray(rawSize) ? numberValue(rawSize[0], 20) : 20;
  const depth = Array.isArray(rawSize) ? numberValue(rawSize[1], 3) : 3;
  const spacing = propertyValue(textObject.properties?.spacing, 0, 0);
  const layout = getExpressLayout(rawText, font.data, size, spacing);
  // Extrusion must match the native text exactly: reuse the source
  // geometry's own extrude options (amount/depth, bevel, caps, curve
  // segments) and only fall back to plain defaults when they are
  // unreadable. The picked (pre-default) options snapshot drives the
  // rebuild signature, so post-build frames read back exactly what the
  // build consumed — no key-set drift, no rebuild churn.
  const sourceOptions = sourceExtrudeOptions(textObject, splitState);
  const extrudeOptions = {
    amount: depth,
    depth,
    bevelEnabled: false,
    curveSegments: 6,
  };
  for (const key of Object.keys(sourceOptions)) {
    extrudeOptions[key] = sourceOptions[key];
  }
  const renderRoot = new THREE.Object3D();
  renderRoot.name = "ExpressText letters";
  const pending = [];
  try {
    for (const unit of layout.units) {
      const shapes = createLetterShapes(THREE, font, unit.character, size);
      if (!shapes.length) continue;
      const geometry = new THREE.ExtrudeGeometry(shapes, extrudeOptions);
      const box = finiteBox(geometry);
      if (!box) {
        geometry.dispose?.();
        continue;
      }
      pending.push({ unit, geometry, box });
    }
    if (!pending.length) {
      disposeExpressRendering(splitState);
      return false;
    }
    // Whole-text bounds first, so every anchor carries the native
    // positionMode centering and letters land where the untouched text is.
    const bounds = {
      min: [Infinity, Infinity, Infinity],
      max: [-Infinity, -Infinity, -Infinity],
    };
    for (const item of pending) {
      const box = item.box;
      bounds.min[0] = Math.min(bounds.min[0], box.min[0] + item.unit.x);
      bounds.min[1] = Math.min(bounds.min[1], box.min[1] + item.unit.y);
      bounds.min[2] = Math.min(bounds.min[2], box.min[2]);
      bounds.max[0] = Math.max(bounds.max[0], box.max[0] + item.unit.x);
      bounds.max[1] = Math.max(bounds.max[1], box.max[1] + item.unit.y);
      bounds.max[2] = Math.max(bounds.max[2], box.max[2]);
      bounds.empty = false;
    }
    const positionMode = propertyValue(textObject.properties?.positionMode, 0, 0);
    const centerOffset = getExpressCenterOffset(bounds, positionMode);
    const entries = [];
    for (const item of pending) {
      const box = item.box;
      const unit = item.unit;
      const cx = (box.min[0] + box.max[0]) / 2;
      const cy = (box.min[1] + box.max[1]) / 2;
      const anchor = new THREE.Object3D();
      anchor.name = `Letter ${unit.index + 1}`;
      anchor.position.set(
        unit.x + cx + centerOffset[0],
        unit.y + cy + centerOffset[1],
        (box.min[2] + box.max[2]) / 2 + centerOffset[2]
      );
      const mesh = new THREE.Mesh(item.geometry, sourceMesh.material);
      mesh.name = unit.character;
      mesh.position.set(-cx, -cy, -(box.min[2] + box.max[2]) / 2);
      copyMeshState(sourceMesh, mesh);
      anchor.add(mesh);
      renderRoot.add(anchor);
      entries.push({
        index: unit.index,
        count: layout.count,
        character: unit.character,
        geometry: item.geometry,
        anchor,
        mesh,
        base: [anchor.position.x, anchor.position.y, anchor.position.z],
        copies: [],
        chunks: [],
        chunkCenter: [cx, cy, (box.min[2] + box.max[2]) / 2],
      });
      // Repeater ghosts: extra meshes sharing the letter geometry, placed
      // per frame by updateExpressRendering. Materials clone once here so
      // per-copy fade never touches the shared source material.
      const copyCounts = Array.isArray(repeatCounts) ? repeatCounts : [];
      const entry = entries[entries.length - 1];
      for (let ri = 0; ri < copyCounts.length; ri += 1) {
        const total = Math.max(
          0,
          Math.min(REPEATER_MAX_COPIES, Math.floor(numberValue(copyCounts[ri], 0)))
        );
        for (let slot = 1; slot <= total; slot += 1) {
          const node = new THREE.Object3D();
          node.name = `Letter ${unit.index + 1} copy ${slot}`;
          const mesh = new THREE.Mesh(item.geometry, sourceMesh.material);
          mesh.name = `${unit.character}#${slot}`;
          mesh.position.set(-cx, -cy, -(box.min[2] + box.max[2]) / 2);
          copyMeshState(sourceMesh, mesh);
          let ownMaterial = false;
          try {
            if (sourceMesh.material && typeof sourceMesh.material.clone === "function") {
              mesh.material = sourceMesh.material.clone();
              mesh.material.transparent = true;
              ownMaterial = true;
            }
          } catch (_clone) {}
          node.add(mesh);
          renderRoot.add(node);
          entry.copies.push({ node, mesh, ownMaterial, ri, slot });
        }
      }
      // Voronoi chunks from the first layer asking for them: partition
      // the letter geometry once here; motion sums per frame below.
      // Chunk meshes share no geometry (each owns its triangles).
      const triangleArrays = voronoiSpec ? geometryTriangleArrays(item.geometry) : null;
      if (triangleArrays && triangleArrays.positions.length >= 9) {
        const cells = splitVoronoiCells(
          triangleArrays.positions,
          triangleArrays.normals,
          triangleArrays.uvs,
          voronoiSpec.chunks,
          voronoiSpec.seed
        );
        const seedInt = Math.round(numberValue(voronoiSpec.seed, 1) * 1000);
        const cz = (box.min[2] + box.max[2]) / 2;
        for (let ci = 0; ci < cells.length; ci += 1) {
          const cell = cells[ci];
          const geometry = new THREE.BufferGeometry();
          setChunkAttribute(THREE, geometry, "position", cell.position, 3);
          setChunkAttribute(THREE, geometry, "normal", cell.normal, 3);
          setChunkAttribute(THREE, geometry, "uv", cell.uv, 2);
          const mesh = new THREE.Mesh(geometry, sourceMesh.material);
          mesh.name = `${unit.character}+${ci}`;
          mesh.position.set(-cx, -cy, -cz);
          copyMeshState(sourceMesh, mesh);
          const node = new THREE.Object3D();
          node.name = `Letter ${unit.index + 1} chunk ${ci}`;
          node.visible = false;
          node.add(mesh);
          renderRoot.add(node);
          const dx = cell.center[0] - cx;
          const dy = cell.center[1] - cy;
          const dz = cell.center[2] - cz;
          const len = Math.hypot(dx, dy, dz);
          entry.chunks.push({
            node,
            mesh,
            geometry,
            center: cell.center,
            dir: len > 1e-9 ? [dx / len, dy / len, dz / len] : [0, 1, 0],
            sign: [0, 1, 2].map((ax) =>
              hashLattice(ci, unit.index * 131 + ax * 17, seedInt) > 0.5 ? 1 : -1
            ),
          });
        }
      }
    }
    if (sourceMesh.parent) sourceMesh.parent.add(renderRoot);
    else if (sourceMesh.add) sourceMesh.add(renderRoot);
    retainNativeGeometry(textObject, splitState);
    if (!splitState.emptyGeometry && typeof THREE.BufferGeometry === "function") {
      splitState.emptyGeometry = new THREE.BufferGeometry();
    }
    if (splitState.emptyGeometry) sourceMesh.geometry = splitState.emptyGeometry;
    splitState.lastExtrudeOptions = { ...sourceOptions };
    splitState.renderRoot = renderRoot;
    splitState.entries = entries;
    splitState.textCenter = getExpressTextCenter(bounds, centerOffset);
    splitState.signature = expressSignature(textObject);
    return true;
  } catch (_error) {
    disposeExpressRendering(splitState);
    return false;
  }
}

let transformScratch = null;

function scratchFor(THREE) {
  if (!transformScratch || transformScratch.THREE !== THREE) {
    transformScratch = {
      THREE,
      euler: new THREE.Euler(),
      matrix: new THREE.Matrix4(),
      vector: new THREE.Vector3(),
    };
  }
  return transformScratch;
}

function resetEuler(euler, x, y, z, order) {
  if (typeof euler.set === "function") return euler.set(x, y, z, order);
  euler.x = x;
  euler.y = y;
  euler.z = z;
  euler.order = order;
  return euler;
}

function setNodePosition(THREE, node, x, y, z) {
  if (typeof node.position.set === "function") node.position.set(x, y, z);
  else node.position.copy(scratchFor(THREE).vector.set(x, y, z));
}

function applyLetterTransform(THREE, node, base, controls, pivotPoint, eulerOrder) {
  const order = PZ_EULER_ORDERS.has(eulerOrder) ? eulerOrder : "XYZ";
  const pos = controls.position;
  const rot = controls.rotation;
  const scl = controls.scale;
  const pivot = pivotPoint || base;
  const centered =
    pivot === base ||
    (pivot[0] === base[0] && pivot[1] === base[1] && pivot[2] === base[2]);
  node.matrixAutoUpdate = true;
  if (centered) {
    // Character pivot: the rotation spins the letter inside its position
    // offset (in place), so scattered letters turn without swinging out
    // of the text. Scale still rides the offset, as before.
    setNodePosition(
      THREE,
      node,
      pivot[0] + pos[0] * scl[0],
      pivot[1] + pos[1] * scl[1],
      pivot[2] + pos[2] * scl[2]
    );
  } else {
    // Text pivot: orbit about the string center, as before.
    const scratch = scratchFor(THREE);
    const euler = resetEuler(scratch.euler, rot[0], rot[1], rot[2], order);
    const rotMat = scratch.matrix.makeRotationFromEuler(euler);
    const v = scratch.vector;
    v.set(
      base[0] + pos[0] - pivot[0],
      base[1] + pos[1] - pivot[1],
      base[2] + pos[2] - pivot[2]
    );
    v.applyMatrix4(rotMat);
    setNodePosition(
      THREE,
      node,
      pivot[0] + v.x * scl[0],
      pivot[1] + v.y * scl[1],
      pivot[2] + v.z * scl[2]
    );
  }
  node.rotation.set(rot[0], rot[1], rot[2], order);
  node.scale.set(
    Math.max(1e-6, scl[0]),
    Math.max(1e-6, scl[1]),
    Math.max(1e-6, scl[2])
  );
}

/* ------------------------------------------------- connected letter run */

// Geometry-producing sections (Repeater copies, Voronoi chunks) need the
// renderer that creates and updates their extra meshes. The shared Text+ glyph
// path only carries transforms, so a text whose stack produces geometry falls
// back to the standalone ExpressText+ renderer and keeps its own meshes.
function voronoiSpecFor(stack, frame) {
  // Voronoi partition from the first layer asking for chunks; motion
  // sums every layer per frame below. Seed rides the signature so a
  // re-roll rebuilds the cells.
  for (const layer of stack) {
    if (layer && layer.kind === "voronoi" && numberValue(readProp(layer.props, "voronoiEnable", frame, 1), 1)) {
      const chunks = Math.max(
        0,
        Math.min(64, Math.floor(numberValue(readProp(layer.props, "voronoiChunks", frame, 8), 8)))
      );
      if (chunks > 0) return { chunks, seed: readProp(layer.props, "voronoiSeed", frame, 1) };
    }
  }
  return null;
}

// What one text's stack asks for this frame, computed once and cached on the
// frame's update record so the letter run and the renderer agree.
function expressPlanFor(container, text, layers, frame, update) {
  const cached = update?.plans.get(text);
  if (cached) return cached;
  const stack = stackLayersFor(container, layers);
  const repeaters = repeaterSpecsFor(stack, frame);
  const voronoi = voronoiSpecFor(stack, frame);
  const plan = {
    container,
    stack,
    repeaters,
    voronoi,
    producesGeometry: !!voronoi || repeaters.some(spec => spec.copies > 0),
  };
  update?.plans.set(text, plan);
  return plan;
}

function expressPlan(text, frame, layers = collectExpressObjects(text), container = expressContainerOf(layers)) {
  if (!container) return null;
  const update = expressUpdateOf(container, frame);
  return expressPlanFor(container, text, layers, frame, update);
}

// Text+ asks before it splits: a geometry-producing stack keeps the standalone
// ExpressText+ renderer, so Text+ must restore the native text and stay out.
function usesExpressGeometry(text, frame) {
  return state.liveExpressCount > 0 && expressPlan(text, frame)?.producesGeometry === true;
}

function signatureUnchanged(textObject, splitState, repeaters, voronoiSpec) {
  const parts = splitState.sigParts;
  if (!parts || !splitState.renderRoot) return false;
  const sourceMesh = textObject.threeObj;
  if (!sourceMesh || sourceMesh.geometry !== splitState.emptyGeometry) return false;
  const props = textObject.properties;
  const text = propertyValue(props?.text, 0, "");
  const size = propertyValue(props?.size, 0, [20, 3]);
  const s0 = Array.isArray(size) ? size[0] : size;
  const s1 = Array.isArray(size) ? size[1] : undefined;
  const spacing = propertyValue(props?.spacing, 0, 0);
  const hasFont = !!(textObject.font?.font3d?.data);
  const positionMode = propertyValue(props?.positionMode, 0, 0);
  if (parts.text !== text || parts.s0 !== s0 || parts.s1 !== s1 ||
      parts.spacing !== spacing || parts.hasFont !== hasFont || parts.positionMode !== positionMode) {
    return false;
  }
  if (parts.voronoiChunks !== (voronoiSpec ? voronoiSpec.chunks : -1) ||
      parts.voronoiSeed !== (voronoiSpec ? voronoiSpec.seed : null)) {
    return false;
  }
  const prevRefs = splitState.repeatLayers;
  if (!prevRefs || prevRefs.length !== repeaters.length) return false;
  for (let i = 0; i < repeaters.length; i += 1) {
    if (prevRefs[i] !== repeaters[i].source || parts.repeatCounts[i] !== repeaters[i].copies) return false;
  }
  return true;
}

function recordSigParts(textObject, splitState, repeaters, voronoiSpec) {
  const props = textObject.properties;
  const size = propertyValue(props?.size, 0, [20, 3]);
  splitState.sigParts = {
    text: propertyValue(props?.text, 0, ""),
    s0: Array.isArray(size) ? size[0] : size,
    s1: Array.isArray(size) ? size[1] : undefined,
    spacing: propertyValue(props?.spacing, 0, 0),
    hasFont: !!(textObject.font?.font3d?.data),
    positionMode: propertyValue(props?.positionMode, 0, 0),
    voronoiChunks: voronoiSpec ? voronoiSpec.chunks : -1,
    voronoiSeed: voronoiSpec ? voronoiSpec.seed : null,
    repeatCounts: repeaters.map((r) => r.copies),
  };
}

// Prepare geometry for every Text before evaluating the connected run. Native
// source rebuilds can otherwise occur later in the Group update traversal.
function prepareExpressRendering(textObject, splitState, { repeaters, voronoi: voronoiSpec }) {
  if (textObject.fontNeedsUpdate && typeof textObject.updateFont === "function") {
    textObject.updateFont();
    textObject.fontNeedsUpdate = false;
  }
  if (textObject.geometryNeedsUpdate && typeof textObject.updateGeometry === "function") {
    textObject.updateGeometry();
    textObject.geometryNeedsUpdate = false;
  }
  if (!signatureUnchanged(textObject, splitState, repeaters, voronoiSpec)) {
    const signature = expressSignature(textObject);
    const repeatKey = repeaters.map((r) => r.copies).join(",");
    const voronoiKey = voronoiSpec ? `${voronoiSpec.chunks}:${voronoiSpec.seed}` : "";
    const fullSig = signature == null ? null : `${signature}|repeat:${repeatKey}|voronoi:${voronoiKey}`;
    // Stable section identities (reorder-safe): wrapper layers churn every
    // frame, their source objects do not.
    const refs = repeaters.map((r) => r.source);
    const refsChanged =
      !splitState.repeatLayers ||
      refs.length !== splitState.repeatLayers.length ||
      refs.some((l, i) => l !== splitState.repeatLayers[i]);
    if (!splitState.renderRoot || splitState.signature !== fullSig || refsChanged) {
      if (!buildExpressRendering(textObject, splitState, repeaters.map((r) => r.copies), voronoiSpec)) return;
      splitState.signature = fullSig;
      splitState.repeatLayers = refs;
    }
    recordSigParts(textObject, splitState, repeaters, voronoiSpec);
  }
  // Native parentChanged() can move the mesh without changing geometry.
  const sourceMesh = textObject.threeObj;
  const parent = sourceMesh?.parent || sourceMesh;
  if (parent && splitState.renderRoot?.parent !== parent) parent.add(splitState.renderRoot);
  return repeaters;
}

// Prepare the whole connected run once per container update. Every Text used to
// prepare all its siblings again, which costs n*(n-1) sibling preparations a
// frame (90 for 10 texts, 1560 for 40). The update record keeps the first
// result and hands it back while the frame lasts; the record dies with the
// update, so live layout and outliner edits are seen on the next draw.
function prepareExpressRun(container, textObject, frame, ownEntries) {
  const record = expressUpdateOf(container, frame) || { frame, plans: new Map(), prepared: new Map() };
  const texts = record.texts || (record.texts = textsForRun(container, frame));
  if (!texts.includes(textObject)) texts.push(textObject);
  const textPlus = state.PZ?.object3d?.text?.zoidiumTextPlusRendering;
  const prepare = (text) => {
    if (record.prepared.has(text)) return record.prepared.get(text);
    const plan = text === textObject
      ? expressPlanFor(container, text, collectExpressObjects(text), frame, record)
      : expressPlan(text, frame, collectExpressObjects(text), container);
    let result;
    if (text === textObject && ownEntries) {
      // The caller already has this text's own letters and their repeated or
      // chunked meshes for the frame; it only needs the run around them.
      result = { entries: Array.isArray(ownEntries) ? ownEntries : ownEntries.entries };
    } else if (text !== textObject && !plan?.producesGeometry && textPlus?.owns(text)) {
      const shared = textPlus.prepare(text, frame);
      result = { entries: shared?.entries.filter(entry => entry.mesh) || [] };
    } else {
      textPlus?.restore(text);
      result = {
        repeaters: plan ? prepareExpressRendering(text, getSplitState(text), plan) : null,
        entries: state.splitStates.get(text)?.entries || [],
      };
    }
    record.prepared.set(text, result);
    return result;
  };
  const layout = record.layout || (record.layout = collectLetterRun(texts, frame,
    (text) => prepare(text).entries));
  return {
    repeaters: record.prepared.get(textObject)?.repeaters,
    run: runForText(layout, textObject, lettersScopeOf(container, frame) === LETTERS_SCOPE_PER_TEXT, frame),
  };
}

// Whether any key of the path choice, or an expression, can pick an object.
function followsSplineObject({ kind, props }) {
  if (kind !== "spline") return false;
  const path = typeof props?.get === "function" ? props.get("splinePath") : props?.splinePath;
  return !!path?.expression || path?.keyframes?.some(key => Number(key.value) === 3) || false;
}

function createLetterEvaluator(textObject, stack, container, run, center, frame, selectionLayers = stack) {
  const containerProps = getExpressProperties(container);
  const globalList = { order: run.order, total: run.total };
  // One shared pivot per frame: when any stacked effector asks for the
  // Text pivot the whole stack rotates/scales about the string center,
  // otherwise each letter turns about its own center.
  let textPivot = false;
  for (const layer of stack) {
    const pivotKey = EFFECTOR_PIVOT_KEYS[layer.kind];
    if (
      pivotKey &&
      Math.round(numberValue(readProp(layer.props, pivotKey, frame, 0), 0)) === 1
    ) {
      textPivot = true;
      break;
    }
  }
  const sharedPivot = textPivot ? center || [0, 0, 0] : null;
  let sequence;
  try { sequence = textObject.getParentOfType?.(state.PZ?.sequence); } catch (_detached) {}
  if (!sequence) { try { sequence = textObject.parentProject?.sequence || null; } catch (_detached) {} }
  const aux = {
    rate: propertyValue(sequence?.properties?.rate, frame, 30),
    clock: container.properties?.zoidiumClockOffset || 0,
    extent: run.extent,
    bases: run.bases,
    selfWorld: run.selfWorld,
    // The Delay cache partitions a shared-field generation by this Text, so
    // each text keeps its own letter capacity (dev's per-text behaviour).
    text: textObject,
  };
  if (stack.some(followsSplineObject)) aux.splineObjects = createSplineObjectResolver(textObject);
  if (run.fieldAcrossTexts) {
    const fields = stack.filter(mayUseSharedField);
    if (fields.length) {
      aux.fieldPlacement = createFieldSampler(textObject, frame);
      // Geometry effectors apply their fields outside the Delay simulation.
      if (fields.some(layer => layer.kind !== "repeater" && layer.kind !== "voronoi")) {
        aux.delayFieldPlacement = aux.fieldPlacement;
      }
    }
  }
  const controlsScratch = blankControls();
  return {
    globalList,
    sharedPivot,
    aux,
    evaluate(entry, at = frame) {
      if (at === frame) {
        return evaluateStackInto(stack, containerProps, at, run.selfStart + entry.index, globalList, entry.base, aux, selectionLayers, controlsScratch);
      }
      return evaluateStack(stack, containerProps, at, run.selfStart + entry.index, globalList, entry.base, aux, selectionLayers);
    },
  };
}

function updateExpressRendering(textObject, splitState, layers, frame) {
  const THREE = state.THREE;
  const sourceMesh = textObject.threeObj;
  const container = expressContainerOf(layers);
  if (!THREE || !sourceMesh || !container) return;
  const plan = expressPlan(textObject, frame, layers, container);
  if (!plan) return;
  const { stack } = plan;
  const { repeaters, run } = prepareExpressRun(container, textObject, frame);
  if (!repeaters) return;
  // The split root is a sibling of the native mesh. Its actual parent
  // already applies every Group transform, so copy only the native local pose.
  try {
    const root = splitState.renderRoot;
    if (root.parent !== sourceMesh && sourceMesh.position && sourceMesh.rotation && sourceMesh.scale) {
      root.position.copy(sourceMesh.position);
      root.rotation.copy(sourceMesh.rotation);
      root.scale.copy(sourceMesh.scale);
    } else {
      const local = root.parent === sourceMesh
        ? { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], eulerOrder: "XYZ" }
        : ownTransformOf(textObject, frame);
      root.position.set(local.position[0], local.position[1], local.position[2]);
      root.rotation.set(local.rotation[0], local.rotation[1], local.rotation[2], local.eulerOrder);
      root.scale.set(local.scale[0], local.scale[1], local.scale[2]);
    }
  } catch (_rootTransform) {}
  const { globalList, sharedPivot, aux, evaluate } = createLetterEvaluator(
    textObject, stack, container, run, splitState.textCenter, frame);
  const plainLists = plainListsAt(stack, frame);
  const usesEcho = repeaters.some((r) => r.mode === 2 && r.copies > 0);
  const hasChunks = splitState.entries.length > 0 && splitState.entries[0].chunks?.length > 0;
  const voronoiLayers = hasChunks ? prepareVoronoiLayers(stack, frame, globalList, plainLists, aux) : null;
  for (let ei = 0; ei < splitState.entries.length; ei += 1) {
    const entry = splitState.entries[ei];
    copyMeshState(sourceMesh, entry.mesh);
    const globalIndex = run.selfStart + entry.index;
    const controls = evaluate(entry);
    const order = controls.eulerOrder || "XYZ";
    applyLetterTransform(THREE, entry.anchor, entry.base, controls, sharedPivot || entry.base, order);
    // Echo ghosts trail the letter's motion: sample the previous frame.
    let velocity = null;
    if (entry.copies && entry.copies.length && usesEcho) {
      const prev = evaluate(entry, frame - 1);
      velocity = [
        controls.position[0] - prev.position[0],
        controls.position[1] - prev.position[1],
        controls.position[2] - prev.position[2],
      ];
    }
    for (const copy of entry.copies || []) {
      const spec = repeaters[copy.ri];
      const node = copy.node;
      if (!spec) {
        node.visible = false;
        continue;
      }
      const ctx = letterContext(spec.layer.props, "repeater", frame, globalIndex, globalList, plainLists);
      const w = isLetterSelected(ctx.selected, globalIndex)
        ? applyFieldWeight(ctx.strength, spec.layer.props, "repeater", frame, entry.base, aux)
        : 0;
      if (!(w > 0)) {
        node.visible = false;
        continue;
      }
      node.visible = true;
      const raw = repeaterCopyOffset(spec, globalIndex, copy.slot, velocity);
      node.position.set(
        entry.anchor.position.x + raw[0] * w,
        entry.anchor.position.y + raw[1] * w,
        entry.anchor.position.z + raw[2] * w
      );
      node.rotation.copy(entry.anchor.rotation);
      node.scale.copy(entry.anchor.scale);
      if (copy.ownMaterial && copy.mesh.material) {
        const op = repeaterCopyOpacity(spec, copy.slot);
        try {
          if (Math.abs(numberValue(copy.mesh.material.opacity, 1) - op) > 1e-6) {
            copy.mesh.material.opacity = op;
          }
          const wantTransparent = op < 0.999;
          if (!!copy.mesh.material.transparent !== wantTransparent) {
            copy.mesh.material.transparent = wantTransparent;
          }
        } catch (_fade) {}
      }
    }
    if (entry.chunks && entry.chunks.length) {
      updateVoronoiChunks(entry, voronoiLayers, frame, globalIndex, globalList, plainLists, aux);
    }
  }
}

// Every stack layer must be inserted at its own scene position, not all at
// the container's. A standalone ExpressText+ effector can sit between two
// Text+ wrappers (container -> Character Transform -> Plain effector ->
// Character Transform -> Text), and its translation then composes after the
// outer wrapper but before the inner one. Slots number the Text+ chain from
// the text outwards, so a layer slots in exactly below the wrapper it is
// tributed to.
function expressTransformGroups(textObject, container, stack, textPlusLayers) {
  const slots = new Map();
  let index = textPlusLayers.length;
  let parent = getAncestorObject(textObject);
  for (let depth = 0; parent && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    if (parent === textPlusLayers[index - 1]) index -= 1;
    if (parent === container || parent.zoidiumExpressEffector) slots.set(parent, index);
    parent = getAncestorObject(parent);
  }
  const groups = new Map();
  for (const layer of stack) {
    // A layer the walk did not reach lives on the container itself.
    const slot = slots.get(layer.source) ?? slots.get(container);
    if (!groups.has(slot)) groups.set(slot, []);
    groups.get(slot).push(layer);
  }
  return groups;
}

function prepareSharedExpressTransform(textObject, frame, splitState, textPlusLayers) {
  if (state.liveExpressCount === 0) return [];
  const layers = collectExpressObjects(textObject);
  const container = expressContainerOf(layers);
  if (!container) return [];
  const plan = expressPlan(textObject, frame, layers, container);
  // A geometry-producing stack owns its own render: Text+ must not mirror it.
  if (!plan?.stack.length || plan.producesGeometry) return [];
  const { stack } = plan;
  const { run } = prepareExpressRun(container, textObject, frame,
    splitState.entries.filter(entry => entry.mesh));
  const groups = expressTransformGroups(textObject, container, stack, textPlusLayers);
  return Array.from(groups, ([index, segment]) => {
    // Selection tokens ("plain-2", delay ranks) resolve against the whole
    // stack, so a split stack still sees every Plain list; a single group
    // keeps the old evaluation exactly.
    const { sharedPivot, evaluate } = createLetterEvaluator(textObject, segment, container, run,
      splitState.textCenter, frame, groups.size > 1 ? stack : segment);
    return {
      index,
      apply(node, entry, scale) {
        const { base } = entry;
        const controls = evaluate(entry);
        applyLetterTransform(state.THREE, node, base, controls, sharedPivot, controls.eulerOrder);
        // Text+ already positions the anchor and bakes the native text scale
        // into the glyph's layout. Apply only ExpressText+'s displacement.
        node.position.set(
          (node.position.x - base[0]) * scale[0],
          (node.position.y - base[1]) * scale[1],
          (node.position.z - base[2]) * scale[2]
        );
      },
    };
  });
}

function syncExpressRendering(textObject, frame) {
  try {
    const layers = collectExpressObjects(textObject);
    const plan = expressPlan(textObject, frame, layers);
    if (!plan) {
      if (state.splitStates.get(textObject)) restoreExpressRendering(textObject);
      return;
    }
    // Transform-only stacks render through the Text+ glyphs; geometry stacks
    // keep the standalone renderer, which supplies the extra meshes.
    if (!plan.producesGeometry && state.PZ?.object3d?.text?.zoidiumTextPlusRendering?.owns(textObject)) return;
    withLetterReads(frame, () => updateExpressRendering(textObject, getSplitState(textObject), layers, frame));
  } catch (error) {
    try {
      restoreExpressRendering(textObject);
    } catch (_inner) {}
    console.error("ExpressText+ could not update 3D text", error);
  }
}

module.exports = { retainNativeGeometry, EXTRUDE_OPTION_KEYS, applyLetterTransform, buildExpressRendering, containerLetterRun, containerTexts, disposeExpressRendering, eulerParts, expressSignature, geometryTriangleArrays, getSplitState, layoutLetterCount, letterRunFor, ownTransformOf, prepareSharedExpressTransform, restoreExpressRendering, setChunkAttribute, sourceExtrudeOptions, syncExpressRendering, textWorldOf, throughParent, updateExpressRendering, usesExpressGeometry };
