"use strict";
// Real-editor browser harness on the Metal GPU. From a script of yours in /tmp/zoidium-probe-<topic>/:
//   require("editor-e2e.js")(async (page, out) => { ... });
// Run it from the worktree with remote.py e2e (GitHub Actions, parallel) or remote.py gpu (Colab GPU).
// `page` is a Playwright page with the editor loaded and every default plugin ready (globals CM, PZ, THREE, ZoidiumUI).
// `out` is the folder of your script, for screenshots. The run stops after LIMIT ms (default 170000).
// Only one browser runs on this machine at a time: the harness waits for the lock.
const path = require("node:path"), { spawn } = require("node:child_process");
const repo = process.env.REPO || process.cwd(), remote = !!process.env.ANGLE, angle = process.env.ANGLE || "metal";
const main = process.env.ZOIDIUM_MAIN || (remote ? repo : path.join(require("node:os").homedir(), "Projects/GitHub/Zoidium"));
const { chromium } = require(path.join(main, "node_modules/playwright"));
const { acquireLock, releaseLock } = require(path.join(main, "tools/browser-lock"));
const lock = "/tmp/zoidium-browser.lock", port = 18000 + process.pid % 900;
module.exports = async run => {
  let browser, server, timer, locked = false, bad = false;
  const out = process.env.OUT || path.dirname(require.main.filename);
  try {
    await acquireLock(lock, "editor-e2e", { delay: 3000 }); locked = true;
    const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("time limit")), Number(process.env.LIMIT) || 170000); });
    limit.catch(() => {});
    server = spawn("node", ["tools/serve-with-resources.js", "--port=" + port], { cwd: repo, env: process.env });
    const url = await Promise.race([limit, new Promise((resolve, reject) => {
      let text = ""; const on = d => { text += d; const m = /http:\/\/[^\s/]+:\d+/.exec(text); if (m) resolve(m[0]); };
      server.stdout.on("data", on); server.stderr.on("data", on); server.on("exit", c => reject(new Error("server " + c + text)));
    })]);
    browser = await chromium.launch({ headless: true, args: ["--use-angle=" + angle, "--js-flags=--expose-gc",
      ...(remote ? ["--no-sandbox", "--ignore-gpu-blocklist", "--enable-gpu", "--enable-unsafe-swiftshader"] : [])] });
    const context = await browser.newContext({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
    // No welcome tour or update notes.
    await context.addInitScript(() => { try { localStorage.setItem("zoidium.welcome-tour.completed", "true"); localStorage.setItem("zoidium.whats-new", '{"seen":99999}'); } catch { /* */ } });
    const page = await context.newPage();
    page.on("pageerror", e => { console.log("PAGEERROR", e.stack.slice(0, 500)); bad = true; });
    page.on("console", m => { if (["error", "warning"].includes(m.type()) && !/GL Driver|GroupMarker|preloaded using link/.test(m.text())) console.log(m.type(), m.text().slice(0, 300)); });
    page.on("dialog", d => d.accept());
    await Promise.race([limit, (async () => {
      await page.goto(url + "/", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => globalThis.CM?.mainViewport && globalThis.ZoidiumPluginManagerInternals?.registryReady, null, { timeout: 90000 });
      await page.evaluate(() => globalThis.ZoidiumPluginManagerInternals.registryReady.then(() => {}));
      await page.waitForTimeout(2000);
      await run(page, out);
    })()]);
  } catch (e) { bad = true; console.log("ERROR", e.stack.slice(0, 1500)); }
  finally { clearTimeout(timer); await browser?.close().catch(() => {}); server?.kill(); if (locked) await releaseLock(lock); }
  process.exit(bad ? 1 : 0);
};
