"use strict";

// Behaviour tests for ExpressText+ letter selection, split placement,
// custom-property sections and Voronoi shatter helpers.

const assert = require("node:assert/strict");
const test = require("node:test");
const mod = require("../plugins/expresstext-plus/expresstext.js");
const select = require("../plugins/expresstext-plus/expresstext-select.js");
const split = require("../plugins/expresstext-plus/expresstext-split.js");
const T = mod._test;

const FONT_DATA = {
  resolution: 1000,
  boundingBox: { yMin: 0, yMax: 1000 },
  underlineThickness: 0,
  glyphs: {
    A: { ha: 600 },
    B: { ha: 500 },
    C: { ha: 400 },
    "😀": { ha: 900 },
    " ": { ha: 200 },
    "?": { ha: 300 },
  },
};

function row(key, value) {
  return { definition: { effectorKey: key }, get: () => value };
}

function closeEnough(actual, expected, epsilon = 1e-9) {
  assert.equal(actual.length, expected.length);
  for (const [index, value] of actual.entries()) {
    assert.ok(
      Math.abs(value - expected[index]) < epsilon,
      `index ${index}: ${value} ~= ${expected[index]}`
    );
  }
}

const sorted = (selection) => [...selection].sort((a, b) => a - b);

test("letter selection clamps and deduplicates tokens without mutation", () => {
  assert.equal(T.parseLetterSelection("", 5), null, "blank selects all");
  assert.equal(T.parseLetterSelection("   ", 5), null);
  assert.deepEqual(sorted(T.parseLetterSelection("4,1,3,1", 5)), [0, 2, 3]);
  assert.deepEqual(sorted(T.parseLetterSelection("5-2,1", 5)), [0, 1, 2, 3, 4]);
  assert.deepEqual(sorted(T.parseLetterSelection("0,6,2-2,4-4", 5)), [1, 3]);
  assert.deepEqual(sorted(T.parseLetterSelection("1", 0)), [], "zero letters empty");
  assert.deepEqual(sorted(T.parseLetterSelection("", 0)), [], "blank still empty at zero");
  assert.deepEqual(sorted(T.parseLetterSelection("1", -2)), []);

  const lists = ["", "2-3"];
  lists.sections = {
    plain: ["3-4"],
    shake: ["1"],
    voronoi: [""],
  };
  const snapshot = JSON.stringify(lists.sections);
  assert.deepEqual(
    sorted(T.resolveSelection("plain-1+shake-1+2", 5, lists)),
    [0, 1, 2, 3],
    "section tokens merge"
  );
  assert.deepEqual(sorted(T.resolveSelection("voronoi-1", 5, lists)), [0, 1, 2, 3, 4]);
  assert.deepEqual(sorted(T.resolveSelection("plain-9", 5, lists)), []);
  assert.deepEqual(sorted(T.resolveSelection("plain-2", 5, lists.slice(0, 2))), [1, 2], "legacy array");
  assert.equal(JSON.stringify(lists.sections), snapshot, "section lists unchanged");

  assert.equal(T.strengthWeight(-10), 0);
  assert.equal(T.strengthWeight(25), 0.25);
  assert.equal(T.strengthWeight(250), 1);
  assert.equal(T.strengthWeight("bad"), 0);

  assert.equal(select.fieldEdge(0), 1);
  assert.equal(select.fieldEdge(0.75), 1);
  assert.equal(select.fieldEdge(0.875), 0.5);
  assert.equal(select.fieldEdge(1), 0);
  assert.equal(select.fieldEdge(2), 0);

  assert.equal(T.fieldWeight(0, [99, 0, 0], [0, 0, 0], [0, 0, 0]), 1);
  assert.equal(T.fieldWeight(1, [0, 0, 0], [0, 0, 0], [0, 0, 0]), 0.5);
  assert.equal(T.fieldWeight(1, [-50, 0, 0], [0, 0, 0], [-100, 0, 0]), 0);
  assert.equal(T.fieldWeight(2, [0, 0, 0], [0, 0, 0], [-100, -100, -100]), 1);
  assert.equal(T.fieldWeight(2, [50, 0, 0], [0, 0, 0], [100, 100, 100]), 0, "box edge");
  assert.equal(T.fieldWeight(3, [37.5, 0, 0], [0, 0, 0], [100, 100, 100]), 1);
  assert.equal(T.fieldWeight(3, [50, 0, 0], [0, 0, 0], [100, 100, 100]), 0, "sphere edge");

  const value = [1, "2", "bad"];
  const cloned = T.vector3(value, [4, 5, 6]);
  assert.deepEqual(cloned, [1, 2, 6]);
  assert.deepEqual(value, [1, "2", "bad"], "vector input unchanged");
});

test("split units handle empty text, surrogate pairs, combining marks and line breaks", () => {
  const empty = T.splitLetterUnits("", FONT_DATA, 20, 0);
  assert.equal(empty.count, 0);
  assert.deepEqual(empty.units, []);
  assert.ok(empty.lineHeight > 0);

  const fontSnapshot = JSON.stringify(FONT_DATA);
  const mixed = T.splitLetterUnits("A😀e\u0301B", FONT_DATA, 20, 0);
  assert.equal(mixed.count, 5);
  assert.deepEqual(
    mixed.units.map((unit) => unit.character),
    ["A", "😀", "e", "\u0301", "B"]
  );
  assert.deepEqual(mixed.units.map((unit) => unit.index), [0, 1, 2, 3, 4]);
  assert.deepEqual(mixed.units.map((unit) => unit.sourceIndex), [0, 1, 3, 4, 5]);
  assert.equal(mixed.units[1].advance, 18, "surrogate pair keeps one glyph advance");
  assert.equal(mixed.units[2].advance, 6, "missing glyph falls back to ?");
  assert.equal(mixed.units[3].advance, 6, "combining mark stays its own unit");
  assert.equal(JSON.stringify(FONT_DATA), fontSnapshot, "font data unchanged");

  const lines = T.splitLetterUnits("AB\nC\r\nD", FONT_DATA, 20, 0);
  assert.deepEqual(
    lines.units.map((unit) => unit.character),
    ["A", "B", "C", "\r", "D"]
  );
  assert.equal(lines.count, 5);
  assert.equal(lines.units[0].x, 0);
  assert.equal(lines.units[2].x, 0, "newline resets the cursor");
  assert.equal(lines.units[2].y, -lines.lineHeight);
  assert.equal(lines.units[4].x, 0, "CRLF resets before the next letter");
  assert.equal(lines.units[4].y, -lines.lineHeight * 2);
  assert.equal(split.isSkippedCharacter("\r"), true);
  assert.equal(split.isSkippedCharacter("\n"), true);
  assert.equal(split.isSkippedCharacter("A"), false);
  assert.equal(split.isSkippedCharacter(""), true);

  const noFont = T.splitLetterUnits("AB", null, 20, 2);
  assert.equal(noFont.count, 2);
  assert.equal(noFont.units[0].advance, 0);
  assert.equal(noFont.units[1].x, 2, "spacing still advances without glyphs");
});

test("split placements keep anchors, skip whitespace and leave inputs untouched", () => {
  const boxes = new Map([
    ["A", { min: [0, 0, 0], max: [10, 14, 2] }],
    ["B", { min: [2, 1, 0], max: [12, 15, 4] }],
  ]);
  const units = T.splitLetterUnits("A B", FONT_DATA, 20, 0).units;
  const boxesSnapshot = JSON.stringify([...boxes.entries()]);
  const unitsSnapshot = JSON.stringify(units);
  const placements = T.splitLetterPlacements(units, boxes, 0);
  assert.equal(placements.length, 2, "space produces no placement");
  assert.deepEqual(placements.map((item) => item.character), ["A", "B"]);
  assert.deepEqual(placements.map((item) => item.unitIndex), [0, 2]);
  for (const placement of placements) {
    assert.ok(placement.position.every(Number.isFinite));
  }
  assert.equal(JSON.stringify([...boxes.entries()]), boxesSnapshot, "boxes unchanged");
  assert.equal(JSON.stringify(units), unitsSnapshot, "units unchanged");

  assert.deepEqual(T.splitLetterPlacements([], boxes, 0), []);
  const noBoxes = T.splitLetterPlacements(units, new Map(), 0);
  assert.equal(noBoxes.length, 2);
  for (const placement of noBoxes) {
    assert.ok(placement.position.every(Number.isFinite));
  }
  const allModes = [0, 1, 2, 3, 4, 5, 6, 99];
  for (const mode of allModes) {
    const result = T.splitLetterPlacements(units, boxes, mode);
    assert.equal(result.length, 2);
    for (const placement of result) {
      assert.ok(
        placement.position.every(Number.isFinite),
        `positionMode ${mode} finite`
      );
    }
  }
});

function splitFixture(textAtFrame, playbackFrame) {
  class TextObject {}
  const PZ = { object3d: { text: TextObject } };
  const root = [];
  root.getAddress = () => ["root"];
  const addressMap = new Map([["root", root]]);
  let groupCounter = 0;
  const history = {
    operation: null,
    startOperation() {
      this.operation = [];
    },
    finishOperation() {
      this.operation = null;
    },
    discardOperation() {
      this.operation = null;
    },
  };
  const edit = {
    editor: { playback: { currentFrame: playbackFrame }, history },
    createObject({ newParentAddress, newIdx, subType, data }) {
      const target = addressMap.get(newParentAddress.join("/"));
      if (!target) throw new Error("missing parent address");
      const object = {
        type: subType,
        data,
        properties: (data && data.properties) || {},
      };
      if (subType === 5) {
        object.objects = [];
        const address = [...newParentAddress, `group-${groupCounter++}`];
        object.objects.getAddress = () => address;
        addressMap.set(address.join("/"), object.objects);
      }
      if (newIdx === undefined) target.push(object);
      else target.splice(newIdx, 0, object);
      return object;
    },
    deleteObject({ oldParentAddress, oldIdx }) {
      const target = addressMap.get(oldParentAddress.join("/"));
      if (!target) throw new Error("missing parent address");
      target.splice(oldIdx, 1);
    },
  };
  const text = new TextObject();
  text.type = 1;
  text.parent = root;
  root.push(text);
  text.properties = {
    text: { get: (frame) => textAtFrame(frame) },
    name: { get: () => "Title" },
    size: { get: () => [20, 3] },
    spacing: { get: () => 0 },
    positionMode: { get: () => 0 },
  };
  text.font = { font3d: { data: FONT_DATA } };
  return { PZ, edit, text, root, history };
}

test("split uses explicit frame 0 even when playback is at another frame", () => {
  const atZero = splitFixture((frame) => (frame === 0 ? "AB" : "CD"), 10);
  const explicit = T.runSplitTextIntoLetters(atZero.text, {
    PZ: atZero.PZ,
    edit: atZero.edit,
    THREE: {},
    frame: 0,
  });
  assert.deepEqual(
    explicit.letters.map((letter) => letter.properties.text),
    ["A", "B"],
    "frame 0 wins over playback frame 10"
  );
  assert.equal(atZero.root.length, 1);
  assert.equal(atZero.root[0], explicit.group);

  const fallback = splitFixture((frame) => (frame === 0 ? "AB" : "CD"), 10);
  const fromPlayback = T.runSplitTextIntoLetters(fallback.text, {
    PZ: fallback.PZ,
    edit: fallback.edit,
    THREE: {},
  });
  assert.deepEqual(
    fromPlayback.letters.map((letter) => letter.properties.text),
    ["C", "D"],
    "omitted frame uses playback"
  );

  const zeroPlayback = splitFixture((frame) => (frame === 0 ? "AB" : "CD"), 0);
  const same = T.runSplitTextIntoLetters(zeroPlayback.text, {
    PZ: zeroPlayback.PZ,
    edit: zeroPlayback.edit,
    THREE: {},
    frame: 0,
  });
  assert.deepEqual(same.letters.map((letter) => letter.properties.text), ["A", "B"]);
});

test("sections resolve by kind and name, reattach definitions and tolerate missing layers", () => {
  const container = {
    customProperties: {
      0: {
        definition: { name: "Shake 2" },
        objects: [row("shakeEnable", 1), row("shakeStrength", 75)],
      },
      1: {
        definition: { name: "Plain" },
        objects: [row("plainEnable", 1)],
      },
      2: undefined,
      length: 3,
    },
  };
  assert.equal(T.customsChildren(container).length, 2);
  assert.equal(T.sectionGroupOf(container, "Shake 2").objects.length, 2);
  assert.equal(T.sectionGroupOf(container, "Missing"), null);
  assert.equal(T.sectionGroupOf(null, "Shake"), null);
  assert.equal(T.groupReader(T.sectionGroupOf(container, "Shake 2")).get("shakeStrength").get(), 75);
  assert.equal(T.groupReader(null).get("anything"), undefined);
  assert.equal(T.kindOfGroup(container.customProperties[0]), "shake");
  assert.equal(T.kindOfGroup({ objects: [{ definition: { effectorKey: "nope" } }] }), null);
  assert.equal(T.kindOfKey("shakeEnable"), "shake");
  assert.equal(T.kindOfKey("shake"), "shake");
  assert.equal(T.kindOfKey("shakeX"), "shake");
  assert.equal(T.kindOfKey("shakex"), null);
  assert.equal(T.kindOfKey("shake2"), null);
  assert.equal(T.kindOfKey("delayedEnable"), null);
  assert.equal(T.kindOfKey("formulaX"), "formula");
  assert.equal(T.kindOfKey(""), null);
  assert.equal(T.kindOfKey(null), null);

  const sections = T.customSections(container);
  assert.deepEqual(sections.map((section) => section.kind), ["shake", "plain"]);
  assert.equal(sections[0].source, container.customProperties[0]);
  const stack = T.stackLayersFor(container);
  assert.deepEqual(stack.map((layer) => layer.kind), ["shake", "plain"]);
  assert.equal(stack[0].props.get("shakeStrength").get(), 75);
  assert.deepEqual(T.stackLayersFor(null), [], "missing layers are safe");
  assert.deepEqual(T.stackLayersFor(null, null), []);

  const raw = [
    {
      type: {
        name: "Shake",
        objects: [
          { name: "Enable", effectorKey: "shakeEnable" },
          { name: "Strength", effectorKey: "shakeStrength" },
        ],
      },
      objects: [{ keyframe: 1 }],
    },
  ];
  const rawSnapshot = JSON.stringify(raw);
  const live = {
    length: 1,
    0: {
      definition: { name: null },
      objects: [{ definition: {} }, { definition: { effectorKey: "shakeStrength" } }],
    },
  };
  T.reattachCustomDefinitions(live, raw);
  assert.equal(live[0].definition.name, "Shake");
  assert.equal(live[0].objects[0].definition.effectorKey, "shakeEnable");
  assert.equal(live[0].objects[1].definition.effectorKey, "shakeStrength");
  assert.equal(JSON.stringify(raw), rawSnapshot, "raw definitions not mutated");
  const healthyDefinition = { name: "Plain", objects: [] };
  const healthy = { length: 1, 0: { definition: healthyDefinition, objects: [] } };
  T.reattachCustomDefinitions(healthy, raw);
  assert.equal(healthy[0].definition, healthyDefinition, "healthy definitions stay");
  assert.doesNotThrow(() => T.reattachCustomDefinitions(null, null));
  assert.doesNotThrow(() => T.reattachCustomDefinitions({}, []));
  assert.deepEqual(T.rawArray([1, 2]), [1, 2]);
  assert.deepEqual(T.rawArray({ 0: "a", 1: "b", length: 2 }), ["a", "b"]);
  assert.deepEqual(T.rawArray(null), []);
  assert.deepEqual(T.rawArray("no"), []);
});

test("Voronoi helpers deterministically partition triangles with finite data", () => {
  assert.equal(T.haltonSequence(1, 2), 0.5);
  assert.equal(T.haltonSequence(2, 2), 0.25);
  assert.equal(T.haltonSequence(3, 2), 0.75);
  assert.ok(Math.abs(T.haltonSequence(1, 3) - 1 / 3) < 1e-12);
  assert.equal(T.haltonSequence(0, 2), T.haltonSequence(1, 2), "index clamps to 1");
  assert.equal(T.haltonSequence(-4, 2), 0.5);
  assert.equal(T.haltonSequence(1, 1), 0.5, "base clamps to 2");
  for (const [index, base] of [
    [1, 2],
    [7, 3],
    [11, 5],
    [25.8, 4.2],
  ]) {
    const value = T.haltonSequence(index, base);
    assert.ok(value >= 0 && value < 1, `${index}/${base} in range`);
    assert.equal(value, T.haltonSequence(index, base));
  }

  const grid = [];
  for (let y = 0; y <= 100; y += 50) {
    for (let x = 0; x <= 100; x += 50) {
      grid.push(x, y, 0, x + 5, y, 0, x, y + 5, 0);
    }
  }
  const normals = grid.map((value, index) => (index % 3 === 2 ? 1 : 0));
  const uvs = [];
  for (let index = 0; index < grid.length / 9; index += 1) {
    uvs.push(0, 0, 1, 0, 0, 1);
  }
  const gridSnapshot = grid.slice();
  const cells = T.splitVoronoiCells(grid, normals, uvs, 4, 1);
  assert.ok(cells.length >= 1 && cells.length <= 4);
  let triangles = 0;
  for (const cell of cells) {
    assert.equal(cell.position.length % 9, 0);
    assert.equal(cell.normal.length, cell.position.length);
    assert.equal(cell.uv.length, (cell.position.length / 9) * 6);
    for (const value of cell.position) assert.ok(Number.isFinite(value));
    for (const value of cell.normal) assert.ok(Number.isFinite(value));
    for (const value of cell.uv) assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
    assert.ok(cell.center.every(Number.isFinite));
    triangles += cell.position.length / 9;
  }
  assert.equal(triangles, grid.length / 9, "all triangles assigned exactly once");
  assert.deepEqual(grid, gridSnapshot, "position input unchanged");
  assert.deepEqual(
    T.splitVoronoiCells(grid, normals, uvs, 4, 1).map((cell) => cell.center),
    cells.map((cell) => cell.center),
    "same seed same partition"
  );
  assert.deepEqual(T.splitVoronoiCells([], [], [], 4, 1), []);
  assert.deepEqual(T.splitVoronoiCells(null, null, null, 4, 1), []);

  const partial = T.splitVoronoiCells(grid, normals.slice(0, 10), uvs.slice(0, 7), 4, 1);
  for (const cell of partial) {
    assert.equal(cell.normal.length, 0, "incomplete normals are dropped whole");
    assert.equal(cell.uv.length, 0, "incomplete UVs are dropped whole");
  }

  const pose = T.voronoiChunkPose([10, 0, 0], [0, 0, 0], 5, [2, 4, 1], [1, -1, 1]);
  assert.deepEqual(pose.offset, [5, 0, 0]);
  assert.deepEqual(pose.rotation, [2, -4, 1]);
  assert.deepEqual(
    T.voronoiChunkPose([0, 0, 0], [0, 0, 0], 5, [1, 1, 1], [1, 1, 1]),
    { offset: [0, 5, 0], rotation: [1, 1, 1] }
  );
  const partialPose = T.voronoiChunkPose([10, 0], [0, 0, 0], 5, [2, 4], [-1]);
  assert.deepEqual(partialPose.offset, [5, 0, 0]);
  assert.equal(partialPose.rotation.length, 3);
  assert.ok(partialPose.rotation.every(Number.isFinite));
});

test("a section reader follows rows that move or are replaced", () => {
  const row = (effectorKey, value) => ({ definition: { effectorKey }, value });
  const group = { objects: [row("plainStrength", 1), row("plainSeed", 2)] };
  const reader = T.groupReader(group);
  assert.equal(reader.get("plainSeed").value, 2);
  group.objects[1] = row("plainSeed", 3);
  assert.equal(reader.get("plainSeed").value, 3);
  group.objects.reverse();
  assert.equal(reader.get("plainSeed").value, 3);
  assert.equal(reader.get("plainStrength").value, 1);
  assert.equal(reader.get("plainDelay"), undefined);
});
