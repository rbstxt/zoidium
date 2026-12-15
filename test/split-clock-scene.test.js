"use strict";
// Echo Repeater and the Delay effector read earlier frames of their clip. After
// a cut those frames are before frame 0 of the second half.
require("./migrate-test-apis.js").ensureMainRealmApis();
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { host } = require("./helpers/editor-identity-host.cjs");
const { _test } = require("../plugins/scene-plus/scene-plus.js");
const { createMeshDeformer } = require("../plugins/scene-plus/effector-mesh.js");
const { createDelayClass } = require("../plugins/scene-plus/scene-effectors.js");
const CUT = 40;

function setup() {
  const c = host();
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../plugins/core/clip-keyframe-shift.js"), "utf8"), c);
  return c;
}
const saved = object => JSON.parse(JSON.stringify(object));

test("Echo Repeater keeps its earlier copies after a cut", () => {
  const { PZ, THREE } = setup();
  const Echo = _test.createRepeaterClass(PZ, THREE, "echo", "zoidium:repeater/echo-repeater");
  const frames = offset => {
    const echo = new Echo();
    echo.load({ properties: offset ? { zoidiumClockOffset: offset } : {}, repeaterProperties: {} });
    echo.repeaterProperties.count.set(4); echo.repeaterProperties.delay.set(20);
    assert.equal(saved(echo).properties.zoidiumClockOffset, offset || undefined);
    const seen = [];
    echo.objects.push({ threeObj: new THREE.Object3D(), update: frame => seen.push(frame + offset), toJSON: () => ({}) });
    echo.rebuildEchoInstances(45 - offset);
    return [seen, echo._instanceRoots.map(item => item.sourceFrame + offset)];
  };
  assert.deepEqual(frames(0)[1], [45, 25, 5, 0]);
  assert.deepEqual(frames(CUT), frames(0));
});

test("the Delay effector keeps its history after a cut", () => {
  const { PZ, THREE } = setup();
  const Delay = createDelayClass(PZ, THREE);
  const positions = (offset, frame) => {
    const delay = new Delay();
    delay.load({ properties: offset ? { zoidiumClockOffset: offset } : {} });
    assert.equal(saved(delay).properties.zoidiumClockOffset, offset || undefined);
    const root = new THREE.Object3D(), nodes = [new THREE.Object3D(), new THREE.Object3D()];
    const mesh = new THREE.Mesh(new THREE.BoxBufferGeometry(3, 4, 5), new THREE.MeshBasicMaterial());
    root.add(...nodes, mesh); root.updateMatrixWorld(true);
    const plain = { historyFrames: () => 0, workerCommand: time => ({ kind: "plain",
      position: [Math.sin(time + offset) * 2, (time + offset) / 10, 0], rotation: [0, 0, 0], scale: [1, 1, 1], field: { type: 0 } }) };
    const deformer = createMeshDeformer(THREE);
    try {
      deformer.deformMesh(mesh, [{ node: nodes[0], effector: plain }, { node: nodes[1], effector: delay }], frame - offset, 1);
      return Array.from(mesh.geometry.attributes.position.array);
    } finally { deformer.dispose(); }
  };
  for (const frame of [CUT, CUT + 3]) assert.deepEqual(positions(CUT, frame), positions(0, frame));
  assert.notDeepEqual(positions(0, CUT), positions(0, CUT + 3));
});
