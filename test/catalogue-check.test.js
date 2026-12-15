"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { KINDS, selectedKinds, parseArgs, formatUsage } = require("../tools/catalogue-check-args");
const {
  KNOWN_HARMLESS_WARNINGS,
  isKnownHarmlessWarning,
  isRelevantConsoleMessage,
  normalizeMessage,
  normalizeJson,
  collectFindings,
  buildReport,
  formatReport,
  exitCodeForReport,
} = require("../tools/catalogue-check-report");
const { listCatalogueEntries, runCatalogueEntry } = require("../tools/catalogue-check-entry");

test("catalogue entries wait for child object loading before the snapshot", async () => {
  const previousPZ = globalThis.PZ, previousWindow = globalThis.window;
  let resolveChild;
  const root = {
    loading: undefined,
    objects: [{ loading: new Promise(resolve => { resolveChild = resolve; }) }],
  };
  try {
    globalThis.window = globalThis;
    globalThis.PZ = {
      effect: {}, object3d: {}, material: {}, layer: {},
      ui: { objectTypes: { get: () => [] } },
    };
    await listCatalogueEntries({ kind: "effect", filter: "" });
    assert.match(runCatalogueEntry.toString(), /__zoidiumCatalogueWaitForLoading/);
    let finished = false;
    const settled = globalThis.__zoidiumCatalogueWaitForLoading(root, () => new Promise(() => {}))
      .then(() => { finished = true; });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(finished, false);
    resolveChild();
    await settled;
    assert.equal(finished, true);
  } finally {
    delete globalThis.__zoidiumCatalogueWaitForLoading;
    if (previousPZ === undefined) delete globalThis.PZ; else globalThis.PZ = previousPZ;
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
  }
});

test("argument parsing uses the release defaults", () => {
  assert.deepEqual(parseArgs([]), { kind: "all", filter: "", mode: "near", report: null, help: false });
  assert.deepEqual(parseArgs(["--kind=material", "--filter=glow|blur", "--mode=max", "--report=out/report.json"]), {
    kind: "material", filter: "glow|blur", mode: "max", report: "out/report.json", help: false,
  });
  assert.equal(parseArgs(["--help"]).help, true);
  assert.equal(parseArgs(["-h"]).help, true);
});

test("kind=all expands to every catalogue kind in a fixed order", () => {
  assert.deepEqual(selectedKinds("all"), KINDS);
  assert.deepEqual(selectedKinds("all"), ["effect", "object3d", "material", "layer"]);
  assert.deepEqual(selectedKinds("layer"), ["layer"]);
});

test("argument parsing rejects invalid options", () => {
  assert.throws(() => parseArgs(["--kind=scene"]), /Invalid --kind/);
  assert.throws(() => parseArgs(["--mode=random"]), /Invalid --mode/);
  assert.throws(() => parseArgs(["--filter=("]), /Invalid --filter/);
  assert.throws(() => parseArgs(["--report="]), /--report requires/);
  assert.throws(() => parseArgs(["--other"]), /Unknown option/);
});

test("usage text names the options and the lock variable", () => {
  const usage = formatUsage();
  assert.match(usage, /--kind=effect\|object3d\|material\|layer\|all/);
  assert.match(usage, /--filter=<regexp>/);
  assert.match(usage, /--mode=near\|min\|max/);
  assert.match(usage, /--report=<file>/);
  assert.match(usage, /ZOIDIUM_BROWSER_LOCK/);
});

test("normalising JSON sorts keys, drops undefined, and normalises text", () => {
  const normalised = normalizeJson({
    z: 1,
    a: { second: "http://127.0.0.1:43210/plugins/x.js", first: undefined },
    list: [{ b: 2, a: 1 }, "line\nbreak"],
    missing: undefined,
    badNumber: Number.POSITIVE_INFINITY,
  });
  assert.deepEqual(normalised, {
    a: { second: "/plugins/x.js" },
    badNumber: null,
    list: [{ a: 1, b: 2 }, "line\nbreak"],
    z: 1,
  });
  assert.equal(JSON.stringify(normalised), '{"a":{"second":"/plugins/x.js"},"badNumber":null,"list":[{"a":1,"b":2},"line\\nbreak"],"z":1}');
});

test("normalising text removes eval wrappers and transient localhost ports", () => {
  assert.equal(normalizeMessage("  at http://127.0.0.1:45123/foo.js:10:2 (eval at x (a.js))  "),
    "at /foo.js:10:2");
  assert.equal(normalizeMessage("Error at :12345/plugins/core/x.js\nnext line"), "Error at :P/plugins/core/x.js next line");
  assert.equal(normalizeMessage("abcdef", 3), "abc");
});

test("known harmless warnings are documented and never hide errors", () => {
  assert.ok(KNOWN_HARMLESS_WARNINGS.length > 0);
  assert.ok(KNOWN_HARMLESS_WARNINGS.every(entry => entry.id && entry.pattern && entry.reason));
  const driverWarning = "GL Driver Message (OpenGL, Performance): something";
  assert.equal(isKnownHarmlessWarning(driverWarning), true);
  assert.equal(isRelevantConsoleMessage("warning", driverWarning), false);
  assert.equal(isRelevantConsoleMessage("error", driverWarning), true);
  assert.equal(isRelevantConsoleMessage("warning", "[Zoidium] shader warning"), true);
  assert.equal(isRelevantConsoleMessage("warning", "unrelated browser warning"), false);
  assert.equal(isRelevantConsoleMessage("log", "[Zoidium] shader warning"), false);
  assert.equal(isRelevantConsoleMessage("warning", "custom noise", [{ id: "x", pattern: /noise/, reason: "test" }]), false);
});

test("findings cover every failure field and ignore clean skips", () => {
  const base = { kind: "effect", name: "Blur", type: "blur" };
  assert.deepEqual(collectFindings({ ...base, skip: "preset data needs a file", steps: { added: 1 } }), []);
  assert.deepEqual(collectFindings({
    ...base,
    timeout: true,
    crash: "boom",
    bad: ["edit size undefined"],
    undo: ["/properties/size: 4 -> 8"],
    redo: ["/properties/size: 8 -> 4"],
    remove: ["/objects: 1 -> 0"],
    readd: ["/objects: 0 -> 1"],
    reopen: ["/properties/size: 4 -> 3"],
    errors: ["TypeError at http://127.0.0.1:40000/a.js:2"],
    gl: 1282,
    lost: true,
  }), [
    { ...base, category: "timeout", message: "Timed out" },
    { ...base, category: "crash", message: "boom" },
    { ...base, category: "bad", message: "edit size undefined" },
    { ...base, category: "undo", message: "/properties/size: 4 -> 8" },
    { ...base, category: "redo", message: "/properties/size: 8 -> 4" },
    { ...base, category: "remove", message: "/objects: 1 -> 0" },
    { ...base, category: "readd", message: "/objects: 0 -> 1" },
    { ...base, category: "reopen", message: "/properties/size: 4 -> 3" },
    { ...base, category: "errors", message: "TypeError at /a.js:2" },
    { ...base, category: "gl", message: "WebGL error 1282" },
    { ...base, category: "lost", message: "WebGL context lost" },
  ]);
});

test("report building normalises results, sorts entries, and counts totals", () => {
  const options = { kind: "all", filter: "", mode: "near" };
  const report = buildReport(options, [
    { kind: "layer", name: "Text", type: "text", result: { steps: { added: 1 }, mem: [1, 2, 3], log: "drop me" } },
    { kind: "effect", name: "Blur", type: "blur", result: { steps: { added: 1 }, undo: ["x"], errors: ["http://127.0.0.1:55555/plugins/x.js"] } },
    { kind: "material", name: "Skipped", type: "mat", result: { skip: "preset data needs a file" } },
    { kind: "object3d", name: "Box", type: "box", result: { steps: { added: 1 }, mem: [4, 5, 6] } },
  ]);
  assert.equal(report.schemaVersion, 1);
  assert.deepEqual(report.options, options);
  assert.deepEqual(report.totals, { entries: 4, passed: 2, skipped: 1, failed: 1, findings: 2 });
  assert.deepEqual(report.entries.map(entry => entry.kind), ["effect", "object3d", "material", "layer"]);
  assert.deepEqual(report.entries[0], {
    kind: "effect", name: "Blur", type: "blur",
    errors: ["/plugins/x.js"], steps: { added: 1 }, undo: ["x"],
  });
  assert.equal("log" in report.entries[0], false);
  assert.deepEqual(report.findings.map(finding => finding.category), ["undo", "errors"]);
  assert.equal(exitCodeForReport(report), 1);
  assert.equal(exitCodeForReport(buildReport(options, [
    { kind: "effect", name: "Blur", type: "blur", result: { steps: { added: 1 } } },
  ])), 0);
});

test("report formatting groups repeated findings and reports clean runs", () => {
  const options = { kind: "effect", filter: "blur", mode: "near" };
  const clean = buildReport(options, [
    { kind: "effect", name: "Blur", type: "blur", result: { steps: { added: 1 }, mem: [1, 2, 3] } },
  ]);
  assert.equal(formatReport(clean),
    'Catalogue check: kind=effect mode=near filter="blur"\n' +
    "Entries: 1 total, 1 passed, 0 skipped, 0 with findings (0 findings)\nNo findings.");
  const failed = buildReport(options, [
    { kind: "effect", name: "Blur", type: "blur", result: { undo: ["same"] } },
    { kind: "effect", name: "Blur 2", type: "blur2", result: { undo: ["same"] } },
    { kind: "effect", name: "Crash", type: "crash", result: { crash: "boom" } },
  ]);
  const text = formatReport(failed);
  assert.match(text, /Entries: 3 total, 0 passed, 0 skipped, 3 with findings \(3 findings\)/);
  assert.match(text, /2x undo: same \(e\.g\. effect \/ Blur, effect \/ Blur 2\)/);
  assert.match(text, /1x crash: boom \(e\.g\. effect \/ Crash\)/);
  assert.match(formatReport(failed, 1), /and 1 more groups/);
});
