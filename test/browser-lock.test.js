"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("node:child_process");
const { acquireLock, reclaimLock, releaseLock } = require("../tools/browser-lock");

function lockOwnedBy(owner) {
  const lock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "browser-lock-")), "lock");
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, "owner"), owner);
  return lock;
}

test("releases a lock this process owns", () => {
  const lock = lockOwnedBy(process.pid + " test\n");
  assert.equal(releaseLock(lock), true);
  assert.equal(fs.existsSync(lock), false);
});

test("keeps a lock another process took", () => {
  const lock = lockOwnedBy((process.pid + 1) + " test\n");
  assert.equal(releaseLock(lock), false);
  assert.equal(fs.existsSync(lock), true);
});

test("does not match a pid that only shares a prefix", () => {
  const lock = lockOwnedBy(process.pid + "0 test\n");
  assert.equal(releaseLock(lock), false);
  assert.equal(fs.existsSync(lock), true);
});

test("ignores a lock that is already gone", () => {
  assert.equal(releaseLock(path.join(os.tmpdir(), "browser-lock-missing-" + process.pid)), false);
});

test("takes over the lock of a process that has ended", async () => {
  const { pid } = spawnSync(process.execPath, ["-e", ""]);
  const lock = lockOwnedBy(pid + " crashed\n"), messages = [];
  await acquireLock(lock, "test", { delay: 1, log: text => messages.push(text) });
  assert.equal(fs.readFileSync(path.join(lock, "owner"), "utf8"), process.pid + " test\n");
  assert.equal(messages.length, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(lock)), ["lock"], "leaves nothing behind");
});

test("never takes over a live or unreadable owner", () => {
  for (const owner of [process.pid + " live\n", "1 system\n", "", "unknown owner\n"]) {
    const lock = lockOwnedBy(owner);
    assert.equal(reclaimLock(lock), false);
    assert.equal(fs.existsSync(lock), true);
  }
  const bare = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "browser-lock-")), "lock");
  fs.mkdirSync(bare);
  assert.equal(reclaimLock(bare), false, "an owner file that is still being written is not stale");
});

test("waits for a live owner to finish", async () => {
  const lock = lockOwnedBy(process.pid + " first\n");
  let released = false;
  await acquireLock(lock, "second", {
    delay: 1,
    log() {
      if (released) return;
      released = true;
      releaseLock(lock);
    },
  });
  assert.match(fs.readFileSync(path.join(lock, "owner"), "utf8"), /second/);
});
