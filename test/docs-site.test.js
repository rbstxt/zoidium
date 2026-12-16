"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { checkDocsLinks } = require("../tools/check-docs-links");
const reference = require("../plugins/shader-plus/reference");

test("generated documentation contains every editor reference anchor and auxiliary binding", async () => {
  const { referenceMarkdown } = await import("../site/loaders/reference.mjs");
  const body = referenceMarkdown(reference);
  const anchors = [...body.matchAll(/id="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual([...anchors].sort(), reference.entries.map(e => e.id).sort());
  assert.equal(new Set(anchors).size, anchors.length);
  for (const entry of reference.entries) {
    assert.ok(body.includes(entry.signature), entry.id);
    for (const auxiliary of entry.auxiliary || []) assert.ok(body.includes(auxiliary.signature), entry.id);
  }
  assert.equal(reference.docsUrl, "/docs/reference/shader/");
});

test("canonical Markdown links retain fragments and route to the documentation site", async () => {
  const { rewriteLink } = await import("../site/loaders/sources.mjs");
  assert.equal(rewriteLink("plugin-ui.md#controls", "docs/plugin-api.md"), "/docs/development/plugin-ui/#controls");
  assert.equal(rewriteLink("../plugins/constraints/README.md", "docs/project-compatibility.md"), "/docs/3d/constraints/");
  assert.equal(rewriteLink("../plugins/node-effect/README.md", "docs/project-compatibility.md"), "/docs/effects/node-effect/");
  assert.equal(rewriteLink("../plugins/trapcode-suite/README.md", "docs/project-compatibility.md"), "/docs/3d/trapcode-suite/");
  assert.equal(rewriteLink("../plugins/constraints/README.md", "docs/ja/project-compatibility.md", "ja"), "/docs/ja/3d/constraints/");
  assert.equal(rewriteLink("https://example.com/a#b", "docs/plugin-api.md"), "https://example.com/a#b");
  assert.equal(rewriteLink("#local", "docs/plugin-api.md"), "#local");
});

test("every developer guide exists in both languages, is in the sidebar and links only to site pages", async () => {
  const { developerDocs, rewriteMarkdown } = await import("../site/loaders/sources.mjs");
  const root = path.join(__dirname, "..");
  const config = fs.readFileSync(path.join(root, "site/astro.config.mjs"), "utf8");
  for (const id of developerDocs) {
    assert.ok(config.includes(`slug: 'development/${id}'`), `${id} has a sidebar entry`);
    for (const locale of ["root", "ja"]) {
      const source = locale === "ja" ? `docs/ja/${id}.md` : `docs/${id}.md`;
      const body = rewriteMarkdown(fs.readFileSync(path.join(root, source), "utf8"), source, locale);
      assert.doesNotMatch(body, /\]\(https:\/\/github\.com\/rbstxt\/zoidium\/blob\//, `${source} links to a page that the site does not publish`);
    }
  }
});

test("the kind examples show every Shader+ kind in both languages", () => {
  const labels = reference.entries.filter(entry => entry.category === "kind").map(entry => entry.name);
  assert.ok(labels.includes("Feedback"));
  for (const locale of ["", "ja/"]) {
    const page = fs.readFileSync(path.join(__dirname, `../site/src/content/docs/${locale}shaders/kind-examples.md`), "utf8");
    for (const label of labels) assert.ok(page.includes(`\n## ${label}\n`), `${locale}kind-examples.md has an example for ${label}`);
  }
});

test("built link check resolves clean URLs, escaped anchors and local assets and rejects missing targets", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-docs-links-"));
  try {
    fs.mkdirSync(path.join(root, "docs/reference"), { recursive: true });
    fs.writeFileSync(path.join(root, "docs/index.html"), '<a href="/docs/reference/#kind.point">Point</a><img src="/asset.svg">');
    fs.writeFileSync(path.join(root, "docs/reference/index.html"), '<h2 id="kind.point">Point</h2><a href="../">Home</a>');
    fs.writeFileSync(path.join(root, "asset.svg"), "<svg/>");
    assert.deepEqual(checkDocsLinks(root), { pages: 2, checked: 3, problems: [] });
    fs.appendFileSync(path.join(root, "docs/index.html"), '<a href="/docs/reference/#missing">Bad anchor</a><a href="/absent/">Missing</a>');
    const result = checkDocsLinks(root);
    assert.equal(result.problems.length, 2);
    assert.match(result.problems[0], /missing anchor/);
    assert.match(result.problems[1], /missing target/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("built link check reports malformed links and ignores data-id when looking for anchors", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-docs-links-"));
  try {
    fs.mkdirSync(path.join(root, "docs/guide"), { recursive: true });
    fs.writeFileSync(path.join(root, "docs/guide/index.html"), '<div data-id="only-data"></div><h2 id="real">Real</h2>');
    fs.writeFileSync(path.join(root, "docs/index.html"),
      '<a href="/docs/guide/#real">Ok</a><a href="/docs/guide/#only-data">Data id</a>' +
      '<a href="/docs/guide/%E0%A4%A">Broken escape</a><a href="http://[bad">Bad URL</a>');
    const result = checkDocsLinks(root);
    assert.deepEqual(result.problems, [
      "docs/index.html: missing anchor /docs/guide/#only-data",
      "docs/index.html: invalid link /docs/guide/%E0%A4%A",
      "docs/index.html: invalid link http://[bad",
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
