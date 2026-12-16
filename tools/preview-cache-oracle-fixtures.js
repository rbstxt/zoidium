"use strict";

// Public entry point for the preview cache oracle fixture matrix and comparison driver.
const { fixtures } = require("./preview-cache-fixture-cases");
const { compareFixture } = require("./preview-cache-fixture-compare");
const { createFixtureDriver } = require("./preview-cache-fixture-driver");

// page.evaluate() sends only the source of compareFixture(). The page has no
// modules, so define the function that it calls there first.
const pageScript = `globalThis.createFixtureDriver = ${createFixtureDriver};`;

module.exports = { fixtures, compareFixture, pageScript };
