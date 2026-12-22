#!/usr/bin/env node

"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { prepareRuntimeStage, projectRoot, replaceDirectoryAtomically } = require("./runtime-resources");

const { buildDocs } = require("./build-docs");
const { bundleStartup } = require("./bundle-startup");

// A build stopped by Ctrl+C, a kill or a crash never reaches its finally
// block, so its stage stays in dist/. The stage name carries the builder's
// pid: remove the stages whose builder is no longer running. A stage of a
// live process (another build, or a reused pid) is left alone.
const STAGE_NAME = /^\.web-stage-(\d+)-/;

function processRunning(pid) {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

async function removeAbandonedStages(distRoot) {
  let names;
  try {
    names = await fs.promises.readdir(distRoot);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  for (const name of names) {
    const match = STAGE_NAME.exec(name);
    if (!match || processRunning(Number(match[1]))) continue;
    await fs.promises.rm(path.join(distRoot, name), { force: true, recursive: true })
      .then(() => console.log(`[Zoidium] removed an interrupted build stage: dist/${name}`))
      .catch(() => {});
  }
}

async function main() {
  const outputRoot = path.join(projectRoot, "dist", "web");
  await removeAbandonedStages(path.dirname(outputRoot));
  // Stage into a temporary sibling directory first so the previous dist/web
  // keeps serving until the new stage is complete; then swap atomically. A
  // failed build leaves the previous deployment untouched.
  const stagingRoot = path.join(
    projectRoot,
    "dist",
    `.web-stage-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`
  );
  await fs.promises.mkdir(path.dirname(stagingRoot), { recursive: true });
  try {
    const runtime = await prepareRuntimeStage({ destinationRoot: stagingRoot });
    console.log(`[Zoidium] static deployment staged in ${stagingRoot}`);
    console.log(`[Zoidium] staged ${runtime.resources.length} CM3 resources from the local cache.`);
    bundleStartup(stagingRoot);
    await buildDocs(stagingRoot);
    await replaceDirectoryAtomically(stagingRoot, outputRoot);
    console.log(`[Zoidium] static deployment published to ${outputRoot}`);
  } finally {
    // The staging tree is disposable; a failed cleanup never fails the build.
    await fs.promises.rm(stagingRoot, { force: true, recursive: true }).catch(() => {});
  }
}

main().catch((error) => {
  console.error(`[Zoidium] ${error.stack || error.message || error}`);
  process.exitCode = 1;
});
