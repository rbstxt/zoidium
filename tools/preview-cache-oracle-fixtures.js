"use strict";

// Public entry point for the preview cache oracle fixture matrix and comparison driver.
const { fixtures } = require("./preview-cache-fixture-cases");
const { compareFixture } = require("./preview-cache-fixture-compare");

module.exports = { fixtures, compareFixture };
