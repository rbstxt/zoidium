"use strict";
const { test, before } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs");
const { PZ } = require("./shape-plus-host");
const { createModel } = require("../plugins/shape-plus/model");
const { createLoader } = require("../plugins/shape-plus/text-engine"), { layoutText } = require("../plugins/shape-plus/text-layout");
const { planAdd } = require("../plugins/shape-plus/contents-ops");
let font, Content;
before(async () => {
  const engine = await createLoader((_, name) => fs.readFileSync(name, "utf8"), name => require("../plugins/shape-plus/" + name))();
  const bytes = fs.readFileSync("test/fixtures/shape-text/RobotoFlex-subset.ttf");
  font = engine.open(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), "fixture");
  Content = createModel(PZ, { evaluate: (_, p) => layoutText(font, null, p) }).Content;
});
const close = (actual, expected, message, eps = 1e-6) => assert.ok(Math.abs(actual - expected) <= eps, message + ": expected " + expected + " got " + actual);
const placed = p => layoutText(font, null, { sourceText: "AV", alignment: "center", textAnchor: "center", ...p });
const read = item => Object.fromEntries(["alignment", "textAnchor"].map(key => [key, item.properties[key].get(0)]));

test("centered text puts the middle of its capitals on the origin, on one line and on several", () => {
  const single = placed({});
  const cap = -2 * single.rows[0].baseline;
  assert.ok(cap > 60 && cap < 80, "a 100 px capital is about 71 px high: " + cap);
  close((single.rows[0].left + single.rows[0].left + single.rows[0].width) / 2, 0, "horizontal center", 1e-3);
  for (const sourceText of ["AV\nAV", "AV\nAV\nAV"]) {
    const rows = placed({ sourceText }).rows;
    close(rows[0].baseline + cap, -rows.at(-1).baseline, sourceText.length + " characters, equal space above and below");
  }
});

test("typing another letter does not move the text up or down", () => {
  const before = placed({ sourceText: "A" }).rows[0].baseline;
  for (const sourceText of ["AV", "VA", "A "]) close(placed({ sourceText }).rows[0].baseline, before, sourceText);
});

test("Position and Baseline Shift still move centered text", () => {
  const base = placed({}), moved = placed({ position: [30, -20] }), raised = placed({ baselineShift: 12 });
  close(moved.rows[0].left - base.rows[0].left, 30, "x");
  close(moved.rows[0].baseline - base.rows[0].baseline, -20, "y");
  close(Math.abs(raised.glyphs[0].y - base.glyphs[0].y), 12, "baseline shift");
});

test("a centered text box surrounds the origin", () => {
  const rows = placed({ textMode: "box", boxSize: [600, 400], alignment: "left" }).rows;
  close(rows[0].left, -300, "the left edge of the box");
});

test("the first baseline keeps the earlier layout", () => {
  for (const extra of [{}, { textMode: "box", boxSize: [300, 200] }, { sourceText: "AV\nAV", alignment: "left" }]) {
    const now = layoutText(font, null, { sourceText: "AV", ...extra, textAnchor: "baseline" });
    const earlier = layoutText(font, null, { sourceText: "AV", ...extra });
    assert.deepEqual(now.rows, earlier.rows);
    assert.deepEqual(now.glyphs.map(glyph => [glyph.x, glyph.y]), earlier.glyphs.map(glyph => [glyph.x, glyph.y]));
  }
});

test("new text starts centered, and text from an older project stays in its place", () => {
  let id = 0;
  const { item } = planAdd([], "text", { nextId: () => "n" + ++id });
  const added = new Content("text");
  added.load(JSON.parse(JSON.stringify(item)));
  assert.deepEqual(read(added), { alignment: "center", textAnchor: "center" });

  const old = new Content("text");
  old.load({ id: "old", properties: { sourceText: "AV" } });
  assert.deepEqual(read(old), { alignment: "left", textAnchor: "baseline" });
  const aligned = new Content("text");
  aligned.load({ id: "old", properties: { sourceText: "AV", alignment: "right" } });
  assert.deepEqual(read(aligned), { alignment: "right", textAnchor: "baseline" });
});

test("both placements survive a save", () => {
  for (const properties of [{}, { alignment: "center", textAnchor: "center" }, { alignment: "justifyAll", textAnchor: "baseline" }]) {
    const first = new Content("text"), again = new Content("text");
    first.load({ id: "t", properties: { ...properties } });
    again.load(JSON.parse(JSON.stringify(first)));
    assert.deepEqual(read(again), read(first));
  }
});
