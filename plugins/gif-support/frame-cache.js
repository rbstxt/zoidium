"use strict";

// Keeps the decoded frames of image sequences within one memory budget.
// A 1080p frame needs 8 MB, so a sequence cannot stay decoded as a whole.

const CACHE_BYTES = 192 * 1024 * 1024;
const MAX_JOBS = 3;
const MAX_WAITING = 16;
const AHEAD = 4;
const PREFETCH = 0, SHOWN = 1, REQUIRED = 2;

function createFrameCache({ limit = CACHE_BYTES, onReady = () => {} } = {}) {
  // Oldest entry first. Frames used since the last finished render stay, even
  // above the limit: one render can need several frames at the same time.
  const entries = new Map();
  const waiting = [];
  let bytes = 0, running = 0, cycle = 0, generation = 0;

  const keyOf = (source, index) => source.id + ":" + index;

  function touch(key, entry) {
    entries.delete(key);
    entries.set(key, entry);
    entry.cycle = cycle;
    return entry.canvas;
  }
  function trim() {
    for (const [key, entry] of entries) {
      if (bytes <= limit) break;
      if (entry.cycle === cycle) continue;
      entries.delete(key);
      bytes -= entry.bytes;
    }
  }
  function pump() {
    while (running < MAX_JOBS && waiting.length) {
      // The newest visible frame first, but prefetched frames in their order.
      let best = 0;
      for (let i = 1; i < waiting.length; i++) {
        const gain = waiting[i].priority - waiting[best].priority;
        if (gain > 0 || gain === 0 && waiting[i].priority !== PREFETCH) best = i;
      }
      const job = waiting.splice(best, 1)[0];
      running++;
      job.start().finally(() => { running--; pump(); });
    }
    // Scrubbing asks for more frames than it can show. Forget the oldest.
    for (let i = 0; waiting.length > MAX_WAITING && i < waiting.length;) {
      if (waiting[i].priority === REQUIRED) { i++; continue; }
      const [job] = waiting.splice(i, 1);
      job.source.jobs.delete(job.index);
    }
  }
  function request(source, index, priority) {
    const active = source.jobs.get(index);
    if (active) {
      active.priority = Math.max(active.priority, priority);
      active.shown ||= priority === SHOWN;
      return active.promise;
    }
    const started = generation;
    const job = { source, index, priority, shown: priority === SHOWN };
    job.promise = new Promise((resolve, reject) => {
      job.start = () => source.decode(index).then(canvas => {
        if (started === generation) {
          const entry = { canvas, bytes: canvas.width * canvas.height * 4, cycle };
          entries.set(keyOf(source, index), entry);
          bytes += entry.bytes;
          trim();
        }
        source.jobs.delete(index);
        resolve(canvas);
        if (started === generation && job.shown) onReady(source, index);
      }, error => {
        source.jobs.delete(index);
        source.failed.add(index);
        reject(error);
      });
    });
    job.promise.catch(() => {});
    source.jobs.set(index, job);
    waiting.push(job);
    pump();
    return job.promise;
  }

  let nextId = 1;
  // `decode(index)` resolves to the canvas of one frame.
  function createSource({ count, first, decode }) {
    const source = { id: nextId++, count, decode, jobs: new Map(), failed: new Set() };
    const room = Math.floor(limit / (first.width * first.height * 4) / 2);
    const ahead = Math.min(AHEAD, room);
    let last = 0, shown = first;
    function cached(index) {
      const key = keyOf(source, index), entry = entries.get(key);
      return entry ? touch(key, entry) : index === 0 ? first : null;
    }
    return {
      has: index => index === 0 || entries.has(keyOf(source, index)),
      warm() {
        if (last === 0 && count > 1 && !this.has(1) && !source.failed.has(1))
          request(source, 1, PREFETCH);
      },
      // The frame, or the last one that was ready while it decodes.
      show(index) {
        const canvas = cached(index);
        if (!canvas && !source.failed.has(index)) request(source, index, SHOWN);
        if (index > last && index - last <= AHEAD) {
          for (let next = index + 1; next < count && next <= index + ahead; next++) {
            if (!this.has(next) && !source.failed.has(next)) request(source, next, PREFETCH);
          }
        }
        last = index;
        if (canvas) shown = canvas;
        return shown;
      },
      async ensure(index) { return cached(index) || request(source, index, REQUIRED); },
    };
  }
  return {
    createSource,
    // Call this when a render is complete. Its frames can leave the cache.
    endRender() { cycle++; trim(); },
    clear() {
      generation++;
      entries.clear();
      bytes = 0;
      for (const job of waiting.splice(0)) {
        if (job.priority === REQUIRED) waiting.push(job);
        else job.source.jobs.delete(job.index);
      }
    },
    get size() { return entries.size; },
    get bytes() { return bytes; },
  };
}

module.exports = { createFrameCache, CACHE_BYTES };
