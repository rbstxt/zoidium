"use strict";
// Draws every catalogue entry (effects, 3D objects, materials, layers) of the checkout in the real editor, with
// default and with edited properties, at two frames, and saves the pictures. remote.py visual runs it in parallel
// parts for the base and the changed tree and compares them. Env: SHARD, SHARDS, FILTER, OUT.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const root = process.cwd(), tool = name => require(path.join(root, "tools", name));
const { run } = tool("preview-cache-oracle"), { cataloguePluginIds } = tool("catalogue-check");
const { selectPreviewQuality } = tool("select-preview-quality"), entryTools = tool("catalogue-check-entry");
const shard = Number(process.env.SHARD || 0), shards = Number(process.env.SHARDS || 1), out = process.env.OUT;
const replace = (text, from, to) => { if (!text.includes(from)) throw new Error("catalogue-check-entry.js changed: " + from); return text.replace(from, to); };
let source = entryTools.runCatalogueEntry.toString();
source = replace(source, "resolution: [640, 360]", "resolution: [320, 180]");
// A frame full of coloured, partly soft-edged and rotated boxes shows far more than the one white square of the catalogue check.
source = replace(source, "properties: {} } },\n    ],", `properties: {} } },
      ...[[-62, 26, 3.2, 20, .9, .2, .1], [58, 24, 2.6, 50, .1, .6, .9], [-54, -26, 2.4, 70, .95, .8, .1], [50, -28, 3.4, 10, .2, .8, .3], [22, 30, 1, 0, 1, 1, 1], [-24, -4, 1.2, 33, .7, .3, .9], [27, -3, .5, 45, .5, .5, .5], [-8, 33, .35, 0, 1, .5, 0], [4, -34, .25, 15, 1, 1, 1]]
        .map(([x, y, scale, angle, ...color]) => ({ type: 0, objectType: 1, properties: Object.fromEntries(
          Object.entries({ position: [x, y, -6], scale: [scale, scale, .1], rotation: [0, 0, angle] })
            .map(([name, value]) => [name, name === "scale" ? { keyframes: [{ frame: 0, value, tween: 1 }] }
              // Every box moves and turns its own way around both pictures (frames 12 and 40), so effects that follow motion show something.
              : { animated: true, keyframes: [0, 9, 15, 37, 43].map((frame, n) => { const side = [0, -1, 1, -1, 1][n]; return { frame, tween: 1,
                value: name === "rotation" ? [0, 0, angle + .2 * side] : [x + side * (y > 0 ? 9 : -14), y + side * (x > 0 ? 6 : -3), -6] }; }) }])),
        material: { type: "singlecolor", properties: { color: { keyframes: [{ frame: 0, value: color, tween: 1 }] } } } })),
    ],`);
source = replace(source, "result.steps.added = 1;", 'result.steps.added = 1; await globalThis.__shot("default");');
source = replace(source, "let undone = 0;", 'const onOff = object.properties?.enabled, wasOn = onOff?.get?.(0); if (onOff && !wasOn) onOff.set(1, 0); for (const p of object.customProperties || []) { try { const v = p.get(0), next = x => typeof x !== "number" ? x : x === 0 ? 1 : +(x * 1.5).toFixed(3); if (typeof v === "number" || Array.isArray(v) && v.every(x => typeof x === "number")) p.set(Array.isArray(v) ? v.map(x => x === 0 ? .3 : x * .7) : next(v), 0); } catch (e) { console.error("shader property edit: " + e.message); } } await globalThis.__shot("edited"); if (onOff && !wasOn) onOff.set(wasOn, 0); let undone = 0;');
const TIMEOUT = 110000;
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "visual-")), ids = cataloguePluginIds(), rows = [];
  fs.mkdirSync(out, { recursive: true });
  let sink = [], skipped = 0, seen = 0, again = true;
  while (again) { again = false; seen = 0; await run({ profile, enablePlugins: ids }, async page => {
    page.on("pageerror", e => sink.push("PAGEERROR " + e.message.slice(0, 300)));
    page.on("console", m => { if (m.type() === "error" || /shader|WebGL.*(error|INVALID)/i.test(m.text())) sink.push(m.text().slice(0, 500)); });
    const prepare = async () => {
      await page.waitForFunction(list => list.every(id => globalThis.PZ?.zoidium?.getDebugPlugins?.().some(p => p.id === id && p.enabled && p.phase === "enabled")), ids, { timeout: 90000 });
      await selectPreviewQuality(page, "1");
      await page.evaluate(() => {
        const cache = globalThis.ZoidiumFrameCache, pause = ms => new Promise(r => setTimeout(r, ms));
        globalThis.__shot = async label => {
          const v = CM.mainViewport, gl = v.renderer.context; cache.debug.disabled = true; let slow = false;
          for (const frame of [12, 40]) {
            if (slow) break;
            CM.playback.currentFrame = frame;
            await Promise.race([CM.project.sequence.prepare(frame, { sequence: CM.project.sequence }), pause(5000)]);
            let ok = false;
            for (let i = 0; i < 60 && !ok; i++) {
              const t = performance.now(); v.__zoidiumPlayerPlusRenderOnce = true; v.lastFrame = NaN;
              try { v._render(); } finally { v.__zoidiumPlayerPlusRenderOnce = false; }
              gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); if (i) slow = performance.now() - t > 2500;
              ok = v.lastFrame === frame && !PZ.zoidium.temporal.frameSamplerRuntimes?.get(v.compositor)?.previewPending && i >= (slow ? 1 : 2);
              if (!ok) await pause(15);
            }
            v.renderer.setRenderTarget(null);
            const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, bytes = new Uint8ClampedArray(w * h * 4);
            v.__zoidiumPlayerPlusRenderOnce = true; v.lastFrame = NaN; try { v._render(); } finally { v.__zoidiumPlayerPlusRenderOnce = false; }
            v.renderer.setRenderTarget(null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(bytes.buffer));
            const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
            for (let i = 3; i < bytes.length; i += 4) bytes[i] = 255;
            canvas.getContext("2d").putImageData(new ImageData(bytes, w, h), 0, 0);
            (globalThis.__shots = globalThis.__shots || []).push({ label, frame, ok, url: canvas.toDataURL("image/png") });
          }
        };
      });
    };
    await prepare();
    for (const kind of ["effect", "object3d", "material", "layer"]) {
      const list = () => page.evaluate(entryTools.listCatalogueEntries, { kind, filter: process.env.FILTER || "" });
      const entries = await list();
      for (let i = 0; i < entries.length; i++) {
        if (i % shards !== shard || seen++ < skipped) continue;
        skipped++;
        sink = []; const t = Date.now(); let result, timer;
        await page.evaluate(() => { globalThis.__shots = []; });
        try { result = await Promise.race([page.evaluate(`(${source})(${JSON.stringify({ i, kind, mode: "near" })})`), new Promise(r => { timer = setTimeout(() => r({ timeout: true }), TIMEOUT); })]); }
        catch (e) { result = { crash: e.message.slice(0, 600) }; } finally { clearTimeout(timer); }
        const id = `${kind}-${i}`; const row = { id, kind, name: entries[i].name, type: entries[i].type, ms: Date.now() - t, errors: [...new Set(sink)].slice(0, 5), result, shots: [] };
        const shots = await Promise.race([page.evaluate(() => globalThis.__shots).catch(() => []), new Promise(r => setTimeout(() => r([]), 5000))]);
        for (const s of shots) { const file = `${id}-${s.label}-${s.frame}.png`; fs.writeFileSync(path.join(out, file), Buffer.from(s.url.split(",")[1], "base64")); row.shots.push({ file, ok: s.ok }); }
        rows.push(row); fs.writeFileSync(path.join(out, `rows-${shard}.json`), JSON.stringify(rows));
        console.log(id, entries[i].name, row.ms + "ms", shots.length, result.timeout ? "TIMEOUT" : "", result.crash || "", result.skip || "");
        if (result.timeout || result.crash || result.lost) { again = true; return; } // a stuck page: start the editor again
      }
    }
  }).catch(e => { if (!again) throw e; }); }
  fs.rmSync(profile, { recursive: true, force: true });
})().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
