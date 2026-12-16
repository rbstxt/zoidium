"use strict";

// SEC-07: skin CSS is untrusted. Remote url() fetches and @import are
// stripped so a skin can neither phone home nor pull a hostile font, and
// @keyframes names are namespaced per skin id so suites cannot collide.

const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");

const { kitScripts, readScript } = require("./uikit-files");
const { FakeElement } = require("./fake-dom");

function loadKit() {
  const head = new FakeElement("head");
  head.children = [];
  head.appendChild = function (child) { this.children.push(child); return child; };
  const context = {
    console: { error() {} },
    document: {
      head: head,
      createElement: (tag) => new FakeElement(tag),
      querySelector: () => null,
    },
  };
  context.window = context;
  vm.createContext(context);
  for (const file of kitScripts()) vm.runInContext(readScript(file), context, { filename: file });
  const css = () => head.children.map((child) => child.textContent).join("\n");
  return { api: context.ZoidiumUI, css };
}

test("remote url() declarations are dropped while data: URLs survive", () => {
  const { api, css } = loadKit();
  api.registerSkin("suite:tracker", [
    ".ok { color: red; }",
    '.ping { background: url("https://tracker.example/ping?x=1"); }',
    ".sneaky { list-style: square URL(http://tracker.example/a.png); color: blue; }",
    ".icon { background: url(data:image/png;base64,iVBORw0KGgo=); }",
    ".unquoted { background: url(https://tracker.example/b.png); }",
  ].join("\n"));
  const out = css();
  assert.ok(out.includes(".ok{"), out);
  assert.ok(!out.includes("tracker.example"), "no remote fetch survives: " + out);
  assert.ok(!out.includes("ping{"), "a rule emptied by stripping is dropped: " + out);
  assert.ok(out.includes("data:image/png;base64,iVBORw0KGgo="), "embedded data survives: " + out);
});

test("@import is removed without corrupting the next rule", () => {
  const { api, css } = loadKit();
  api.registerSkin("suite:imports", [
    '@import "https://evil.example/x.css";',
    "@import url(https://evil.example/y.css);",
    ".after { color: green; }",
  ].join("\n"));
  const out = css();
  assert.ok(!out.includes("@import"), out);
  assert.ok(!out.includes("evil.example"), out);
  assert.ok(out.includes(".after{"), "the rule after @import still scopes: " + out);
});

test("@font-face keeps data: fonts but loses remote sources", () => {
  const { api, css } = loadKit();
  api.registerSkin("suite:fonts", [
    '@font-face { font-family: "Remote"; src: url("https://fonts.example/a.woff2"); }',
    '@font-face { font-family: "Local"; src: url(data:font/woff2;base64,d09GRg==); }',
  ].join("\n"));
  const out = css();
  assert.ok(!out.includes("fonts.example"), out);
  assert.ok(out.includes("data:font/woff2;base64,d09GRg=="), out);
});

test("@keyframes are namespaced per skin and references follow", () => {
  const { api, css } = loadKit();
  api.registerSkin("suite:a", [
    "@keyframes fade { from { opacity: 0; } to { opacity: 1; } }",
    ".x { animation: fade 1s ease; }",
    ".y { animation-name: fade; }",
    ".z { color: red; }",
  ].join("\n"));
  api.registerSkin("other:b", "@keyframes fade { from { opacity: 1; } }");
  const out = css();
  assert.ok(out.includes("@keyframes zui-suite_a-fade{"), out);
  assert.ok(out.includes("@keyframes zui-other_b-fade{"), "same name in two skins never collides: " + out);
  assert.ok(out.includes("animation: zui-suite_a-fade 1s ease;"), out);
  assert.ok(out.includes("animation-name: zui-suite_a-fade;"), out);
  assert.ok(!out.includes("animation: fade"), out);
  assert.ok(!out.includes("@keyframes fade{"), out);
});

test("keyframes inside @media resolve against the skin namespace", () => {
  const { api, css } = loadKit();
  api.registerSkin("suite:media", [
    "@keyframes spin { to { transform: rotate(1turn); } }",
    "@media (prefers-reduced-motion: no-preference) { .w { animation-name: spin; } }",
  ].join("\n"));
  const out = css();
  assert.ok(out.includes("@keyframes zui-suite_media-spin{"), out);
  assert.ok(out.includes("animation-name: zui-suite_media-spin;"), out);
});

test("escaped, unclosed and image-set fetches are dropped too", () => {
  const { api, css } = loadKit();
  api.registerSkin("suite:escapes", [
    ".escaped { background: \\75 rl(https://tracker.example/e.png); }",
    '.set { background-image: image-set("https://tracker.example/s.png" 1x); }',
    '.webkit { background-image: -webkit-image-set("https://tracker.example/w.png" 1x); }',
    '.src { background: src("https://tracker.example/f.png"); }',
    '.typed { background: image-set(url(data:image/png;base64,AA==) type("image/png") 1x); }',
    '.varset { --u: "https://tracker.example/v.png"; background-image: image-set(var(--u) 1x); }',
    ".open { color: red; background: url(https://tracker.example/u.png",
  ].join("\n"));
  const out = css();
  assert.ok(!out.includes("tracker.example/e.png") && !out.includes("tracker.example/s.png") && !out.includes("tracker.example/w.png") && !out.includes("tracker.example/f.png") && !out.includes("tracker.example/u.png"), "no remote fetch survives: " + out);
  assert.ok(!out.includes("image-set(var(--u)"), "var() inside image-set is dropped: " + out);
  assert.ok(out.includes('type("image/png")'), "a data: image-set with a type hint survives: " + out);
});

test("statement at-rules cannot unscope the rule after them", () => {
  const { api, css } = loadKit();
  api.registerSkin("suite:statements", [
    "@layer one, two;",
    ".first { color: red; }",
    "@\\69mport url(https://evil.example/x.css);",
    ".second { color: blue; }",
  ].join("\n"));
  const out = css();
  const scope = '.zoidium-window[data-zui-skin="suite:statements"]';
  assert.ok(out.includes(scope + " .first{"), out);
  assert.ok(out.includes(scope + " .second{"), out);
  assert.ok(!out.includes("evil.example"), out);
  assert.ok(!/(^|\n)\.(first|second)\{/.test(out), "no rule is left unscoped: " + out);
});

test("rules inside @layer, @scope and other grouping at-rules are scoped", () => {
  const { api, css } = loadKit();
  api.registerSkin("suite:groups", [
    "@layer base { body { display: none; } }",
    "@scope (.panel) { .row { color: red; } }",
    "@starting-style { .card { opacity: 0; } }",
  ].join("\n"));
  const out = css();
  const scope = '.zoidium-window[data-zui-skin="suite:groups"]';
  assert.ok(out.includes("@layer base{" + scope + "{"), out);
  assert.ok(out.includes(scope + " .row{"), out);
  assert.ok(out.includes(scope + " .card{"), out);
  assert.ok(!/\{\s*(body|\.row|\.card)\s*\{/.test(out), "nothing escapes the window scope: " + out);
});
