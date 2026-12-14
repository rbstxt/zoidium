#!/usr/bin/env node
"use strict";

// Catalogue gate: adds every effect, 3D object, material, and layer in the
// real editor, then edits, undoes, redoes, deletes, adds again, saves, and
// reopens it. Runs on top of the preview-cache oracle browser harness.
// Keep it outside Node's automatic test discovery.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseArgs, formatUsage, selectedKinds } = require("./catalogue-check-args");
const {
  buildReport,
  formatReport,
  exitCodeForReport,
  isRelevantConsoleMessage,
  normalizeMessage,
  normalizeEntry,
  collectFindings,
} = require("./catalogue-check-report");
const { listCatalogueEntries, runCatalogueEntry } = require("./catalogue-check-entry");

const ENTRY_TIMEOUT_MS = 90_000;

function cataloguePluginIds() {
  const registryPath = path.join(__dirname, "..", "plugins", "registry.json");
  const registry = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  return (registry.plugins || [])
    .filter(plugin => plugin && plugin.id && plugin.visibility !== "hidden" && !plugin.alwaysEnabled)
    .map(plugin => plugin.id);
}

async function evaluateWithTimeout(page, fn, argument) {
  let timer;
  try {
    return await Promise.race([
      page.evaluate(fn, argument),
      new Promise(resolve => { timer = setTimeout(() => resolve({ timeout: true }), ENTRY_TIMEOUT_MS); }),
    ]);
  } catch (error) {
    return {
      crash: normalizeMessage(error.message + " " + (error.stack || ""), 1500),
    };
  } finally {
    clearTimeout(timer);
  }
}

function writeReport(reportPath, report) {
  fs.mkdirSync(path.dirname(path.resolve(reportPath)), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
}

// The harness pauses drawing. Entries must be drawn, or shader errors stay hidden.
async function resumeDrawing(page) {
  const resume = page.locator('[title="Resume drawing"]');
  if (await resume.isVisible()) await resume.click();
}

async function runCatalogue(options) {
  const rows = [];
  const pluginIds = cataloguePluginIds();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-catalogue-profile-"));
  let sink = [];
  try {
    // Loaded after the profile exists so a harness failure still cleans up.
    const { run } = require("./preview-cache-oracle");
    await run({ profile, enablePlugins: pluginIds }, async page => {
      page.on("pageerror", error => sink.push("PAGEERROR " +
        normalizeMessage(String(error.stack || error.message).split("\n").slice(0, 3).join(" | "))));
      page.on("console", message => {
        const text = message.text();
        if (isRelevantConsoleMessage(message.type(), text)) {
          sink.push(message.type() + " " + normalizeMessage(text));
        }
      });
      await page.waitForTimeout(1200);
      await page.waitForFunction(ids => ids.every(id =>
        globalThis.PZ?.zoidium?.getDebugPlugins?.().some(plugin =>
          plugin.id === id && plugin.enabled && plugin.phase === "enabled")),
      pluginIds, { timeout: 60_000 });
      await resumeDrawing(page);

      for (const kind of selectedKinds(options.kind)) {
        let entries = await page.evaluate(listCatalogueEntries, { kind, filter: options.filter });
        console.log(`Running ${kind}: ${entries.length} entries (mode=${options.mode})`);
        for (let i = 0; i < entries.length; i++) {
          sink = [];
          const started = Date.now();
          const result = await evaluateWithTimeout(page, runCatalogueEntry, { i, kind, mode: options.mode });
          const errors = [...new Set(sink)].slice(0, 6);
          const row = { kind, name: entries[i].name, type: entries[i].type, result: { ...result, errors } };
          rows.push(row);
          if (options.report) writeReport(options.report, buildReport(options, rows));
          const findings = collectFindings(normalizeEntry(row));
          if (findings.length) {
            const brief = findings.map(finding => finding.category + ": " + finding.message).slice(0, 6);
            console.log(`# ${i} ${row.name} [${row.type}] ` + JSON.stringify({
              timeout: row.result.timeout, crash: row.result.crash, findings: brief,
            }).slice(0, 1200));
          } else if (i % 25 === 0) {
            console.log(`${i} ${row.name} ok ${row.result.skip || JSON.stringify(row.result.mem || [])}`);
          }
          if (row.result.timeout || row.result.crash || row.result.lost) {
            await page.reload();
            await page.waitForFunction(() => globalThis.CM?.mainViewport && globalThis.ZoidiumFrameCache);
            await page.waitForTimeout(1500);
            await resumeDrawing(page);
            entries = await page.evaluate(listCatalogueEntries, { kind, filter: options.filter });
          }
          if (Date.now() - started > 30_000) {
            console.log(`Slow entry: ${row.name} [${row.type}] ${Date.now() - started}ms`);
          }
        }
      }
    });
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
  const report = buildReport(options, rows);
  if (options.report) writeReport(options.report, report);
  console.log(formatReport(report));
  return report;
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`[Zoidium] ${error.message}`);
    console.error(formatUsage());
    return 2;
  }
  if (options.help) {
    console.log(formatUsage());
    return 0;
  }
  const report = await runCatalogue(options);
  return exitCodeForReport(report);
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => {
    process.exitCode = code;
  }).catch(error => {
    console.error(`[Zoidium] ${error.stack || error.message || error}`);
    process.exitCode = 1;
  });
}

module.exports = { cataloguePluginIds, runCatalogue, main };
