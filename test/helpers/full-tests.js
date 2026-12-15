"use strict";

// A few tests check every frame or every step of a long range. By default they
// check a fixed, varied sample. ZOIDIUM_FULL_TESTS=1 and GitHub Actions check all.
const fullTests = process.env.ZOIDIUM_FULL_TESTS === "1" || Boolean(process.env.GITHUB_ACTIONS);

// values that keep(value, index) selects, or all of them in a full run.
function sample(values, keep) {
  return fullTests ? values : values.filter(keep);
}

module.exports = { fullTests, sample };
