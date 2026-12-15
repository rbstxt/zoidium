"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const aboutDir = path.join(__dirname, "..", "about");
const pages = ["acknowledgements", "copyright", "faq", "privacy", "terms"];
const read = (page, ja) => fs.readFileSync(path.join(aboutDir, page, ...(ja ? ["ja"] : []), "index.html"), "utf8");
const anchors = html => [...html.matchAll(/<a\s[^>]*>/g)].map(m => m[0]);
const hrefOf = tag => (tag.match(/href="([^"]+)"/) || [])[1];

test("every external link on the about pages opens in a new tab without an opener", () => {
  for (const page of pages) {
    for (const ja of [false, true]) {
      for (const tag of anchors(read(page, ja))) {
        if (!/^https?:/.test(hrefOf(tag) || "")) continue;
        const where = `${page}${ja ? "/ja" : ""}: ${hrefOf(tag)}`;
        assert.match(tag, /target="_blank"/, where);
        assert.match(tag, /rel="noopener noreferrer"/, where);
      }
    }
  }
});

test("the Japanese acknowledgements credit the same projects and notices as the English page", () => {
  const hrefs = ja => new Set(anchors(read("acknowledgements", ja)).map(hrefOf).filter(h => !h.startsWith("/about/")));
  assert.deepEqual([...hrefs(true)].sort(), [...hrefs(false)].sort());
});

test("about pages contain no raw Markdown code spans", () => {
  for (const page of pages) {
    for (const ja of [false, true]) assert.doesNotMatch(read(page, ja), /`/, `${page}${ja ? "/ja" : ""}`);
  }
});
