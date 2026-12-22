"use strict";

// Joins the start-up files of a finished stage, so the editor starts with a
// few requests instead of about 200. Used by the web and desktop builds; the
// development server keeps the single files.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createHash } = require("node:crypto");
const { transformSync } = require("esbuild");
const { hasIconLink, insertFaviconPlaceholder } = require("./runtime-resources-stage");

const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 12);
const inline = (source) => source.replace(/<\/script/gi, "<\\/script");

// Every file keeps its own scope and strict mode. A file that throws is
// reported and the next one still runs, as with separate script tags.
// Only comments and white space go: an error report still names the function,
// and its line number leads to the file name above that line.
const compact = (loader, source) => transformSync(source, { loader, minifyWhitespace: true }).code;
const wrapScript = (file, source) =>
  `// ${file}\n${compact("js", `try { (function () {\n${source}\n}).call(window); } catch (error) { reportError(error); }`)}`;

// The joined stylesheet lives in zoidium/.
const wrapStyle = (file, source) => `/* ${file} */\n${compact("css", source.replace(/url\((["']?)(\.[^"')]+)\1\)/g,
  (_match, _quote, url) => `url("${path.posix.relative("zoidium", path.posix.join(path.posix.dirname(file), url))}")`))}`;

function bundleStartup(stageRoot) {
  const read = (file) => fs.readFileSync(path.join(stageRoot, file), "utf8");
  const page = {};
  vm.runInNewContext(read("zoidium/runtime-config.js"), { window: page });
  const runtime = page.ZOIDIUM_RUNTIME;
  const join = (name, urls, wrap) => {
    const text = urls.map((url) => {
      const file = path.posix.normalize(url.split("?")[0]);
      return wrap(file, read(file));
    }).join("");
    // Keep the path stable and put the content hash in the query. A browser
    // that opens an older cached page after a deployment still finds the file;
    // its immutable cache entry remains keyed by the old query.
    const file = `zoidium/${name}`;
    fs.writeFileSync(path.join(stageRoot, file), text);
    return `./${file}?v=${hash(text)}`;
  };
  const overrides = {
    overlayStyles: [join("startup.css", runtime.overlayStyles, wrapStyle)],
    preInitScripts: [join("startup-pre.js", runtime.preInitScripts, wrapScript)],
    postInitScripts: [join("startup-post.js", runtime.postInitScripts, wrapScript)],
    pluginBundles: JSON.parse(read("plugins/registry.json")).plugins.map((plugin) => ({
      id: plugin.id, bundle: plugin.bundle, enabled: Boolean(plugin.alwaysEnabled || plugin.defaultEnabled),
    })),
  };

  // The configuration runs first in the page, so its preload hints start
  // every download while the CM3 files are still arriving.
  let html = read("index.html").replace(/<script src="\.\/(zoidium-runtime-profiles|zoidium\/runtime-[a-z]+)\.js"><\/script>\n?/g,
    (_tag, file) => /policy|loader/.test(file) ? `<script>\n${inline(read(`${file}.js`))}</script>\n` : "");
  html = html.replace(/<head>/i, () => `<head>\n<script>\n${inline(read("zoidium-runtime-profiles.js"))}` +
    // The community preview adds a script of its own to the single files.
    'try { if (localStorage.getItem("zoidium.community-preview") === "1") throw 0;\n' +
    `window.ZOIDIUM_RUNTIME_OVERRIDES = ${inline(JSON.stringify(overrides))}; } catch (_single) { /* Single files. */ }\n` +
    `${inline(read("zoidium/runtime-config.js"))}</script>`);
  html = html.replace(/(src|href)="\.\/([^"?]+\.(?:js|css))"/g, (_match, name, file) => `${name}="./${file}?v=${hash(read(file))}"`);
  // A cache restored from an older snapshot can predate the favicon patch.
  // The built page must still declare it before the large inline bootstrap.
  if (!hasIconLink(html)) html = insertFaviconPlaceholder(html);
  fs.writeFileSync(path.join(stageRoot, "index.html"), html);
}

module.exports = { bundleStartup };
