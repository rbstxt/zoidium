"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");

const { compareFixture, pageScript } = require("../tools/preview-cache-oracle-fixtures");

// The editor page receives the functions as source text, without the scope of their modules.
test("the oracle page functions need nothing from their modules", async () => {
  const page = vm.createContext({});
  const compare = vm.runInContext(`(${compareFixture})`, page);
  await assert.rejects(compare({}), /createFixtureDriver is not defined/);
  vm.runInContext(pageScript, page);
  // The driver starts and looks for the editor, which this context does not have.
  await assert.rejects(compare({}), /reading 'zoidium'/);
});
