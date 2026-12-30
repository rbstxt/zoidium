"use strict";

require("./editor-e2e.js")(async (page) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 200 });

  await page.evaluate(() => {
    const v = CM.mainViewport;
    if (v.animFrameReq) cancelAnimationFrame(v.animFrameReq);
    v.animFrameReq = null;
    if (globalThis.ZoidiumFrameCache?.debug) globalThis.ZoidiumFrameCache.debug.disabled = true;

    const repeatStr = (n) => {
      const base = "THEQUICKBROWNFOXJUMPSOVERTHELAZYDOG0123456789";
      let out = "";
      while (out.length < n) out += base;
      return out.slice(0, n);
    };

    const setKeyframes = (prop, kfs) => {
      if (prop.objects) {
        for (let axis = 0; axis < prop.objects.length; axis += 1) {
          const track = prop.objects[axis];
          track.animated = true;
          track.keyframes.length = 0;
          for (const [frame, val] of kfs) {
            track.keyframes.push(new PZ.keyframe(val[axis], frame, 1));
          }
        }
        return;
      }
      prop.animated = true;
      prop.keyframes.length = 0;
      for (const [frame, val] of kfs) {
        prop.keyframes.push(new PZ.keyframe(val, frame, 1));
      }
    };

    const findRow = (section, key) => {
      for (let i = 0; i < section.objects.length; i += 1) {
        if (section.objects[i]?.definition?.effectorKey === key) return section.objects[i];
      }
      return null;
    };

    const addSection = (container, name) => {
      const defs = PZ.ui.objectTypes.get(container.customProperties.type) || [];
      const entry = defs.find((d) => d.name === name);
      if (!entry) throw new Error("Missing section def: " + name);
      const sec = PZ.property.create(entry.type);
      container.customProperties.push(sec);
      sec.load();
      return sec;
    };

    const addPlainBox = (container, idx, total) => {
      const sec = addSection(container, "Plain");
      findRow(sec, "plainField").set(2, 0); // Box field
      const span = 180;
      const startX = -span + (idx / Math.max(1, total)) * 80;
      const endX = span - ((total - 1 - idx) / Math.max(1, total)) * 80;
      setKeyframes(findRow(sec, "plainFieldPosition"), [
        [0, [startX, 0, 0]],
        [30, [(startX + endX) * 0.5, (idx % 3 - 1) * 15, 0]],
        [60, [endX, 0, 0]],
      ]);
      setKeyframes(findRow(sec, "plainFieldScale"), [
        [0, [70 + (idx % 4) * 20, 80, 80]],
        [60, [110 + (idx % 3) * 20, 80, 80]],
      ]);
      setKeyframes(findRow(sec, "plainPosition"), [
        [0, [0, 12 + idx * 2, 0]],
        [60, [0, -10 - idx, 5]],
      ]);
      setKeyframes(findRow(sec, "plainRotation"), [
        [0, [0, 0, 0.25]],
        [60, [0.15, 0.2, -0.25]],
      ]);
      if (idx % 5 === 4) {
        // Strength animated from 0 to 0 on early frames to test zero-strength sections too.
        setKeyframes(findRow(sec, "plainStrength"), [
          [0, 0],
          [20, 0],
          [40, 100],
          [60, 100],
        ]);
      }
      return sec;
    };

    globalThis.__setupScene = async (spec) => {
      const project = new PZ.project();
      project.load({
        assets: {},
        media: [],
        sequence: {
          properties: { resolution: [640, 360], rate: 30 },
          length: 120,
          videoTracks: [{
            type: 0,
            clips: [{
              start: 0,
              length: 120,
              properties: {},
              object: {
                type: 4,
                properties: {},
                effects: [],
                objects: [
                  { type: 6, objectType: 1 },
                  { type: 3, objectType: 2, properties: {} },
                ],
              },
            }],
          }],
          audioTracks: [],
          clipLinks: { links: {}, seed: 0 },
        },
      });
      CM.project = project;
      await project._zoidiumPluginActivationPending;
      const layer = CM.project.sequence.videoTracks[0].clips[0].object;

      const objTypes = PZ.ui.objectTypes.get(PZ.object3d) || [];
      const findObjType = (typeStr) => {
        for (const e of objTypes) {
          if (e.type === typeStr) return e;
          if (e.list) {
            for (const sub of e.list) if (sub.type === typeStr) return sub;
          }
        }
        return null;
      };

      const createObj = (typeStr) => {
        const entry = findObjType(typeStr);
        if (!entry) throw new Error("Missing object type: " + typeStr);
        return PZ.object3d.create(entry.type);
      };

      const container = createObj("zoidium:expresstext-plus/expresstext");
      layer.objects.push(container);
      container.load({ objects: [], properties: {} });
      container.expressProperties.lettersMode.set(spec.across ? 1 : 0, 0);

      for (let i = 0; i < spec.plains; i += 1) {
        addPlainBox(container, i, spec.plains);
      }
      if (spec.delayMode != null) {
        const delay = addSection(container, "Delay");
        findRow(delay, "delayMode").set(spec.delayMode, 0);
        findRow(delay, "delayStrength").set(75, 0);
      }
      if (spec.voronoi) {
        const vor = addSection(container, "Voronoi");
        findRow(vor, "voronoiChunks").set(spec.voronoi, 0);
        findRow(vor, "voronoiField").set(2, 0);
        setKeyframes(findRow(vor, "voronoiFieldPosition"), [
          [0, [-120, 0, 0]],
          [60, [120, 0, 0]],
        ]);
        findRow(vor, "voronoiExplode").set(25, 0);
        findRow(vor, "voronoiSpin").set([0.8, 0.5, 0.3], 0);
      }

      const texts = [];
      let parent = container;
      if (spec.withTextPlus) {
        const tp = createObj("zoidium:text-plus/text-plus");
        container.objects.push(tp);
        tp.load({ objects: [], properties: {}, characterProperties: {} });
        setKeyframes(tp.characterProperties.charPosition, [
          [0, [0, 0, 0]],
          [60, [0, 15, 0]],
        ]);
        tp.characterProperties.delayPerCharacter.set(1, 0);
        parent = tp;
      }

      const counts = Array.isArray(spec.letters) ? spec.letters : [spec.letters];
      for (let ti = 0; ti < counts.length; ti += 1) {
        const t = new PZ.object3d.text();
        parent.objects.push(t);
        t.load({
          properties: {
            text: repeatStr(counts[ti]),
            size: [14, 2],
            position: [0, ti * 26 - (counts.length - 1) * 13, 0],
          },
        });
        texts.push(t);
      }

      await CM.project.sequence.prepare(0, { sequence: CM.project.sequence });
      for (const t of texts) {
        t.update(0);
        if (t.font?.loading3d) await t.font.loading3d;
        t.update(0);
      }

      // Wrap layer.update to measure pure JS scene update time during _render.
      const origUpdate = layer.update.bind(layer);
      let lastUpdateMs = 0;
      layer.update = function (f) {
        const t0 = performance.now();
        const r = origUpdate(f);
        lastUpdateMs += performance.now() - t0;
        return r;
      };

      globalThis.__runFrames = (frames) => {
        const v = CM.mainViewport;
        const drawTimes = [];
        const updateTimes = [];
        for (const f of frames) {
          lastUpdateMs = 0;
          CM.playback.currentFrame = f;
          v.__zoidiumPlayerPlusRenderOnce = true;
          v.lastFrame = NaN;
          const t0 = performance.now();
          try { v._render(); } finally { v.__zoidiumPlayerPlusRenderOnce = false; }
          drawTimes.push(performance.now() - t0);
          updateTimes.push(lastUpdateMs);
        }
        const stats = (arr) => {
          const s = arr.slice().sort((a, b) => a - b);
          const med = s[Math.floor(s.length / 2)];
          const p95 = s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
          const mean = s.reduce((a, b) => a + b, 0) / s.length;
          return { med: +med.toFixed(2), p95: +p95.toFixed(2), mean: +mean.toFixed(2) };
        };
        return { draw: stats(drawTimes), update: stats(updateTimes) };
      };

      // Warmup 3 frames
      globalThis.__runFrames([0, 1, 2]);
      return {
        textCount: texts.length,
        splitEntries: texts.map((t) => {
          const et = t.threeObj?.parent?.children?.find((c) => c.name === "ExpressText letters");
          const tp = t.threeObj?.children?.find((c) => c.name === "Text+ characters");
          return { etChildren: et?.children?.length || 0, tpChildren: tp?.children?.length || 0 };
        }),
      };
    };
  });

  const scenarios = [
    { name: "30ch_1plain", letters: 30, plains: 1 },
    { name: "30ch_5plain", letters: 30, plains: 5 },
    { name: "30ch_15plain", letters: 30, plains: 15 },
    { name: "120ch_5plain", letters: 120, plains: 5 },
    { name: "120ch_15plain", letters: 120, plains: 15, profile: true },
    { name: "30ch_5plain_delayBlend", letters: 30, plains: 5, delayMode: 1 },
    { name: "120ch_5plain_delayEven", letters: 120, plains: 5, delayMode: 0, profile: true },
    { name: "30ch_5plain_voronoi8", letters: 30, plains: 5, voronoi: 8, profile: true },
    { name: "2x30ch_across_5plain_delay", letters: [30, 30], plains: 5, delayMode: 1, across: true, profile: true },
    { name: "2x60ch_pertext_5plain", letters: [60, 60], plains: 5, across: false },
    { name: "30ch_5plain_textplus", letters: 30, plains: 5, withTextPlus: true, profile: true },
    { name: "120ch_15plain_repeat", letters: 120, plains: 15, repeatFrame: 25 },
  ];

  const summarizeProfile = (profile) => {
    const nodes = new Map();
    for (const n of profile.nodes) nodes.set(n.id, n);
    const selfUs = new Map();
    let totalUs = 0;
    const samples = profile.samples || [];
    const deltas = profile.timeDeltas || [];
    for (let i = 0; i < samples.length; i += 1) {
      const dt = deltas[i] || 0;
      totalUs += dt;
      const node = nodes.get(samples[i]);
      if (!node) continue;
      const cf = node.callFrame;
      const url = (cf.url || "").replace(/^https?:\/\/[^/]+/, "");
      const key = `${cf.functionName || "(anon)"} @ ${url}:${cf.lineNumber + 1}`;
      selfUs.set(key, (selfUs.get(key) || 0) + dt);
    }
    return {
      totalMs: +(totalUs / 1000).toFixed(1),
      top: [...selfUs.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15)
        .map(([fn, us]) => ({
          fn,
          selfMs: +(us / 1000).toFixed(2),
          pct: +((us / Math.max(1, totalUs)) * 100).toFixed(1),
        })),
    };
  };

  for (const sc of scenarios) {
    const info = await page.evaluate((s) => globalThis.__setupScene(s), sc);
    const frames = sc.repeatFrame != null
      ? Array.from({ length: 30 }, () => sc.repeatFrame)
      : Array.from({ length: 40 }, (_, i) => i + 3);
    if (sc.profile) await cdp.send("Profiler.start");
    const res = await page.evaluate((f) => globalThis.__runFrames(f), frames);
    let prof = null;
    if (sc.profile) {
      const { profile } = await cdp.send("Profiler.stop");
      prof = summarizeProfile(profile);
    }
    console.log(
      `BENCH ${sc.name.padEnd(28)} draw_med=${res.draw.med}ms draw_p95=${res.draw.p95}ms | upd_med=${res.update.med}ms upd_p95=${res.update.p95}ms | split=${JSON.stringify(info.splitEntries)}`
    );
    if (prof) {
      console.log(`  PROFILE ${sc.name} total=${prof.totalMs}ms:`);
      for (const row of prof.top) {
        console.log(`    ${String(row.selfMs).padStart(7)}ms (${String(row.pct).padStart(4)}%)  ${row.fn}`);
      }
    }
  }
});
