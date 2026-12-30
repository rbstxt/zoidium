"use strict";
// Opens a page with three r91 and runs a function in it. Holds the machine-wide browser lock.
const fs = require("fs");
const ROOT = process.env.REPO || process.cwd(), MAIN = process.env.MAIN || ROOT;
const { chromium } = require(MAIN + "/node_modules/playwright");
module.exports = async (run, arg, { modules = {} } = {}) => {
  for (let i = 0; ; i++) { try { fs.mkdirSync("/tmp/zoidium-browser.lock"); break; } catch { if (i > 240) throw Error("browser lock busy"); await new Promise(r => setTimeout(r, 1000)); } }
  let browser;
  try {
    browser = await chromium.launch({ channel: "chromium", args: ["--use-angle=" + (process.env.ANGLE || "swiftshader"), "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
    const page = await browser.newPage();
    page.on("console", m => { const t = m.text(); if (!/^THREE\.WebGLRenderer|GL Driver|GroupMarker/.test(t)) console.log(t.slice(0, 1500)); }); page.on("pageerror", e => console.log("PAGE ERROR", e.message));
    await page.addScriptTag({ path: MAIN + "/.zoidium-resources/three.r91.min.js" });
    await page.evaluate(sources => {
      const cache = {};
      window.load = file => {
        if (cache[file]) return cache[file].exports;
        const m = cache[file] = { exports: {} }, dir = file.replace(/[^/]*$/, "");
        if (!(file in sources)) throw Error("no module " + file);
        new Function("module", "exports", "require", sources[file])(m, m.exports, name => window.load(new URL(dir + name, "http://x/").pathname.slice(1)));
        return m.exports;
      };
    }, modules);
    return await page.evaluate(run, arg);
  } finally { await browser?.close(); fs.rmdirSync("/tmp/zoidium-browser.lock"); }
};
module.exports.ROOT = ROOT;
