"use strict";

// Text+ character geometry: text shape generation, per-character mesh trees,
// and the reference-space transforms applied to them. Depends on utils
// (values, layout, shared state) and controls (property reads, controls).

const {
  PZ_EULER_ORDERS,
  collectTextPlusObjects,
  getCenterOffset,
  getTextCenter,
  getTextLayout,
  numberValue,
  resolveCharacterRange,
  state,
  vector3,
} = require("./text-plus-utils.js");
const {
  getTextPlusControls,
  propertyValue,
} = require("./text-plus-controls.js");
const {
  getMatrixToAncestor,
  getSplitTextScale,
  prepareRandomScatterFields,
  refScratchFor,
  sampleScatterField,
} = require("./text-plus-spatial.js");
const characterMaterials = require("./text-plus-materials.js");
const uvReference = require("./text-plus-uv-reference.js");
const {
  clearTextFontWarnings,
  countGeometryVertices,
  hasVisibleCharacters,
  reportTextFontIssue,
  reportUnavailableFont,
  watchFontLoad,
} = require("./text-plus-diagnostics.js");

// Requests contain owner identities only in private state, never in userData.
const splitRequests = new Map();
const splitTextCleanup = new FinalizationRegistry(reference => state.splitTexts.delete(reference));
const legacyScale = require("./legacy-text-scale.js");

function requestCharacterSplit(textObject, owner) {
  let owners = splitRequests.get(textObject);
  if (!owners) splitRequests.set(textObject, owners = new Set());
  owners.add(owner);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    owners.delete(owner);
    if (!owners.size && splitRequests.get(textObject) === owners) {
      splitRequests.delete(textObject);
      if (!collectTextPlusObjects(textObject).length) restoreTextRendering(textObject);
    }
  };
}

function clearCharacterSplitRequests(textObject) {
  if (textObject) splitRequests.delete(textObject);
  else splitRequests.clear();
}

// True while a Text+ owner still holds a pending character-split request
// for this text. The per-frame fast path must not skip such a text: the
// pending split may need its first build on the next update.
function hasCharacterSplitRequest(textObject) {
  try {
    const owners = textObject ? splitRequests.get(textObject) : null;
    return !!owners && owners.size > 0;
  } catch (_error) {
    return true;
  }
}

/* ----------------------------------------------------------- text rendering */

function createTextShapes(font, text, size, divisions, spacing = 0) {
  const THREE = state.THREE;
  const data = font?.data;
  if (!data) {
    return typeof font?.generateShapes === "function"
      ? font.generateShapes(text, size, divisions)
      : [];
  }
  if (!THREE?.ShapePath) return [];

  const resolution = numberValue(data.resolution, 1000);
  const scale = resolution !== 0 ? numberValue(size, 100) / resolution : 0;
  const bounds = data.boundingBox || {};
  const lineHeight =
    (numberValue(bounds.yMax, 0) -
      numberValue(bounds.yMin, 0) +
      numberValue(data.underlineThickness, 0)) *
    scale;
  const glyphs = data.glyphs || {};
  const characters = String(text == null ? "" : text).split("");
  const shapes = [];
  let offsetX = 0;
  let offsetY = 0;

  for (const character of characters) {
    if (character === "\n") {
      offsetX = 0;
      offsetY -= lineHeight;
      continue;
    }

    const glyph = glyphs[character] || glyphs["?"];
    if (!glyph) {
      // Keep the spacing step, as getTextLayout does, so split characters
      // line up with the whole Text when a font has neither glyph nor "?".
      offsetX += numberValue(spacing, 0);
      continue;
    }

    if (glyph.o) {
      const path = new THREE.ShapePath();
      const outline =
        glyph._cachedOutline || (glyph._cachedOutline = glyph.o.split(" "));

      for (let index = 0; index < outline.length; ) {
        const action = outline[index++];
        let x;
        let y;
        let cpx;
        let cpy;
        let cpx1;
        let cpy1;
        let cpx2;
        let cpy2;

        switch (action) {
          case "m":
            x = numberValue(outline[index++], 0) * scale + offsetX;
            y = numberValue(outline[index++], 0) * scale + offsetY;
            path.moveTo(x, y);
            break;
          case "l":
            x = numberValue(outline[index++], 0) * scale + offsetX;
            y = numberValue(outline[index++], 0) * scale + offsetY;
            path.lineTo(x, y);
            break;
          case "q":
            cpx = numberValue(outline[index++], 0) * scale + offsetX;
            cpy = numberValue(outline[index++], 0) * scale + offsetY;
            cpx1 = numberValue(outline[index++], 0) * scale + offsetX;
            cpy1 = numberValue(outline[index++], 0) * scale + offsetY;
            path.quadraticCurveTo(cpx1, cpy1, cpx, cpy);
            break;
          case "b":
            cpx = numberValue(outline[index++], 0) * scale + offsetX;
            cpy = numberValue(outline[index++], 0) * scale + offsetY;
            cpx1 = numberValue(outline[index++], 0) * scale + offsetX;
            cpy1 = numberValue(outline[index++], 0) * scale + offsetY;
            cpx2 = numberValue(outline[index++], 0) * scale + offsetX;
            cpy2 = numberValue(outline[index++], 0) * scale + offsetY;
            path.bezierCurveTo(cpx1, cpy1, cpx2, cpy2, cpx, cpy);
            break;
          default:
            break;
        }
      }

      for (const shape of path.toShapes()) shapes.push(shape);
    }

    offsetX += numberValue(glyph.ha, 0) * scale + numberValue(spacing, 0);
  }

  return shapes;
}

function sameObjects(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function finiteBox(geometry) {
  if (!geometry || typeof geometry.computeBoundingBox !== "function") return null;
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (
    !box ||
    !box.min ||
    !box.max ||
    !Number.isFinite(box.min.x) ||
    !Number.isFinite(box.min.y) ||
    !Number.isFinite(box.min.z) ||
    !Number.isFinite(box.max.x) ||
    !Number.isFinite(box.max.y) ||
    !Number.isFinite(box.max.z)
  ) {
    return null;
  }
  return {
    min: [box.min.x, box.min.y, box.min.z],
    max: [box.max.x, box.max.y, box.max.z],
  };
}

function expandBounds(bounds, box, x, y) {
  if (!box) return;
  bounds.min[0] = Math.min(bounds.min[0], box.min[0] + x);
  bounds.min[1] = Math.min(bounds.min[1], box.min[1] + y);
  bounds.min[2] = Math.min(bounds.min[2], box.min[2]);
  bounds.max[0] = Math.max(bounds.max[0], box.max[0] + x);
  bounds.max[1] = Math.max(bounds.max[1], box.max[1] + y);
  bounds.max[2] = Math.max(bounds.max[2], box.max[2]);
  bounds.empty = false;
}

function textGeometryOptions(textObject, font) {
  const rawSize = propertyValue(textObject.properties?.size, 0, [20, 3]);
  const size = Array.isArray(rawSize) ? rawSize : [20, 3];
  const rawBevelSize = propertyValue(
    textObject.properties?.bevelSize,
    0,
    [0.1, 0.5]
  );
  const bevelSize = Array.isArray(rawBevelSize) ? rawBevelSize : [0.1, 0.5];
  const bevelWidth = numberValue(bevelSize[1], 0.5);
  const bevelSide = Math.round(
    numberValue(propertyValue(textObject.properties?.bevelSide, 0, 0), 0)
  );
  const bevelProfile = Math.round(
    numberValue(propertyValue(textObject.properties?.bevelProfile, 0, 1), 1)
  );
  return {
    size: numberValue(size[0], 20),
    height: numberValue(size[1], 3),
    curveSegments: numberValue(propertyValue(textObject.properties?.detail, 0, 5), 5),
    font,
    bevelEnabled: Boolean(propertyValue(textObject.properties?.bevel, 0, 0)),
    bevelThickness: numberValue(bevelSize[0], 0.1),
    bevelSize: bevelWidth,
    bevelSizeInner: bevelWidth,
    bevelShift: bevelSide === 1 ? bevelWidth : 0,
    bevelSegments: Math.max(
      1,
      Math.round(numberValue(propertyValue(textObject.properties?.bevelDetail, 0, 3), 3))
    ),
    bevelRound: bevelProfile === 1,
    bevelProfile: numberValue(
      propertyValue(textObject.properties?.bevelTension, 0, 0.5),
      0.5
    ),
    amount: numberValue(size[1], 3),
    material: 0,
    extrudeMaterial: 1,
  };
}

function createCharacterGeometry(character, options, uvOffset) {
  const THREE = state.THREE;
  const font = options.font;
  const extrudeOptions = uvOffset
    ? {
        ...options,
        UVGenerator: uvReference.usableUvGenerator(
          THREE,
          uvOffset[0],
          uvOffset[1]
        ),
      }
    : options;
  if (typeof THREE?.ExtrudeGeometry === "function") {
    const shapes = createTextShapes(
      font,
      character,
      options.size,
      options.curveSegments,
      0
    );
    return new THREE.ExtrudeGeometry(shapes, extrudeOptions);
  }
  if (typeof THREE?.TextGeometry === "function") {
    return new THREE.TextGeometry(character, extrudeOptions);
  }
  return null;
}

// Attach the whole-word UV frame to every glyph built for this word. Material+
// uses it to lay out caps and walls against the whole-word bounds instead of a
// per-glyph box, so a textured Text keeps its scale and offset inside Text+.
// A runtime without a readable WorldUVGenerator keeps its native UVs unscaled,
// so it also gets no frame and the layout stays on per-glyph bounds as before.
function attachCharacterUvReference(pending, bounds) {
  if (!uvReference.worldUvGenerator(state.THREE)) return;
  for (const item of pending || []) {
    uvReference.attachReference(item?.geometry, item?.unit, bounds);
  }
}

function copyMeshState(source, target) {
  if (!source || !target) return;
  target.material = source.material;
  target.castShadow = source.castShadow;
  target.receiveShadow = source.receiveShadow;
  target.visible = source.visible;
  target.frustumCulled = source.frustumCulled;
  target.renderOrder = source.renderOrder;
  target.renderDepth = source.renderDepth;
  target.customDepthMaterial = source.customDepthMaterial;
  target.customDistanceMaterial = source.customDistanceMaterial;
  if (source.layers && target.layers) target.layers.mask = source.layers.mask;
}

function disposeCharacterRendering(splitState) {
  if (!splitState) return;
  if (splitState.renderRoot?.parent) {
    splitState.renderRoot.parent.remove(splitState.renderRoot);
  }
  for (const entry of splitState.entries || []) {
    delete entry.anchor.userData.zoidiumTextPlusCharacter;
    if (entry.mesh) delete entry.mesh.userData.zoidiumTextPlusCharacter;
    entry.geometry?.dispose?.();
  }
  if (splitState.renderRoot) delete splitState.renderRoot.userData.zoidiumTextPlusCharacters;
  splitState.renderRoot = null;
  splitState.entries = [];
  splitState.layers = [];
  splitState.lastLayoutScale = null;
}

/* --------------------------------------------- text-scale compensation */

// The Text object's own scale (possibly animated) at a frame. CM3 copies
// this property into threeObj.scale on every update. While Text+ renders
// per-character meshes, that scale is neutralized on threeObj and reapplied
// explicitly to glyph geometry and layout positions, so per-character
// rotations happen in unscaled space: a flat (Scale Z 0) text tilts like a
// card instead of being squashed in 2D. For uniform scales this composes to
// exactly the same world matrices as before.
function splitTextScaleOf(splitState) {
  return Array.isArray(splitState?.textScale)
    ? splitState.textScale
    : [1, 1, 1];
}

// Character position offsets live in unscaled character space, so they are
// scaled by the Text scale just like layout positions. Rotation and scale
// stay unscaled.
function scaleCharacterOffset(textScale, position) {
  const offset = vector3(position, [0, 0, 0]);
  const scale = Array.isArray(textScale) ? textScale : [1, 1, 1];
  return [
    numberValue(scale[0], 1) * offset[0],
    numberValue(scale[1], 1) * offset[1],
    numberValue(scale[2], 1) * offset[2],
  ];
}

// Capture the Text scale for this frame and neutralize it on threeObj.
// Idempotent within a frame: the scale is always re-read from the property.
function neutralizeTextScale(textObject, splitState, frame) {
  const textScale = getSplitTextScale(textObject, frame);
  splitState.nativeTextScale = textScale;
  if (textObject.zoidiumTextScaleMode === "legacy") {
    return legacyScale.keepNativeScale(textObject, splitState, textScale);
  }
  splitState.textScale = textScale;
  const mesh = textObject?.threeObj;
  if (mesh?.scale && typeof mesh.scale.set === "function") {
    mesh.scale.set(1, 1, 1);
  }
  return textScale;
}

function restoreTextScale(textObject, splitState) {
  const textScale = Array.isArray(splitState?.nativeTextScale || splitState?.textScale)
    ? splitState.nativeTextScale || splitState.textScale
    : null;
  const mesh = textObject?.threeObj;
  if (textScale && mesh?.scale && typeof mesh.scale.set === "function") {
    mesh.scale.set(textScale[0], textScale[1], textScale[2]);
  }
}

function scaledLayoutPosition(textScale, x, y, z) {
  return [
    textScale[0] * x,
    textScale[1] * y,
    textScale[2] * z,
  ];
}

// Reapply the (possibly animated) Text scale to anchor, pivot and mesh
// layout transforms every frame. Character node transforms are handled
// separately in updateCharacterRendering.
function syncScaledLayout(splitState) {
  const textScale = splitTextScaleOf(splitState);
  const prev = splitState.lastLayoutScale;
  if (prev && prev[0] === textScale[0] && prev[1] === textScale[1] && prev[2] === textScale[2]) {
    return;
  }
  splitState.lastLayoutScale = [textScale[0], textScale[1], textScale[2]];
  const sx = textScale[0];
  const sy = textScale[1];
  const sz = textScale[2];
  if (splitState.textPivot && Array.isArray(splitState.textCenter)) {
    splitState.textPivot.position.set(
      sx * splitState.textCenter[0],
      sy * splitState.textCenter[1],
      sz * splitState.textCenter[2]
    );
  }
  for (const entry of splitState.entries || []) {
    const layout = entry.layout;
    if (!layout) continue;
    entry.anchor.position.set(
      sx * (layout.x + layout.center[0] + layout.centerOffset[0]),
      sy * (layout.y + layout.center[1] + layout.centerOffset[1]),
      sz * (layout.center[2] + layout.centerOffset[2])
    );
    if (entry.mesh) {
      entry.mesh.position.set(
        sx * -layout.center[0],
        sy * -layout.center[1],
        sz * -layout.center[2]
      );
      entry.mesh.scale.set(sx, sy, sz);
    }
  }
}

function buildCharacterRendering(textObject, splitState, layers) {
  const THREE = state.THREE;
  const sourceMesh = textObject.threeObj;
  const font = textObject.font?.font3d;
  if (!THREE || !sourceMesh || !font) return;

  disposeCharacterRendering(splitState);
  const rawText = propertyValue(textObject.properties?.text, 0, "");
  const rawSize = propertyValue(textObject.properties?.size, 0, [20, 3]);
  const size = Array.isArray(rawSize) ? numberValue(rawSize[0], 20) : 20;
  const spacing = propertyValue(textObject.properties?.spacing, 0, 0);
  const layout = getTextLayout(rawText, font.data, size, spacing);
  const options = textGeometryOptions(textObject, font);
  const bounds = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
    empty: true,
  };
  const pending = [];

  try {
    for (const unit of layout.units) {
      let geometry = null;
      let box = null;
      geometry = createCharacterGeometry(unit.character, options, [
        unit.x,
        unit.y,
      ]);
      box = finiteBox(geometry);
      if (!box) {
        geometry.dispose?.();
        geometry = null;
      }
      expandBounds(bounds, box, unit.x, unit.y);
      pending.push({ unit, geometry, box });
    }
  } catch (error) {
    for (const item of pending) item.geometry?.dispose?.();
    throw error;
  }

  const positionMode = propertyValue(textObject.properties?.positionMode, 0, 0);
  attachCharacterUvReference(pending, bounds);
  const centerOffset = getCenterOffset(
    bounds.empty ? null : bounds,
    positionMode
  );
  const renderRoot = new THREE.Object3D();
  renderRoot.name = "Text+ characters";
  renderRoot.zoidiumTextPlusCharacters = true;
  renderRoot.userData.zoidiumTextPlusCharacters = true;
  const textPivot = new THREE.Object3D();
  textPivot.name = "Text center";
  const textCenter = getTextCenter(
    bounds.empty ? null : bounds,
    centerOffset
  );
  const textScale = splitTextScaleOf(splitState);
  textPivot.position.set(...scaledLayoutPosition(textScale, ...textCenter));
  renderRoot.add(textPivot);
  splitState.textPivot = textPivot;
  splitState.textCenter = textCenter.slice();
  const entries = [];

  for (const item of pending) {
    const center = item.box
      ? [
          (item.box.min[0] + item.box.max[0]) / 2,
          (item.box.min[1] + item.box.max[1]) / 2,
          (item.box.min[2] + item.box.max[2]) / 2,
        ]
      : [item.unit.advance / 2, 0, 0];
    const anchor = new THREE.Object3D();
    anchor.name = `Character ${item.unit.index + 1}`;
    const characterIdentity = {
      index: item.unit.index, sourceIndex: item.unit.sourceIndex, count: layout.count,
    };
    const base = [
      item.unit.x + center[0] + centerOffset[0],
      item.unit.y + center[1] + centerOffset[1],
      center[2] + centerOffset[2],
    ];
    anchor.userData.zoidiumTextPlusCharacter = { ...characterIdentity };
    anchor.position.set(...scaledLayoutPosition(textScale, ...base));
    renderRoot.add(anchor);

    const nodes = [];
    let parent = anchor;
    for (let index = 0; index < layers.length; index += 1) {
      const node = new THREE.Object3D();
      node.name = `${layers[index].defaultName || "Text+"} ${index + 1}`;
      node.zoidiumTextPlusAxis = new THREE.Vector3();
      parent.add(node);
      parent = node;
      nodes.push(node);
    }

    let mesh = null;
    if (item.geometry) {
      mesh = new THREE.Mesh(item.geometry, sourceMesh.material);
      mesh.name = item.unit.character;
      mesh.position.set(
        ...scaledLayoutPosition(textScale, -center[0], -center[1], -center[2])
      );
      mesh.scale.set(textScale[0], textScale[1], textScale[2]);
      copyMeshState(sourceMesh, mesh);
      mesh.userData.zoidiumTextPlusCharacter = { ...characterIdentity };
      parent.add(mesh);
    }

    entries.push({
      index: item.unit.index,
      count: layout.count,
      character: item.unit.character,
      base,
      geometry: item.geometry,
      box: item.box,
      anchor,
      textPivot,
      nodes,
      mesh,
      layout: {
        x: item.unit.x,
        y: item.unit.y,
        center: center.slice(),
        centerOffset: centerOffset.slice(),
      },
    });
  }

  sourceMesh.add(renderRoot);
  splitState.renderRoot = renderRoot;
  splitState.entries = entries;
  splitState.layers = layers.slice();
  splitState.lastLayoutScale = [textScale[0], textScale[1], textScale[2]];
  splitState.font = font;
  splitState.fontData = font.data;
  reportCharacterBuildResult(textObject, pending);
}

// Warns once when a non-blank Text built some (or all) of its characters to
// empty geometry. A fully successful build, or
// a legitimately blank string, clears the throttle so later failures warn
// again and a recovered font stays silent.
function reportCharacterBuildResult(textObject, pending) {
  let visible = 0;
  let empty = 0;
  for (const item of pending || []) {
    if (!hasVisibleCharacters(item?.unit?.character)) continue;
    visible += 1;
    if (!item?.geometry || countGeometryVertices(item.geometry) === 0) {
      empty += 1;
    }
  }
  if (visible === 0 || empty === 0) {
    clearTextFontWarnings(textObject);
    return;
  }
  if (empty >= visible) {
    reportTextFontIssue(textObject, "zero-vertices");
    return;
  }
  reportTextFontIssue(textObject, "empty-characters", {
    missing: empty,
    total: visible,
  });
}

function captureSourceGeometry(textObject, splitState) {
  const THREE = state.THREE;
  const mesh = textObject.threeObj;
  if (!THREE || !mesh || mesh.geometry === splitState.emptyGeometry) return false;

  if (splitState.fullGeometry && splitState.fullGeometry !== mesh.geometry) {
    splitState.fullGeometry.dispose?.();
  }
  splitState.fullGeometry = mesh.geometry;
  splitState.emptyGeometry = new THREE.Geometry();
  mesh.geometry = splitState.emptyGeometry;
  return true;
}

function applyReferenceSpaceCharacterTransform(
  THREE,
  node,
  controls,
  referenceObject,
  pivotObject
) {
  if (
    !THREE?.Matrix4 ||
    !THREE.Vector3 ||
    !THREE.Euler ||
    !THREE.Quaternion ||
    !node?.parent ||
    !node.matrix ||
    !referenceObject
  ) {
    return false;
  }

  const s = refScratchFor(THREE);
  const parentToReference = getMatrixToAncestor(THREE, node.parent, referenceObject, s?.parentMat);
  if (!parentToReference) return false;
  const pivotToReference = pivotObject
    ? getMatrixToAncestor(THREE, pivotObject, referenceObject, s?.pivotMat)
    : parentToReference;
  if (!pivotToReference) return false;
  if (
    typeof parentToReference.determinant === "function" &&
    Math.abs(parentToReference.determinant()) < 1e-12
  ) {
    return false;
  }

  const order = PZ_EULER_ORDERS.has(controls.eulerOrder)
    ? controls.eulerOrder
    : "XYZ";
  const pivot = (s ? s.pivot.set(0, 0, 0) : new THREE.Vector3(0, 0, 0)).applyMatrix4(pivotToReference);
  const position = s
    ? s.position.set(controls.position[0], controls.position[1], controls.position[2])
    : new THREE.Vector3(...controls.position);
  const scale = s
    ? s.scale.set(controls.scale[0], controls.scale[1], controls.scale[2])
    : new THREE.Vector3(...controls.scale);
  const rotation = s
    ? s.rotation.set(controls.rotation[0], controls.rotation[1], controls.rotation[2], order)
    : new THREE.Euler(controls.rotation[0], controls.rotation[1], controls.rotation[2], order);
  const quaternion = (s ? s.quaternion : new THREE.Quaternion()).setFromEuler(rotation);
  const shake = numberValue(controls.shake, 0);
  if (shake !== 0) {
    const axis = vector3(controls.shakeAxis, [0, 0, 1]);
    const shakeAxis = s ? s.shakeAxis.set(axis[0], axis[1], axis[2]) : new THREE.Vector3(...axis);
    if (shakeAxis.lengthSq() > 1e-12) {
      const sq = s ? s.shakeQuat : new THREE.Quaternion();
      quaternion.multiply(sq.setFromAxisAngle(shakeAxis.normalize(), shake));
    }
  }
  const transform = (s ? s.transformMat : new THREE.Matrix4()).compose(position, quaternion, scale);
  const negMat = (s ? s.negMat : new THREE.Matrix4()).makeTranslation(-pivot.x, -pivot.y, -pivot.z);
  const aroundPivot = (s ? s.aroundMat : new THREE.Matrix4())
    .makeTranslation(pivot.x, pivot.y, pivot.z)
    .multiply(transform)
    .multiply(negMat);
  const localTransform = (s ? s.localMat : new THREE.Matrix4())
    .getInverse(parentToReference)
    .multiply(aroundPivot)
    .multiply(parentToReference);

  node.matrixAutoUpdate = false;
  node.matrix.copy(localTransform);
  node.matrixWorldNeedsUpdate = true;
  return true;
}

function getCharacterTransformReference(textPlus, controls, textPivot) {
  const pivotObject = controls.pivot === "text" ? textPivot : null;
  return {
    pivotObject,
    referenceObject: pivotObject?.parent || textPlus?.threeObj || null,
  };
}

function applyCharacterTransform(node, controls, textPlus, textPivot, textScale) {
  const { pivotObject, referenceObject } = getCharacterTransformReference(
    textPlus,
    controls,
    textPivot
  );
  // Character offsets are scaled like layout positions; rotation and scale
  // stay in unscaled character space.
  if (textPlus?.zoidiumTextPlusMode === "random-scatter" || pivotObject) {
    const scaledControls = {
      ...controls,
      position: scaleCharacterOffset(textScale, controls.position),
    };
    if (applyReferenceSpaceCharacterTransform(
      state.THREE,
      node,
      scaledControls,
      referenceObject,
      pivotObject
    )) {
      return;
    }
  }

  const pos = controls.position;
  const scale = Array.isArray(textScale) ? textScale : [1, 1, 1];
  node.matrixAutoUpdate = true;
  node.position.set(
    numberValue(scale[0], 1) * numberValue(pos[0], 0),
    numberValue(scale[1], 1) * numberValue(pos[1], 0),
    numberValue(scale[2], 1) * numberValue(pos[2], 0)
  );
  node.scale.set(controls.scale[0], controls.scale[1], controls.scale[2]);
  const order = PZ_EULER_ORDERS.has(controls.eulerOrder)
    ? controls.eulerOrder
    : "XYZ";
  node.rotation.set(
    controls.rotation[0],
    controls.rotation[1],
    controls.rotation[2],
    order
  );

  if (controls.shake !== 0) {
    const axis = node.zoidiumTextPlusAxis;
    axis.set(controls.shakeAxis[0], controls.shakeAxis[1], controls.shakeAxis[2]);
    if (axis.lengthSq() > 1e-12) {
      node.rotateOnAxis(axis.normalize(), controls.shake);
    }
  }
}

function updateCharacterRendering(textObject, splitState, layers, frame) {
  const sourceMesh = textObject.threeObj;
  if (!state.THREE || !sourceMesh) return;
  const textScale = neutralizeTextScale(textObject, splitState, frame);
  if (!sameObjects(splitState.layers, layers)) {
    buildCharacterRendering(textObject, splitState, layers);
  }
  syncScaledLayout(splitState);
  // ExpressText+ layers insert at their scene positions inside the Text+
  // chain, so one glyph can carry several transform nodes.
  const expressApi = state.PZ?.object3d?.text?.zoidiumExpressTextRendering;
  const runBody = () => {
    const express = expressApi?.prepare(textObject, frame, splitState, layers) || [];
    const expressSlots = express.length ? express.map(group => group.index) : [];
    const scatterFields = prepareRandomScatterFields(layers, frame);
    let rangeOffset = 0;
    let rangeTotal = 0;
    try {
      rangeOffset = propertyValue(textObject?.properties?.characterIndexOffset, frame, 0);
      rangeTotal = propertyValue(textObject?.properties?.characterCountOverride, frame, 0);
    } catch (_range) {}
    const hasMaterialLayer = layers.some(layer => layer.zoidiumTextPlusMode === "character-material");
    const isLegacyScale = textObject.zoidiumTextScaleMode === "legacy";

    for (let ei = 0; ei < splitState.entries.length; ei += 1) {
      const entry = splitState.entries[ei];
      copyMeshState(sourceMesh, entry.mesh);
      const range = resolveCharacterRange(rangeOffset, rangeTotal, entry.index, entry.count);
      const materialOwner = hasMaterialLayer
        ? characterMaterials.resolve(layers, frame, range.index, range.count)
        : null;
      characterMaterials.apply(entry, sourceMesh.material, materialOwner, frame);
      const expressNodes = (expressSlots.length || entry.expressNodes?.length)
        ? syncExpressNodes(entry, expressSlots)
        : null;
      for (let index = 0; index < layers.length; index += 1) {
        const controls = getTextPlusControls(
          layers[index],
          frame,
          range.index,
          range.count,
          sampleScatterField(scatterFields[index], entry, layers[index])
        );
        if (isLegacyScale) {
          legacyScale.applyCharacterTransform(entry.nodes[index], controls, layers[index], entry.textPivot, {
            getCharacterTransformReference, applyReferenceSpaceCharacterTransform,
            THREE: state.THREE, PZ_EULER_ORDERS,
          });
        } else applyCharacterTransform(
          entry.nodes[index],
          controls,
          layers[index],
          entry.textPivot,
          textScale
        );
      }
      if (expressNodes) {
        for (let index = 0; index < expressNodes.length; index += 1) {
          express[index].apply(expressNodes[index].node, entry, splitState.textScale);
        }
      }
    }
  };
  if (typeof expressApi?.withFrame === "function") expressApi.withFrame(frame, runBody);
  else runBody();
}

// One ExpressText+ node per slot. Slots are the indices in the Text+
// chain below which ExpressText+ layers sit, so a glyph whose wrapper chain
// has a standalone effector between two wrappers gets one node per gap.
function syncExpressNodes(entry, slots) {
  if (!entry.mesh) {
    entry.expressNodes = [];
    return entry.expressNodes;
  }
  const nodes = entry.expressNodes || [];
  entry.expressNodes = nodes;
  const stale = nodes.length !== slots.length || nodes.some(({ index }, part) => index !== slots[part]);
  if (stale) {
    // Rebuild from scratch: unwrap in reverse so nested nodes unstack cleanly.
    for (let part = nodes.length - 1; part >= 0; part -= 1) {
      const { node, child } = nodes[part];
      if (child && node.parent) node.parent.add(child);
      node.parent?.remove(node);
    }
    entry.expressNodes = slots.map(index => {
      const node = new state.THREE.Object3D();
      node.name = "ExpressText+ transform";
      const child = entry.nodes[index] || entry.mesh;
      child.parent.add(node);
      node.add(child);
      return { index, node, child };
    });
  }
  // Text+ reference-space controls measure the Text+ chain before ExpressText+.
  for (const { node } of entry.expressNodes) {
    node.matrixAutoUpdate = true;
    node.position.set(0, 0, 0);
    node.rotation.set(0, 0, 0);
    node.scale.set(1, 1, 1);
  }
  return entry.expressNodes;
}

// Reads the Text's own "Index offset" / "Total characters" properties at the
// current frame and maps one local character onto the multi-Text word. Both
// default to 0 (automatic), which returns the local index and count
// unchanged.
function getEffectiveCharacterRange(textObject, frame, index, count) {
  let offset = 0;
  let total = 0;
  try {
    offset = propertyValue(
      textObject?.properties?.characterIndexOffset,
      frame,
      0
    );
    total = propertyValue(
      textObject?.properties?.characterCountOverride,
      frame,
      0
    );
  } catch (_error) {
    offset = 0;
    total = 0;
  }
  return resolveCharacterRange(offset, total, index, count);
}

function getSplitState(textObject) {
  let splitState = state.splitStates.get(textObject);
  if (splitState) return splitState;
  splitState = {
    textReference: new WeakRef(textObject),
    fullGeometry: null,
    emptyGeometry: null,
    renderRoot: null,
    entries: [],
    layers: [],
  };
  state.splitStates.set(textObject, splitState);
  // The shutdown index must not own the text's project after replacement.
  state.splitTexts.add(splitState.textReference);
  splitTextCleanup.register(textObject, splitState.textReference, splitState.textReference);
  return splitState;
}

function restoreTextRendering(textObject) {
  const splitState = state.splitStates.get(textObject);
  if (!splitState) return;
  restoreTextScale(textObject, splitState);
  disposeCharacterRendering(splitState);
  const mesh = textObject?.threeObj;
  if (mesh && mesh.geometry === splitState.emptyGeometry) {
    mesh.geometry = splitState.fullGeometry || mesh.geometry;
  } else if (
    splitState.fullGeometry &&
    mesh?.geometry !== splitState.fullGeometry
  ) {
    splitState.fullGeometry.dispose?.();
  }
  if (splitState.emptyGeometry && mesh?.geometry !== splitState.emptyGeometry) {
    splitState.emptyGeometry.dispose?.();
  }
  state.splitStates.delete(textObject);
  state.splitTexts.delete(splitState.textReference);
  splitTextCleanup.unregister(splitState.textReference);
}

function prepareTextRendering(textObject, frame, ancestorLayers) {
  const layers =
    ancestorLayers === undefined
      ? collectTextPlusObjects(textObject)
      : ancestorLayers;
  if (layers.length === 0 && !splitRequests.get(textObject)?.size) {
    restoreTextRendering(textObject);
    return;
  }
  if (!textObject?.threeObj || !textObject.font?.font3d) {
    // Pending fonts stay silent; failed loads diagnose and late fonts
    // rebuild from scratch instead of retaining empty character geometry.
    if (textObject?.threeObj) {
      watchFontLoad(textObject);
      reportUnavailableFont(textObject);
    }
    return;
  }

  const splitState = getSplitState(textObject);
  const geometryChanged = captureSourceGeometry(textObject, splitState);
  neutralizeTextScale(textObject, splitState, frame);
  if (
    geometryChanged ||
    splitState.font !== textObject.font.font3d ||
    splitState.fontData !== textObject.font.font3d.data ||
    !splitState.renderRoot ||
    !sameObjects(splitState.layers, layers)
  ) {
    buildCharacterRendering(textObject, splitState, layers);
  }
  return splitState;
}

function syncTextRendering(textObject, frame, layers = collectTextPlusObjects(textObject)) {
  const splitState = prepareTextRendering(textObject, frame, layers);
  if (splitState) updateCharacterRendering(textObject, splitState, layers, frame);
}

module.exports = {
  requestCharacterSplit,
  clearCharacterSplitRequests,
  hasCharacterSplitRequest,
  createTextShapes,
  sameObjects,
  finiteBox,
  expandBounds,
  textGeometryOptions,
  createCharacterGeometry,
  attachCharacterUvReference,
  copyMeshState,
  disposeCharacterRendering,
  getSplitTextScale,
  splitTextScaleOf,
  scaleCharacterOffset,
  neutralizeTextScale,
  restoreTextScale,
  scaledLayoutPosition,
  syncScaledLayout,
  buildCharacterRendering,
  captureSourceGeometry,
  getMatrixToAncestor,
  applyReferenceSpaceCharacterTransform,
  getCharacterTransformReference,
  applyCharacterTransform,
  updateCharacterRendering,
  getEffectiveCharacterRange,
  reportCharacterBuildResult,
  getSplitState,
  restoreTextRendering,
  prepareTextRendering,
  syncTextRendering,
};
