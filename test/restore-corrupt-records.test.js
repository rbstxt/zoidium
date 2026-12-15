"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { loadRestore, flush } = require("./restore-database.test.js");

async function parts() {
  const h = loadRestore();
  await flush();
  return h.sandbox.__zoidiumRestoreParts;
}

test("a restore point with a missing or out-of-range time shows Unknown time instead of throwing", async () => {
  const { snapshots } = await parts();
  for (const value of [undefined, null, "", "yesterday", NaN, Infinity, 1e20]) {
    assert.equal(snapshots.formatSnapshotTime(value), "Unknown time", String(value));
  }
  assert.match(snapshots.formatSnapshotTime(Date.now()), /^just now \(\d+\/\d+\/\d{4}, /);
  assert.match(snapshots.formatSnapshotTime(String(Date.now() - 3 * 60 * 1000)), /^3 minutes ago \(/);
});
