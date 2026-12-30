#!/usr/bin/env node

"use strict";

const fs = require("fs");
const path = require("path");
const { compileFunction } = require("vm");
const { spawnSync } = require("child_process");

const projectRoot = path.resolve(__dirname, "..");
const sourceRoots = [
  "desktop",
  "zoidium-welcome-tour.js",
  "tools",
  "zoidium",
  "plugins",
  "zsmb",
];

function collectJavaScriptFiles(relativePath) {
  const absolutePath = path.join(projectRoot, relativePath);
  if (!fs.existsSync(absolutePath)) return [];
  const stat = fs.statSync(absolutePath);
  if (stat.isFile()) return /\.(?:cjs|js)$/.test(absolutePath) ? [absolutePath] : [];

  return fs
    .readdirSync(absolutePath, { withFileTypes: true })
    .flatMap((entry) => {
      const child = path.join(relativePath, entry.name);
      return entry.isDirectory()
        ? collectJavaScriptFiles(child)
        : /\.(?:cjs|js)$/.test(child)
          ? [path.join(projectRoot, child)]
          : [];
    });
}

// Compiles a file the way require() does. One process per file took most of
// the time of this check, so node --check runs only for a file that fails here
// (an ES module, for example) and gives the final verdict and message.
function compiles(filePath) {
  const source = fs.readFileSync(filePath, "utf8").replace(/^#!.*/, "");
  try {
    compileFunction(source, ["exports", "require", "module", "__filename", "__dirname"], { filename: filePath });
    return true;
  } catch {
    return false;
  }
}

const files = [...new Set(sourceRoots.flatMap(collectJavaScriptFiles))].sort();
for (const filePath of files) {
  if (compiles(filePath)) continue;
  const result = spawnSync(process.execPath, ["--check", filePath], {
    cwd: projectRoot,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    process.exit(result.status || 1);
  }
}

console.log(`[Zoidium] checked JavaScript syntax in ${files.length} files.`);
