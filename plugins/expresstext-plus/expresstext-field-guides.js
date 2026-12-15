"use strict";

const { customSections } = require("./expresstext-sections.js");
const { containerTexts, hasMultipleContributingTexts, textsForRun } = require("./expresstext-run.js");
const { lettersScopeOf } = require("./expresstext-layout.js");
const { LETTERS_SCOPE_PER_TEXT } = require("./expresstext-constants.js");
const { readProp, readVector } = require("./expresstext-eval.js");

// Unit-box edges. Field evaluation uses the container's undeformed space for
// a run of contributing texts (one volume across the run) and each text's
// local space otherwise, so the guide is drawn in that same space.
function boxEdges() {
  const points = [];
  for (let axis = 0; axis < 3; axis++) {
    const a = (axis + 1) % 3, b = (axis + 2) % 3;
    for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) {
      const start = [0, 0, 0], end = [0, 0, 0];
      start[axis] = -0.5; end[axis] = 0.5;
      start[a] = end[a] = x; start[b] = end[b] = y;
      points.push(...start, ...end);
    }
  }
  return points;
}

// One color per active field, in section order, repeated for every anchor.
const FIELD_COLORS = [0xffa040, 0x50e0d0, 0xb090ff, 0xff7090];

// Anchors for the guides of one owner, matching the evaluation rule exactly:
// a legacy effector object keeps one guide per text in that text's local
// space; an inline section draws one box for a run of contributing texts,
// anchored on the container, and one box per text otherwise.
function guideAnchors(owner, texts, frame) {
  if (owner.zoidiumExpressEffector) return texts;
  if (lettersScopeOf(owner, frame) === LETTERS_SCOPE_PER_TEXT) return texts;
  return hasMultipleContributingTexts(texts, frame) ? [owner] : texts;
}

function installFieldGuides(PZ, THREE, editor) {
  const Original = THREE.BoxHelper, helpers = new Set();
  if (!Original || !THREE.LineSegments || !editor?.mainViewport) return () => {};
  let disposed = false;
  function release(helper) {
    for (const guide of helper.__expressFieldGuides || []) {
      helper.remove(guide); guide.geometry.dispose(); guide.material.dispose();
    }
    helper.__expressFieldGuides = [];
    helpers.delete(helper);
  }
  function FieldHelper(root, color) {
    const helper = new Original(root, color);
    if (disposed) return helper;
    for (const old of helpers) if (!old.parent) release(old);
    const owner = root?.__zoidiumExpressOwner;
    if (!owner) return helper;
    helpers.add(helper);
    helper.__expressFieldGuides = [];
    const originalUpdate = helper.update;
    function update() {
      if (disposed) return;
      const frame = editor.playback.currentFrame - (owner.frameOffset || 0);
      const sections = owner.zoidiumExpressEffector
        ? [{ kind: owner.zoidiumExpressEffector, props: owner.expressProperties }]
        : customSections(owner);
      const active = sections.filter(section => Number(readProp(section.props, `${section.kind}Field`, frame, 0)) > 0);
      const texts = owner.zoidiumExpressEffector ? containerTexts(owner) : textsForRun(owner, frame, sections);
      // Same rule as the renderer: a legacy effector object keeps per-text
      // local guides; an inline section shares one guide with the run.
      const anchors = guideAnchors(owner, texts, frame);
      const guides = helper.__expressFieldGuides;
      const count = active.length * anchors.length;
      while (guides.length > count) {
        const guide = guides.pop(); helper.remove(guide); guide.geometry.dispose(); guide.material.dispose();
      }
      let at = 0;
      for (const anchor of anchors) for (let index = 0; index < active.length; index++) {
        let guide = guides[at++];
        if (!guide) {
          const geometry = new THREE.BufferGeometry();
          geometry.addAttribute("position", new THREE.BufferAttribute(new Float32Array(boxEdges()), 3));
          const material = new THREE.LineBasicMaterial({color: FIELD_COLORS[index % 4],
            depthTest: false, transparent: true, opacity: 0.85});
          guide = new THREE.LineSegments(geometry, material);
          guide.name = "ExpressText+ field";
          guide.layers.set(1); guide.frustumCulled = false; guide.matrixAutoUpdate = false;
          helper.add(guide); guides.push(guide);
        }
        // A reused guide can now stand for another field or anchor.
        guide.material.color.setHex(FIELD_COLORS[index % 4]);
        const { kind, props } = active[index];
        const position = readVector(props, `${kind}FieldPosition`, frame, [0, 0, 0]);
        const scale = readVector(props, `${kind}FieldScale`, frame, [100, 100, 100]).map(v => Math.max(0.01, Math.abs(v)));
        anchor.threeObj.updateMatrixWorld(true);
        guide.matrix.makeScale(...scale);
        guide.matrix.setPosition(new THREE.Vector3(...position));
        guide.matrix.premultiply(anchor.threeObj.matrixWorld);
        guide.matrixWorld.copy(guide.matrix);
      }
    }
    // Guides are children of CM3's selection helper, never the project tree.
    // Only the editor camera enables helper layer 1.
    helper.update = function () { originalUpdate?.apply(this, arguments); update(); };
    update();
    return helper;
  }
  FieldHelper.prototype = Original.prototype;
  THREE.BoxHelper = FieldHelper;
  return () => {
    disposed = true;
    if (THREE.BoxHelper === FieldHelper) THREE.BoxHelper = Original;
    for (const helper of helpers) release(helper);
  };
}

module.exports = { boxEdges, guideAnchors, installFieldGuides };
