"use strict";

// Mediabunny's cancel() can wait on a worker or encoder that never answers.
// Cancelling and cleanup must not keep the editor locked behind that wait, so
// every abandoned operation is watched for a bounded time and then dropped.
// A failure before the limit still reaches the caller, so cleanup errors keep
// their existing reporting.
const DEFAULT_SETTLE_MS = 2000;

function settleWithin(work, ms) {
  const limit = Number.isFinite(ms) && ms >= 0 ? ms : DEFAULT_SETTLE_MS;
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const finish = (fn, payload) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      fn(payload);
    };
    if (limit <= 0) {
      Promise.resolve(work).then(() => {}, () => {});
      finish(resolve);
      return;
    }
    timer = setTimeout(() => finish(resolve), limit);
    Promise.resolve(work).then(
      (value) => finish(resolve, value),
      (error) => finish(reject, error),
    );
  });
}

function cancelOutputSafely(output) {
  try {
    return settleWithin(Promise.resolve(output.cancel()).catch(() => {}));
  } catch (_error) {
    return Promise.resolve();
  }
}

module.exports = { DEFAULT_SETTLE_MS, settleWithin, cancelOutputSafely };
