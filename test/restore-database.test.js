"use strict";

// Coverage for zoidium/project-restore.js database handling: v1 -> v2
// upgrade keeps snapshots, an existing v2 database opens, and a database
// already bumped past DB_VERSION falls back to a versionless open instead of
// surfacing the raw VersionError.

const assert = require("node:assert/strict");
const test = require("node:test");
const { loadRestore, seedAutomaticSnapshots, flush, FakeIndexedDB, listEntries,
  clickBackupNow, runAllTimeouts, seedV1Database, seedV2Database, seedFutureDatabase } = require("./helpers/restore-database-harness");

test("upgrading a v1 database to v2 keeps existing snapshots", async () => {
  const harness = loadRestore({ seed: seedV1Database() });
  await flush();

  const stored = harness.idb.databases["zoidium-restore-points"];
  assert.equal(stored.version, 2);
  assert.ok(stored.stores.assets, "expected the assets store to be created");
  assert.ok(stored.stores.snapshots.records.has("v1-point"), "expected the v1 record to survive");

  const entries = listEntries(harness);
  assert.equal(entries.length, 1);
  assert.match(entries[0].className, /zoidium-restore-entry/);
  assert.deepEqual(harness.errorToasts(), []);
});

test("an existing v2 database with split records opens without errors", async () => {
  const harness = loadRestore({ seed: seedV2Database() });
  await flush();

  const stored = harness.idb.databases["zoidium-restore-points"];
  assert.equal(stored.version, 2);
  assert.ok(stored.stores.assets.records.has("asset-1"), "expected stored assets to survive");

  const entries = listEntries(harness);
  assert.equal(entries.length, 1);
  const stats = entries[0].children[0].children[2].textContent;
  assert.match(stats, /1 asset/);
  assert.deepEqual(harness.errorToasts(), []);
});

test("a database bumped past DB_VERSION falls back to a versionless open", async () => {
  const harness = loadRestore({ seed: seedFutureDatabase() });
  await flush();

  const versions = harness.idb.openCalls.map((call) => call.version);
  assert.ok(versions.includes(2), "expected a versioned open attempt first");
  assert.ok(versions.includes(undefined), "expected a versionless fallback open");

  // The existing snapshots must render instead of an error message, and the
  // raw VersionError text must never reach the UI.
  const entries = listEntries(harness);
  assert.equal(entries.length, 1);
  assert.match(entries[0].className, /zoidium-restore-entry/);
  entries.forEach((entry) => {
    assert.doesNotMatch(entry.textContent || "", /less than the existing version/);
  });
  assert.deepEqual(harness.errorToasts(), []);
  assert.deepEqual(harness.toasts(), [], "expected no toast at all on a clean start");
});

test("the backup interval select persists and rejects unknown values", async () => {
  const harness = loadRestore({ seed: seedV1Database() });
  await flush();

  const select = harness.panel.querySelector(".zoidium-backup-interval");
  select.value = "0";
  select.fire("change");
  assert.equal(harness.storage.get("zoidium.restore.interval"), "0");

  select.value = "bogus";
  select.fire("change");
  assert.equal(harness.storage.get("zoidium.restore.interval"), "0");

  const visible = harness.toasts().filter((toast) => toast.classList.contains("is-visible"));
  assert.equal(visible.length, 1);
  assert.equal(
    visible[0].querySelector(".zoidium-project-toast-message").textContent,
    "Automatic backup disabled.",
  );
});

test("new restore points use a complete archive with a stored integrity hash", async () => {
  const harness = loadRestore();
  await flush();
  harness.panel.querySelector(".zoidium-restore-backup-control").children[0].click();
  await harness.sandbox.__zoidiumRestoreParts.store.state.snapshotPromise;
  const stored = harness.idb.databases["zoidium-restore-points"];
  const snapshots = Array.from(stored.stores.snapshots.records.values());
  assert.equal(snapshots.length, 1);
  assert.ok(snapshots[0].blob instanceof Blob);
  assert.equal(snapshots[0].integrity.size, snapshots[0].blob.size);
  assert.match(snapshots[0].integrity.sha256, /^[a-f0-9]{64}$/);
  assert.equal(stored.stores.assets.records.size, 0);
});

test("deleting one restore point asks once and removes it", async () => {
  const confirms = [];
  const harness = loadRestore({
    seed: seedV2Database(),
    confirm: async (options) => {
      confirms.push(options);
      return true;
    },
  });
  await flush();
  assert.equal(listEntries(harness).length, 1);

  const entry = listEntries(harness)[0];
  const actions = entry.children[entry.children.length - 1];
  const deleteButton = actions.children.find((button) => /^Delete /.test(button.textContent));
  assert.ok(deleteButton, "expected a per-point Delete button");
  deleteButton.click();
  await flush();

  assert.equal(confirms.length, 1);
  assert.equal(confirms[0].message, "Delete this restore point?");
  assert.equal(confirms[0].danger, true);
  const stored = harness.idb.databases["zoidium-restore-points"];
  assert.equal(stored.stores.snapshots.records.size, 0, "expected the record deleted");
  const remaining = listEntries(harness).filter((entry) => /zoidium-restore-entry/.test(entry.className));
  assert.equal(remaining.length, 0);
  assert.match(listEntries(harness)[0].textContent, /No restore points yet/);
});

test("cancelling the delete keeps the restore point", async () => {
  const harness = loadRestore({ seed: seedV2Database(), confirm: async () => false });
  await flush();

  const entry = listEntries(harness)[0];
  const actions = entry.children[entry.children.length - 1];
  actions.children.find((button) => /^Delete /.test(button.textContent)).click();
  await flush();

  assert.equal(listEntries(harness).length, 1);
});

test("delete-all asks twice with the exact wordings", async () => {
  const confirms = [];
  const harness = loadRestore({
    seed: seedV2Database(),
    confirm: async (options) => {
      confirms.push(options);
      return true;
    },
  });
  await flush();

  const footer = harness.panel.querySelector(".zoidium-restore-delete-footer");
  assert.equal(footer.children.length, 1, "expected the shared Delete all button");
  footer.children[0].click();
  await flush();

  assert.deepEqual(confirms.map((options) => options.message), [
    "Delete all restore points?",
    "This will permanently remove every restore point. Continue?",
  ]);
  assert.ok(confirms.every((options) => options.danger), "both steps are destructive");
  const stored = harness.idb.databases["zoidium-restore-points"];
  assert.equal(stored.stores.snapshots.records.size, 0, "expected every record deleted");
  const remaining = listEntries(harness).filter((entry) => /zoidium-restore-entry/.test(entry.className));
  assert.equal(remaining.length, 0);
});

test("declining the second delete-all step keeps everything", async () => {
  let calls = 0;
  const harness = loadRestore({
    seed: seedV2Database(),
    confirm: async () => {
      calls += 1;
      return calls === 1;
    },
  });
  await flush();

  harness.panel.querySelector(".zoidium-restore-delete-footer").children[0].click();
  await flush();

  assert.equal(calls, 2);
  assert.equal(listEntries(harness).length, 1);
});

// Characterization pins for the retention and scheduling behavior the
// round-9 split (storage, snapshot validation, panel UI, toasts) must keep:
// per-title/total/time-bucket pruning, unchanged automatic backups skipped
// without serializing, manual backups reported, and stale pre-copy records
// rendered unusable instead of restorable.

test("pruning keeps at most 12 automatic points per project title", async () => {
  // One point per hour over 20 hours: no single hour bucket binds (buckets
  // past the second keep 1 each), so the per-title limit of 12 decides.
  const harness = loadRestore({ seed: seedAutomaticSnapshots(20, { ageHours: (i) => i }) });
  await flush();
  assert.equal(listEntries(harness).length, 20);

  clickBackupNow(harness);
  await harness.sandbox.__zoidiumRestoreParts.store.state.snapshotPromise;
  await flush();

  const automatic = listEntries(harness).filter((entry) => /zoidium-restore-entry/.test(entry.className));
  assert.equal(automatic.length, 13, "12 automatic points plus the manual one");
});

test("pruning keeps at most 24 automatic points in total", async () => {
  const harness = loadRestore({
    seed: seedAutomaticSnapshots(30, { ageHours: (i) => i, title: (i) => `project ${i % 5}` }),
  });
  await flush();

  clickBackupNow(harness);
  await harness.sandbox.__zoidiumRestoreParts.store.state.snapshotPromise;
  await flush();

  const automatic = listEntries(harness).filter((entry) => /zoidium-restore-entry/.test(entry.className));
  assert.ok(automatic.length <= 25, `expected at most 24 automatic plus manual, got ${automatic.length}`);
  assert.equal(automatic.length, 25);
});

test("pruning keeps only recent points per hour bucket", async () => {
  // Ten automatic points within the current hour: the first-hour bucket
  // keeps 4 of them.
  const harness = loadRestore({ seed: seedAutomaticSnapshots(10, { ageHours: 0 }) });
  await flush();

  clickBackupNow(harness);
  await harness.sandbox.__zoidiumRestoreParts.store.state.snapshotPromise;
  await flush();

  const automatic = listEntries(harness).filter((entry) => /zoidium-restore-entry/.test(entry.className));
  assert.equal(automatic.length, 5, "4 automatic points plus the manual one");
});

test("an unchanged automatic backup is skipped without a new record", async () => {
  const harness = loadRestore({ seed: seedAutomaticSnapshots(0) });
  await flush();

  runAllTimeouts(harness);
  // Startup queues an idle callback; run it and await the actual snapshot.
  // A fixed number of event-loop turns does not await WebCrypto completion.
  runAllTimeouts(harness);
  await harness.sandbox.__zoidiumRestoreParts.store.state.snapshotPromise;
  await flush();
  const first = await harness.sandbox.__zoidiumRestoreParts.store.listSnapshots();
  assert.equal(first.length, 1);

  const skipped = await harness.sandbox.__zoidiumRestoreParts.panel.createSnapshot(false, true);
  await flush();
  assert.equal(skipped, null);
  assert.equal((await harness.sandbox.__zoidiumRestoreParts.store.listSnapshots())[0].id, first[0].id);
  const entries = listEntries(harness).filter((entry) => /zoidium-restore-entry/.test(entry.className));
  assert.equal(entries.length, 1, "no second point when nothing changed");
});

test("a manual backup reports that it was created", async () => {
  const harness = loadRestore({ seed: seedAutomaticSnapshots(0) });
  await flush();

  clickBackupNow(harness);
  await harness.sandbox.__zoidiumRestoreParts.store.state.snapshotPromise;
  await flush();

  assert.equal(listEntries(harness).length, 1);
  const visible = harness.toasts().filter((toast) => toast.classList.contains("is-visible"));
  assert.equal(visible.length, 1);
  assert.equal(
    visible[0].querySelector(".zoidium-project-toast-message").textContent,
    "Restore point created.",
  );
});

test("a stale pre-copy record is unusable and cannot be restored", async () => {
  const seed = seedAutomaticSnapshots(0);
  seed["zoidium-restore-points"].stores.snapshots.records.set("stale-point", {
    id: "stale-point",
    createdAt: Date.now() - 60000,
    projectName: "old project",
    size: 12,
    assetCount: 0,
    blob: { name: "shared.tmp", size: 12, slice() { return null; } },
    fingerprint: "fp-stale",
    automatic: false,
  });
  const harness = loadRestore({ seed });
  await flush();

  const entries = listEntries(harness).filter((entry) => /zoidium-restore-entry/.test(entry.className));
  assert.equal(entries.length, 1);
  const entry = entries[0];
  assert.match(entry.className, /is-unusable/);
  const stats = entry.children[0].children[2].textContent;
  assert.match(stats, /before exports were copied/);
  const actions = entry.children[entry.children.length - 1];
  assert.equal(actions.children[0].disabled, true, "restore disabled");
  assert.equal(actions.children[1].disabled, true, "download disabled");
  assert.equal(actions.children[2].disabled, false, "delete stays available");
});

module.exports = { loadRestore, seedAutomaticSnapshots, flush, FakeIndexedDB };

for (const [automatic, changed, quiet] of [[true,true,true],[true,false,false],[false,true,false]]) {
  test(`superseded archive: automatic=${automatic}, changed=${changed}`, async () => {
    const message = "The project changed while the archive was built. Nothing was replaced. Retry saving the current project.";
    const harness = loadRestore({ projectFiles: { createArchive: async editor => {
      if (changed) editor.project = { id: "replacement" };
      throw new Error(message);
    } } });
    await flush();
    const promise = harness.sandbox.__zoidiumRestoreParts.panel.createSnapshot(false,automatic);
    if (quiet) assert.equal(await promise,null);
    else await assert.rejects(promise,{message});
    const errors = harness.toasts().filter(toast => toast.classList.contains("is-visible") && toast.classList.contains("is-error"));
    assert.equal(errors.length,quiet?0:1);
    assert.equal((await harness.sandbox.__zoidiumRestoreParts.store.listSnapshots()).length,0);
  });
}
