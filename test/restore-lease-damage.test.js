"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { loadRestore, flush } = require("./restore-database.test.js");

const LEASE_ID = "__zoidium_restore_writer_lease__";

async function withLease(lease) {
  const h = loadRestore();
  await flush();
  const store = h.sandbox.__zoidiumRestoreParts.store;
  const db = await store.openDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("snapshots", "readwrite");
    tx.objectStore("snapshots").put(Object.assign({ id: LEASE_ID, token: "other-tab" }, lease));
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
  return store;
}
function record(id) {
  return { id, blob: new Blob(["project bytes"]), createdAt: Date.now(), projectName: "lease", automatic: true, owner: "tab-1" };
}

for (const [name, lease] of [
  ["a lease record without an expiry", {}],
  ["a lease record with a non-numeric expiry", { expiresAt: "soon" }],
  ["a lease written under a clock running a day ahead", { expiresAt: Date.now() + 24 * 60 * 60 * 1000 }],
]) {
  test(`${name} does not lock restore-point writers out`, async () => {
    const store = await withLease(lease);
    const started = Date.now();
    await store.saveSnapshot(record("after-damage"));
    assert.ok(Date.now() - started < 5000);
    assert.ok((await store.getSnapshot("after-damage")).integrity);
    assert.equal(await store.getSnapshot(LEASE_ID), undefined);
  });
}

test("a live lease held by another tab is left in place", async () => {
  const store = await withLease({ expiresAt: Date.now() + 60000 });
  const pruned = await store.pruneAutomaticSnapshots({ ifAvailable: true });
  assert.ok(Array.isArray(pruned));
  assert.equal((await store.getSnapshot(LEASE_ID)).token, "other-tab");
});
