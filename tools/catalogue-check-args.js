"use strict";

// Command-line parsing for tools/catalogue-check.js. Kept free of browser and
// file-system dependencies so the validation rules can be unit tested.

const KINDS = ["effect", "object3d", "material", "layer"];
const MODES = ["near", "min", "max"];

function selectedKinds(kind) {
  return kind === "all" ? KINDS.slice() : [kind];
}

function parseArgs(argv) {
  const options = { kind: "all", filter: "", mode: "near", report: null, help: false };
  for (const argument of argv) {
    if (argument === "--help" || argument === "-h") options.help = true;
    else if (argument.startsWith("--kind=")) options.kind = argument.slice(7);
    else if (argument.startsWith("--filter=")) options.filter = argument.slice(9);
    else if (argument.startsWith("--mode=")) options.mode = argument.slice(7);
    else if (argument.startsWith("--report=")) {
      options.report = argument.slice(9);
      if (!options.report) throw new Error("--report requires a file path");
    } else throw new Error(`Unknown option: ${argument}`);
  }
  if (![...KINDS, "all"].includes(options.kind)) {
    throw new Error(`Invalid --kind: ${options.kind} (use effect, object3d, material, layer, or all)`);
  }
  if (!MODES.includes(options.mode)) {
    throw new Error(`Invalid --mode: ${options.mode} (use near, min, or max)`);
  }
  try {
    new RegExp(options.filter, "i");
  } catch (error) {
    throw new Error(`Invalid --filter regular expression: ${error.message}`);
  }
  return options;
}

function formatUsage() {
  return `Usage: node tools/catalogue-check.js [options]

Adds every editor catalogue entry, then edits, undoes, redoes, deletes,
adds again, saves, and reopens it to find behaviour differences and errors.

Options:
  --kind=effect|object3d|material|layer|all  catalogue kind (default: all)
  --filter=<regexp>                           case-insensitive name/type filter
  --mode=near|min|max                         edited value range (default: near)
  --report=<file>                             write the JSON report to this file
  --help, -h                                  show this help

The exit code is 1 when there are findings. Set ZOIDIUM_BROWSER_LOCK to share
the browser lock with other local tools, as with test:preview-cache.`;
}

module.exports = { KINDS, MODES, selectedKinds, parseArgs, formatUsage };
