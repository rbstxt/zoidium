"use strict";

// Pure report helpers for tools/catalogue-check.js: console-warning filtering,
// JSON normalisation, finding extraction, and the text summary.

// Known harmless console warnings. Warnings are matched only when the sweep
// already considers them relevant; errors are never allowlisted.
const KNOWN_HARMLESS_WARNINGS = Object.freeze([
  {
    id: "gl-driver",
    pattern: /GL Driver/i,
    reason: "Chromium GPU driver notices from software ANGLE rendering do not come from Zoidium.",
  },
]);

const RELEVANT_WARNING = /THREE|Zoidium|NaN|shader/i;
const RESULT_KEYS = [
  "timeout", "crash", "skip", "bad", "undo", "redo", "remove", "readd",
  "reopen", "errors", "gl", "lost", "edits", "steps", "mem",
];
const LIST_FINDING_KEYS = ["bad", "undo", "redo", "remove", "readd", "reopen", "errors"];
const KIND_ORDER = ["effect", "object3d", "material", "layer"];

function isKnownHarmlessWarning(message, allowlist = KNOWN_HARMLESS_WARNINGS) {
  const text = String(message);
  return allowlist.some(entry => entry.pattern.test(text));
}

function isRelevantConsoleMessage(type, text, allowlist = KNOWN_HARMLESS_WARNINGS) {
  if (type === "error") return true;
  if (type !== "warning") return false;
  if (!RELEVANT_WARNING.test(text)) return false;
  return !isKnownHarmlessWarning(text, allowlist);
}

function normalizeText(value) {
  return String(value ?? "")
    .replace(/\(eval at [^()]*(?:\([^()]*\)[^()]*)*\)/g, "")
    .replace(/https?:\/\/(?:127\.0\.0\.1|localhost):\d+(?=\/|$)/g, "")
    .replace(/:\d{4,5}\//g, ":P/");
}

function normalizeMessage(value, maxLength = 400) {
  return normalizeText(value).replace(/\s+/g, " ").trim().slice(0, maxLength);
}

// Canonical JSON value: sorted object keys, no undefined values, stable numbers,
// and text normalised so ephemeral ports or eval wrappers do not churn reports.
function normalizeJson(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return normalizeText(value);
  if (Array.isArray(value)) return value.map(item => normalizeJson(item));
  if (typeof value === "object") {
    const result = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) continue;
      result[key] = normalizeJson(value[key]);
    }
    return result;
  }
  return null;
}

function normalizeResult(result) {
  const source = result && typeof result === "object" ? result : {};
  const normalized = {};
  for (const key of RESULT_KEYS) {
    if (source[key] === undefined) continue;
    normalized[key] = normalizeJson(source[key]);
  }
  return normalized;
}

function normalizeEntry({ kind, name, type, result }) {
  return { kind, name, type, ...normalizeResult(result) };
}

function collectFindings(entry) {
  const findings = [];
  const add = (category, message) => findings.push({
    kind: entry.kind,
    name: entry.name,
    type: entry.type,
    category,
    message: normalizeMessage(message),
  });
  if (entry.timeout) add("timeout", typeof entry.timeout === "string" ? entry.timeout : "Timed out");
  if (entry.crash) add("crash", entry.crash);
  for (const category of LIST_FINDING_KEYS) {
    const items = Array.isArray(entry[category]) ? entry[category] : [];
    for (const item of items) add(category, item);
  }
  if (entry.gl) add("gl", "WebGL error " + entry.gl);
  if (entry.lost) add("lost", "WebGL context lost");
  return findings;
}

function compareEntries(left, right) {
  const leftKind = KIND_ORDER.indexOf(left.kind);
  const rightKind = KIND_ORDER.indexOf(right.kind);
  if (leftKind !== rightKind) return leftKind - rightKind;
  if (left.name !== right.name) return left.name.localeCompare(right.name);
  return String(left.type ?? "").localeCompare(String(right.type ?? ""));
}

function buildReport(options, rows) {
  const entries = rows.map(normalizeEntry).sort(compareEntries);
  const findings = entries.flatMap(collectFindings);
  const failedEntries = entries.filter(entry => collectFindings(entry).length > 0).length;
  const skipped = entries.filter(entry => entry.skip).length;
  return normalizeJson({
    schemaVersion: 1,
    options: { kind: options.kind, filter: options.filter, mode: options.mode },
    totals: {
      entries: entries.length,
      passed: entries.length - failedEntries - skipped,
      skipped,
      failed: failedEntries,
      findings: findings.length,
    },
    findings,
    entries,
  });
}

function formatReport(report, limit = 40) {
  const { options, totals, findings } = report;
  const lines = [
    `Catalogue check: kind=${options.kind} mode=${options.mode} filter="${options.filter}"`,
    `Entries: ${totals.entries} total, ${totals.passed} passed, ${totals.skipped} skipped, ` +
      `${totals.failed} with findings (${totals.findings} findings)`,
  ];
  if (!findings.length) {
    lines.push("No findings.");
    return lines.join("\n");
  }
  const groups = new Map();
  for (const finding of findings) {
    const key = finding.category + "\0" + finding.message;
    if (!groups.has(key)) groups.set(key, { ...finding, names: [] });
    const group = groups.get(key);
    group.count = (group.count || 0) + 1;
    if (group.names.length < 3) group.names.push(`${finding.kind} / ${finding.name}`);
  }
  const ordered = [...groups.values()].sort((left, right) =>
    right.count - left.count || left.category.localeCompare(right.category) ||
    left.message.localeCompare(right.message));
  lines.push("Findings:");
  for (const group of ordered.slice(0, limit)) {
    lines.push(`  ${group.count}x ${group.category}: ${group.message} (e.g. ${group.names.join(", ")})`);
  }
  if (ordered.length > limit) lines.push(`  ... and ${ordered.length - limit} more groups`);
  return lines.join("\n");
}

function exitCodeForReport(report) {
  return report.totals.findings > 0 ? 1 : 0;
}

module.exports = {
  KNOWN_HARMLESS_WARNINGS,
  isKnownHarmlessWarning,
  isRelevantConsoleMessage,
  normalizeText,
  normalizeMessage,
  normalizeJson,
  normalizeResult,
  normalizeEntry,
  collectFindings,
  buildReport,
  formatReport,
  exitCodeForReport,
};
