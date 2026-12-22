"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { bundleStartup } = require("../tools/bundle-startup");
const { patchIndexHtml } = require("../tools/runtime-resources");

test("a built page starts from joined files and keeps files that throw apart", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-startup-"));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  try {
    // Older restored caches can contain a patched page from before the favicon rule.
    const stalePatchedPage = patchIndexHtml('<html><head><link rel="stylesheet" href="./pz.css"></head><body><script src="./core-1.js"></script>' +
      '<script src="./clipmaker-1.js"></script><script>initTool();</script></body></html>').replace('<link rel="icon" href="data:,">', "");
    write("index.html", stalePatchedPage);
    write("pz.css", "a{}");
    write("core-1.js", "core");
    write("zoidium-runtime-profiles.js", "/* profiles */");
    write("zoidium/runtime-config.js", 'window.ZOIDIUM_RUNTIME = Object.assign({ overlayStyles: ["./fonts/fonts.css?v=7"], ' +
      'preInitScripts: ["./plugins/core/a.js", "./plugins/core/b.js"], postInitScripts: ["./zoidium/c.js"] }, window.ZOIDIUM_RUNTIME_OVERRIDES);');
    write("zoidium/runtime-policy.js", "/* policy */");
    write("zoidium/runtime-loader.js", '/* loader "</script>" */');
    write("fonts/fonts.css", 'x { src: url("./code.woff2") }');
    write("plugins/core/a.js", '"use strict";\nundeclared = 1;');
    write("plugins/core/b.js", "ran = this === window; // no line break at the end");
    write("zoidium/c.js", "");
    write("plugins/registry.json", JSON.stringify({ plugins: [{ id: "core", bundle: "./plugins/core/bundle.json?v=1", alwaysEnabled: true }] }));
    bundleStartup(root);

    const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
    assert.match(html, /core-1\.js\?v=[0-9a-f]{12}"/);
    assert.match(html, /pz\.css\?v=[0-9a-f]{12}"/);
    assert.doesNotMatch(html, /src="[^"]*zoidium/);
    assert.ok(html.indexOf('<link rel="icon" href="data:,">') >= 0 && html.indexOf('<link rel="icon" href="data:,">') < html.indexOf("<script>"));
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
    assert.ok(html.indexOf("/* profiles */") < html.indexOf("core-1.js") && html.indexOf("core-1.js") < html.indexOf("/* loader"));

    const page = { localStorage: { getItem: () => null }, reported: [], reportError: (error) => page.reported.push(error.name) };
    page.window = page;
    vm.runInNewContext(inline[0], page);
    const { overlayStyles, preInitScripts, pluginBundles } = page.ZOIDIUM_RUNTIME;
    assert.match(overlayStyles[0], /^\.\/zoidium\/startup\.css\?v=[0-9a-f]{12}$/);
    assert.match(preInitScripts[0], /^\.\/zoidium\/startup-pre\.js\?v=[0-9a-f]{12}$/);
    const assetFile = (url) => url.split("?", 1)[0];
    assert.match(fs.readFileSync(path.join(root, assetFile(overlayStyles[0])), "utf8"), /url\("?\.\.\/fonts\/code\.woff2"?\)/);
    assert.equal(pluginBundles[0].enabled, true);
    vm.runInNewContext(fs.readFileSync(path.join(root, assetFile(preInitScripts[0])), "utf8"), page);
    assert.deepEqual(page.reported, ["ReferenceError"]);
    assert.equal(page.ran, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the page loads every core script that the manifest declares", () => {
  const page = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../zoidium/runtime-config.js"), "utf8"), { window: page });
  const { preInitScripts, postInitScripts } = page.ZOIDIUM_RUNTIME;
  const { coreScripts } = require("../plugins/core/manifest.json");
  for (const [phase, loaded] of [["pre-init", preInitScripts], ["post-init", postInitScripts]]) {
    const files = new Set(loaded.map((url) => url.split("?")[0]));
    const missing = coreScripts.filter((script) => script.phase === phase && !files.has(script.source.split("?")[0]));
    assert.deepEqual(missing.map((script) => script.source), [], phase);
  }
});
