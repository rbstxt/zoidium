"use strict";

// Verify runs test/**/*.test.js. A test in a file with another name runs only
// when a file of that pattern loads it.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("every file with tests is a .test.js file or is loaded by one", () => {
  const files = fs.readdirSync(__dirname, { recursive: true })
    .filter(name => /\.[cm]?js$/.test(name)).map(name => path.join(__dirname, name));
  const source = new Map(files.map(file => [file, fs.readFileSync(file, "utf8")]));
  const run = files.filter(file => file.endsWith(".test.js")), seen = new Set(run);
  for (const file of run) {
    for (const [, request] of source.get(file).matchAll(/require\("(\.[^"]+)"\)/g)) {
      const base = path.resolve(path.dirname(file), request);
      const found = [base, `${base}.js`, `${base}.cjs`].find(name => source.has(name));
      if (found && !seen.has(found)) { seen.add(found); run.push(found); }
    }
  }
  const missed = files.filter(file => !seen.has(file) && /^\s*(?:test|it|describe)\(/m.test(source.get(file)));
  assert.deepEqual(missed.map(file => path.relative(__dirname, file)), []);
});
