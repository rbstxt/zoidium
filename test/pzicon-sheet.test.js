"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const script = path.join(__dirname, "..", "tools", "generate-pzicon-sheet.js");
const source = '<svg xmlns="http://www.w3.org/2000/svg">' +
  '<symbol id="play" viewBox="0 0 10 10"><path d="M0 0L10 5L0 10Z"/></symbol></svg>';

// A stand-in rsvg-convert on PATH: it records its arguments and writes a PNG
// marker to the -o path, so the test needs no librsvg.
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-pzicon-"));
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  const argsFile = path.join(root, "args.txt");
  fs.writeFileSync(path.join(bin, "rsvg-convert"),
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${argsFile}"\nprintf 'PNG' > "$2"\n`, { mode: 0o755 });
  const input = path.join(root, "pz.icons29.svg");
  fs.writeFileSync(input, source);
  return { root, bin, argsFile, input };
}

function run({ bin, input }, extra) {
  return spawnSync(process.execPath, [script, "--input", input, ...extra], {
    encoding: "utf8",
    env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH },
  });
}

test("a PNG for an output without .svg is written beside the sheet, not over it",
  { skip: process.platform === "win32" && "uses a POSIX shell stand-in for rsvg-convert" }, () => {
    const paths = fixture();
    try {
      const output = path.join(paths.root, "sheet");
      const result = run(paths, ["--output", output, "--png"]);
      assert.equal(result.status, 0, result.stderr);
      assert.match(fs.readFileSync(output, "utf8"), /<svg/, "the SVG sheet is kept");
      assert.equal(fs.readFileSync(output + ".png", "utf8"), "PNG");
      assert.deepEqual(fs.readFileSync(paths.argsFile, "utf8").trim().split("\n"), ["-o", output + ".png", output]);
    } finally {
      fs.rmSync(paths.root, { recursive: true, force: true });
    }
  });

test("a PNG output that names the SVG output is refused before anything is written",
  { skip: process.platform === "win32" && "uses a POSIX shell stand-in for rsvg-convert" }, () => {
    const paths = fixture();
    try {
      const output = path.join(paths.root, "sheet.svg");
      const result = run(paths, ["--output", output, "--png-output", output]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /must differ/);
      assert.equal(fs.existsSync(output), false);
      assert.equal(fs.existsSync(paths.argsFile), false, "rsvg-convert was not run");
    } finally {
      fs.rmSync(paths.root, { recursive: true, force: true });
    }
  });
