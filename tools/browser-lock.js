"use strict";

const fs = require("fs");
const path = require("path");

// Another process may have replaced the lock since this one took it, so remove
// it only while its owner file still names this process.
function releaseLock(lock, pid = process.pid) {
  let owner;
  try { owner = fs.readFileSync(path.join(lock, "owner"), "utf8"); }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
  if (!owner.startsWith(pid + " ")) return false;
  fs.rmSync(lock, { recursive: true });
  return true;
}

function running(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== "ESRCH"; }
}

// A process that crashed leaves its lock behind. Take it away only when the
// owner file names a process that no longer exists.
function reclaimLock(lock) {
  const ownerFile = path.join(lock, "owner");
  let owner;
  try { owner = fs.readFileSync(ownerFile, "utf8"); }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
  const pid = Number(owner.split(/\s/, 1)[0]);
  if (!Number.isInteger(pid) || pid <= 0 || running(pid)) return false;
  const stale = `${lock}.stale-${process.pid}`;
  try { fs.renameSync(lock, stale); }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
  // Another waiter may have reclaimed and retaken the lock in the meantime.
  if (fs.readFileSync(path.join(stale, "owner"), "utf8") !== owner) {
    fs.renameSync(stale, lock);
    return false;
  }
  fs.rmSync(stale, { recursive: true });
  return true;
}

async function acquireLock(lock, name, { delay = 60000, log = console.log } = {}) {
  for (;;) {
    try {
      fs.mkdirSync(lock);
      fs.writeFileSync(path.join(lock, "owner"), `${process.pid} ${name}\n`);
      return;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    if (reclaimLock(lock)) {
      log("Reclaimed the shared browser lock of a process that has ended");
      continue;
    }
    log("Waiting for shared browser lock");
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}

module.exports = { acquireLock, reclaimLock, releaseLock };
