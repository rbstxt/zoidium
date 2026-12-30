"use strict";
require("./editor-e2e.js")(async (page) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");

  async function perfMetrics() {
    const { metrics } = await cdp.send("Performance.getMetrics");
    const out = {};
    for (const m of metrics) out[m.name] = m.value;
    return out;
  }

  // Install rAF + method instrumentation inside the page.
  await page.evaluate(() => {
    const w = window;
    const origRaf = w.requestAnimationFrame.bind(w);
    const origCancel = w.cancelAnimationFrame.bind(w);
    const fnNames = new WeakMap();

    function findPanels() {
      const panels = [];
      const seen = new Set();
      document.querySelectorAll("*").forEach((el) => {
        const p = el.pz_panel;
        if (p && !seen.has(p)) {
          seen.add(p);
          panels.push(p);
        }
      });
      return panels;
    }

    function tagKnown() {
      if (w.CM?.playback?._updateFn) fnNames.set(w.CM.playback._updateFn, "playback");
      for (const p of findPanels()) {
        if (p instanceof w.PZ.ui.viewport) {
          if (p._renderFn) fnNames.set(p._renderFn, "viewport");
          if (p.__zoidiumPlayerPlusOriginalFrame) fnNames.set(p.__zoidiumPlayerPlusOriginalFrame, "viewport.orig");
        } else if (p instanceof w.PZ.ui.timeline) {
          if (p._updateFn) fnNames.set(p._updateFn, "timeline");
        } else if (p instanceof w.PZ.ui.audioMeter) {
          if (p._updateFn) fnNames.set(p._updateFn, "audioMeter");
        } else if (p instanceof w.PZ.ui.edit) {
          if (p._updateFn) fnNames.set(p._updateFn, "edit:" + (p.title || "?"));
        } else if (p instanceof w.PZ.ui.graphEditor) {
          if (p._updateFn) fnNames.set(p._updateFn, "graphEditor");
        } else if (p instanceof w.PZ.ui.playbackDebug) {
          if (p._updateFn) fnNames.set(p._updateFn, "playbackDebug");
        }
      }
    }

    function labelOf(fn) {
      if (fnNames.has(fn)) return fnNames.get(fn);
      tagKnown();
      if (fnNames.has(fn)) return fnNames.get(fn);
      const src = String(fn);
      if (src.includes("timerule") || src.includes("#53c86b")) return "timeline-cache-bar.draw";
      if (src.includes("queryTimeout") || src.includes("publishGpu")) return "render-time.poll";
      if (src.includes("centerPlayButton")) return "player-plus.toolbar";
      return "other:" + (fn.name || src.slice(0, 40).replace(/\s+/g, " "));
    }

    const probe = {
      active: false,
      frames: [],
      cur: null,
      sub: {},
      start() {
        tagKnown();
        this.frames = [];
        this.cur = null;
        this.sub = {};
        this.active = true;
      },
      stop() {
        this.active = false;
        if (this.cur) {
          this.frames.push(this.cur);
          this.cur = null;
        }
        return { frames: this.frames, sub: this.sub };
      },
      recordSub(name, ms) {
        if (!this.active) return;
        let s = this.sub[name];
        if (!s) s = this.sub[name] = { count: 0, sum: 0, max: 0 };
        s.count += 1;
        s.sum += ms;
        if (ms > s.max) s.max = ms;
      },
    };
    w.__probe = probe;

    // Instrument sub-methods for cost breakdown.
    function wrapProto(proto, method, label) {
      if (!proto || typeof proto[method] !== "function") return;
      const orig = proto[method];
      proto[method] = function () {
        if (!probe.active) return orig.apply(this, arguments);
        const t0 = performance.now();
        try { return orig.apply(this, arguments); }
        finally { probe.recordSub(label, performance.now() - t0); }
      };
    }

    wrapProto(w.PZ.ui.widget2d.prototype, "update", "widget2d.update");
    wrapProto(w.PZ.ui.widget3d.prototype, "update", "widget3d.update");
    wrapProto(w.PZ.ui.viewport.prototype, "_render", "viewport._render");
    wrapProto(w.PZ.compositor.prototype, "renderSequence", "compositor.renderSequence");
    wrapProto(w.PZ.ui.timeline.keyframes.prototype, "update", "timeline.keyframes.update");
    wrapProto(w.PZ.ui.timeline.tracks.prototype, "update", "timeline.tracks.update");
    wrapProto(w.PZ.ui.waveform.prototype, "render", "waveform.render");
    wrapProto(w.PZ.ui.edit.prototype, "updatePropertyList", "edit.updatePropertyList");

    const gl = w.CM?.mainViewport?.renderer?.context;
    if (gl) {
      const origGetError = gl.getError.bind(gl);
      gl.getError = function () {
        if (!probe.active) return origGetError();
        const t0 = performance.now();
        try { return origGetError(); }
        finally { probe.recordSub("gl.getError", performance.now() - t0); }
      };
      const origCopy = gl.copyTexSubImage2D.bind(gl);
      gl.copyTexSubImage2D = function () {
        if (!probe.active) return origCopy.apply(this, arguments);
        const t0 = performance.now();
        try { return origCopy.apply(this, arguments); }
        finally { probe.recordSub("gl.copyTexSubImage2D", performance.now() - t0); }
      };
    }

    const activeIds = new Map();
    w.requestAnimationFrame = function (fn) {
      const wrapped = function (ts) {
        if (!probe.active) return fn(ts);
        if (!probe.cur || Math.abs(probe.cur.ts - ts) > 0.001) {
          if (probe.cur) probe.frames.push(probe.cur);
          probe.cur = {
            ts,
            headStart: w.CM.playback.currentFrame,
            headEnd: w.CM.playback.currentFrame,
            lastFrameStart: w.CM.mainViewport.lastFrame,
            lastFrameEnd: w.CM.mainViewport.lastFrame,
            calls: [],
          };
        }
        const name = labelOf(fn);
        const vp = w.CM.mainViewport;
        const rendersBefore = w.ZoidiumFramePacing?.stats?.renders ?? 0;
        const skipsBefore = w.ZoidiumFramePacing?.stats?.skippedRenders ?? 0;
        const headBefore = w.CM.playback.currentFrame;
        const lastBefore = vp.lastFrame;
        const t0 = performance.now();
        try {
          return fn(ts);
        } finally {
          const dt = performance.now() - t0;
          const rendersAfter = w.ZoidiumFramePacing?.stats?.renders ?? 0;
          const skipsAfter = w.ZoidiumFramePacing?.stats?.skippedRenders ?? 0;
          const headAfter = w.CM.playback.currentFrame;
          const lastAfter = vp.lastFrame;
          probe.cur.headEnd = headAfter;
          probe.cur.lastFrameEnd = lastAfter;
          probe.cur.calls.push({
            name,
            dt,
            headBefore,
            headAfter,
            lastBefore,
            lastAfter,
            drew: rendersAfter - rendersBefore,
            skipped: skipsAfter - skipsBefore,
          });
        }
      };
      const id = origRaf(wrapped);
      activeIds.set(id, fn);
      return id;
    };
    w.cancelAnimationFrame = function (id) {
      activeIds.delete(id);
      return origCancel(id);
    };
  });

  async function buildProject(fps, seconds) {
    return page.evaluate(async ({ fps, seconds }) => {
      const frames = fps * seconds;
      const sampleRate = 44100;
      const channels = 2;
      const numSamples = sampleRate * seconds;
      const dataSize = numSamples * channels * 2;
      const buf = new ArrayBuffer(44 + dataSize);
      const view = new DataView(buf);
      function writeStr(off, s) { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); }
      writeStr(0, "RIFF");
      view.setUint32(4, 36 + dataSize, true);
      writeStr(8, "WAVE");
      writeStr(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, channels, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * channels * 2, true);
      view.setUint16(32, channels * 2, true);
      view.setUint16(34, 16, true);
      writeStr(36, "data");
      view.setUint32(40, dataSize, true);
      for (let i = 0; i < numSamples; i++) {
        const s = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 6000);
        const off = 44 + i * 4;
        view.setInt16(off, s, true);
        view.setInt16(off + 2, s, true);
      }
      const wavFile = new File([buf], "tone.wav", { type: "audio/wav" });

      const proj = {
        sequence: {
          properties: { resolution: [1920, 1080], rate: fps },
          length: frames,
          videoTracks: [{
            type: 0,
            clips: [{
              type: 0,
              start: 0,
              length: frames,
              offset: 0,
              relativeRate: 1,
              media: null,
              link: null,
              properties: { name: "Composite" },
              object: { type: 2, objects: [], effects: [] },
            }],
          }],
          audioTracks: [{ type: 1, clips: [] }],
        },
        assets: [],
        media: [],
      };
      CM.init(proj);
      CM.mainViewport.edit = false;
      const asset = await CM.project.assets.createFromFile(PZ.asset.type.AV, wavFile);
      asset.length = seconds;

      // Find timeline panel to add audio clip through normal path (creates waveform & schedule).
      let timeline = null;
      document.querySelectorAll("*").forEach((el) => {
        if (el.pz_panel instanceof PZ.ui.timeline) timeline = el.pz_panel;
      });
      timeline.tracks.createClip({
        address: [2, 0, 0],
        data: {
          type: 1,
          start: 0,
          length: frames,
          offset: 0,
          properties: { name: "tone.wav", media: asset.key },
        },
      });

      // Wait for audio element readiness and waveform analysis.
      const sched = CM.sequence.audioSchedules[0];
      if (sched?.el) {
        await new Promise((res) => {
          if (sched.el.readyState >= 3) return res();
          sched.el.addEventListener("canplaythrough", res, { once: true });
          setTimeout(res, 5000);
        });
      }
      if (timeline.tracks.waveform?.analyzeLoading) {
        await timeline.tracks.waveform.analyzeLoading;
      }
      // Enable Player+ FPS meter via localStorage + toolbar if not already on.
      const meterOn = localStorage.getItem("zoidium.player-plus.fps-meter") === "true";
      if (!meterOn) {
        const qualityBtn = document.querySelector(".zoidium-player-plus-quality");
        if (qualityBtn) {
          qualityBtn.click();
          const labels = Array.from(document.querySelectorAll("label, button, div, span"));
          const fpsItem = labels.find((el) => /fps/i.test(el.textContent || "") && el.querySelector?.("input[type=checkbox]"));
          if (fpsItem) fpsItem.querySelector("input[type=checkbox]").click();
          qualityBtn.click();
        }
      }
      return {
        fps: CM.playback.frameRate,
        totalFrames: CM.playback.totalFrames,
        audioSchedules: CM.sequence.audioSchedules.length,
        audioReadyState: sched?.el?.readyState,
        waveformPoints: timeline.tracks.waveform?.bufferCache?.get(asset)?.maxBuf?.length || 0,
        editMode: CM.mainViewport.edit,
        renderMode: CM.mainViewport.renderMode,
      };
    }, { fps, seconds });
  }

  function analyze(label, durationMs, data, mBefore, mAfter, extra) {
    const { frames, sub } = data;
    const perCb = {};
    const orderCounts = {};
    let totalScript = 0;
    let movedFrames = 0;
    let missedMovedFrames = 0;
    const missReasons = {};
    const uniqueDrawn = new Set();
    const uniqueHeads = new Set();
    let prevHeadEnd = frames.length ? frames[0].headStart : 0;
    let staleDraws = 0;
    let drawCalls = 0;
    let skipCalls = 0;

    for (const f of frames) {
      const order = f.calls.map((c) => c.name).join(" -> ");
      orderCounts[order] = (orderCounts[order] || 0) + 1;
      let frameScript = 0;
      let vpCall = null;
      let pbIdx = -1;
      let vpIdx = -1;
      f.calls.forEach((c, idx) => {
        frameScript += c.dt;
        if (!perCb[c.name]) perCb[c.name] = { count: 0, sum: 0, max: 0, dts: [] };
        perCb[c.name].count += 1;
        perCb[c.name].sum += c.dt;
        if (c.dt > perCb[c.name].max) perCb[c.name].max = c.dt;
        perCb[c.name].dts.push(c.dt);
        if (c.name === "viewport") { vpCall = c; vpIdx = idx; }
        if (c.name === "playback") pbIdx = idx;
      });
      totalScript += frameScript;
      uniqueHeads.add(f.headEnd);
      if (vpCall) {
        drawCalls += vpCall.drew;
        skipCalls += vpCall.skipped;
        if (vpCall.drew > 0) {
          uniqueDrawn.add(vpCall.lastAfter);
          if (vpCall.lastAfter !== f.headEnd) staleDraws += 1;
        }
      }
      const headMoved = f.headEnd !== prevHeadEnd;
      if (headMoved) {
        movedFrames += 1;
        const drewNewest = vpCall && vpCall.drew > 0 && vpCall.lastAfter === f.headEnd;
        if (!drewNewest) {
          missedMovedFrames += 1;
          let reason = "other";
          if (!vpCall) reason = "no_viewport_tick";
          else if (vpIdx < pbIdx) reason = vpCall.drew > 0 ? "order_drew_old" : "order_skipped_old";
          else if (vpCall.skipped > 0) reason = "pacing_skipped";
          else if (vpCall.drew === 0) reason = "no_draw";
          else reason = "lastFrame_mismatch";
          missReasons[reason] = (missReasons[reason] || 0) + 1;
        }
      }
      prevHeadEnd = f.headEnd;
    }

    const sec = durationMs / 1000;
    const cbSummary = {};
    for (const [k, v] of Object.entries(perCb)) {
      v.dts.sort((a, b) => a - b);
      const p50 = v.dts[Math.floor(v.dts.length * 0.5)] || 0;
      const p95 = v.dts[Math.floor(v.dts.length * 0.95)] || 0;
      cbSummary[k] = {
        n: v.count,
        mean: +(v.sum / v.count).toFixed(3),
        p50: +p50.toFixed(3),
        p95: +p95.toFixed(3),
        max: +v.max.toFixed(3),
        sum: +v.sum.toFixed(1),
      };
    }
    const subSummary = {};
    for (const [k, v] of Object.entries(sub)) {
      subSummary[k] = { n: v.count, mean: +(v.sum / v.count).toFixed(3), max: +v.max.toFixed(3), sum: +v.sum.toFixed(1) };
    }
    const topOrders = Object.entries(orderCounts).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const cdpDelta = {};
    for (const k of ["LayoutCount", "LayoutDuration", "RecalcStyleCount", "RecalcStyleDuration", "ScriptDuration", "TaskDuration"]) {
      if (mBefore[k] != null && mAfter[k] != null) {
        cdpDelta[k] = k.endsWith("Duration") ? +((mAfter[k] - mBefore[k]) * 1000).toFixed(1) : mAfter[k] - mBefore[k];
      }
    }
    console.log("\n=== " + label + " ===");
    console.log(JSON.stringify({
      displayFrames: frames.length,
      rafHz: +(frames.length / sec).toFixed(2),
      displayedFps: +(uniqueDrawn.size / sec).toFixed(2),
      playheadUniqueFps: +(uniqueHeads.size / sec).toFixed(2),
      drawCalls,
      skipCalls,
      movedFrames,
      missedMovedFrames,
      staleDraws,
      missReasons,
      scriptMsPerFrame: +(totalScript / Math.max(1, frames.length)).toFixed(3),
      topOrders,
      callbacks: cbSummary,
      sub: subSummary,
      cdpDelta,
      extra,
    }, null, 2));
  }

  async function measureWindow(label, ms, playing) {
    if (playing) {
      await page.evaluate(() => {
        CM.playback.speed = 0;
        CM.playback.currentFrame = 0;
      });
      await page.waitForTimeout(200);
    }
    const beforeCache = await page.evaluate(() => {
      const d = ZoidiumFrameCache.debug;
      return { hits: d.hits, misses: d.misses, stores: d.stores, checks: d.captureChecks };
    });
    const mBefore = await perfMetrics();
    const tStart = Date.now();
    await page.evaluate((play) => {
      if (play) CM.playback.speed = 1;
      window.__probe.start();
    }, playing);
    await page.waitForTimeout(ms);
    const data = await page.evaluate(() => {
      const res = window.__probe.stop();
      const meterEl = document.querySelector(".zoidium-fps-meter");
      const meterText = meterEl ? meterEl.textContent : null;
      const head = CM.playback.currentFrame;
      const audioTime = CM.sequence.audioSchedules[0]?.el?.currentTime ?? null;
      const syncActive = !!CM.playback.syncSchedule;
      CM.playback.speed = 0;
      return { res, meterText, head, audioTime, syncActive };
    });
    const elapsed = Date.now() - tStart;
    const mAfter = await perfMetrics();
    const afterCache = await page.evaluate(() => {
      const d = ZoidiumFrameCache.debug;
      return { hits: d.hits, misses: d.misses, stores: d.stores, checks: d.captureChecks };
    });
    analyze(label, elapsed, data.res, mBefore, mAfter, {
      meterText: data.meterText,
      endHead: data.head,
      audioTime: data.audioTime != null ? +data.audioTime.toFixed(3) : null,
      syncActive: data.syncActive,
      cacheDelta: {
        hits: afterCache.hits - beforeCache.hits,
        misses: afterCache.misses - beforeCache.misses,
        stores: afterCache.stores - beforeCache.stores,
        checks: afterCache.checks - beforeCache.checks,
      },
    });
  }

  // 30 fps project
  const info30 = await buildProject(30, 10);
  console.log("PROJECT_30:", JSON.stringify(info30));
  await page.waitForTimeout(1800); // let editSignals hot window settle
  await measureWindow("30fps PAUSED", 2000, false);

  await page.evaluate(() => ZoidiumFrameCache.clear());
  await page.waitForTimeout(200);
  await measureWindow("30fps PLAY pass1 (cache cold)", 4000, true);
  await page.waitForTimeout(500);
  await measureWindow("30fps PLAY pass2 (cache warm)", 4000, true);

  // 60 fps project
  const info60 = await buildProject(60, 10);
  console.log("PROJECT_60:", JSON.stringify(info60));
  await page.evaluate(() => ZoidiumFrameCache.clear());
  await page.waitForTimeout(1800);
  await measureWindow("60fps PLAY pass1 (cache cold)", 4000, true);
  await page.waitForTimeout(500);
  await measureWindow("60fps PLAY pass2 (cache warm)", 4000, true);
});
