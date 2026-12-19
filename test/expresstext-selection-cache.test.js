"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { withLetterReads, letterContext } = require("../plugins/expresstext-plus/expresstext-eval.js");

test("ExpressText builds literal selection ranks once per render and keeps references live", () => {
  const list = { total: 128, order: Array.from({ length: 128 }, (_, i) => i) };
  const props = { plainLetters: "1-100" };
  let filters = 0;
  list.order.filter = function (fn) { filters++; return Array.prototype.filter.call(this, fn); };
  withLetterReads(0, () => {
    for (let i = 0; i < 100; i++) assert.equal(letterContext(props, "plain", 0, i, list).rank, i);
    assert.equal(filters, 1);
    props.plainLetters = "plain-1";
    for (const letters of ["1", "2"]) {
      assert.ok(letterContext(props, "plain", 0, 0, list, [letters]).selected.has(Number(letters) - 1));
    }
  });
});
