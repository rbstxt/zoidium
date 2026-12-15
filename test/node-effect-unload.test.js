"use strict";
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { checkPack } = require("./helpers/shader-pack-lifecycle.js");

const cache = process.env.ZOIDIUM_RESOURCE_DIR || path.join(__dirname, "../.zoidium-resources");
const skip = !fs.existsSync(path.join(cache, "core-1.0.102.js")) && "the CM3 resource cache is not staged";

test("Node Effect default preset releases host shader pass resources", { skip }, async () => checkPack("node-effect"));
