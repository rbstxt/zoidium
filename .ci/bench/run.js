// REPO=<worktree> node run.js <sheet.jpg> [scene regexp] [quality 0-3] engine...
// Q levels: detail = W / (4 << quality). BOTH=1 gives the next frame too, VIEW=1/2 shows the motion or the confidence, AMOUNT, SIZE=1280x720, CROP=x,y,w,h, FLOW=1
// engine: "work" (files on disk; "work=<dir>" and "gt=<dir>" read a copy of the folder), a git ref with flow.js, "old:<ref>" (CPU engine before 343), "gt" (work with the true motion)
const browser = require("./browser.js"), fs = require("fs"), cp = require("child_process"), path = require("path");
const [sheet, filter = ".", quality = "1", ...refs] = process.argv.slice(2);
const dir = "plugins/native-fx/smart-motion-blur", lite = "plugins/smart-motion-blur-lite";
const git = (...a) => cp.execFileSync("git", a, { cwd: browser.ROOT, encoding: "utf8", maxBuffer: 1e8 });
const modules = { "scenes.js": fs.readFileSync(path.join(__dirname, "scenes.js"), "utf8") };
const versions = refs.map((ref, i) => {
  if (ref.startsWith("old:")) { const r = ref.slice(4); for (const f of ["estimator.js", "fast-filter.js", "fast-score.js"]) modules[`v${i}/${f}`] = git("show", `${r}:${lite}/${f}`); return { ref: "old", old: git("show", `${r}:${lite}/shaders/reconstruct.glsl`) }; }
  const [kind, folder = path.join(browser.ROOT, dir)] = ref.split("="), disk = kind === "work" || kind === "gt", names = disk ? fs.readdirSync(folder) : git("ls-tree", "--name-only", ref, dir + "/").trim().split("\n").map(f => path.basename(f));
  const files = Object.fromEntries(names.map(f => [f, disk ? fs.readFileSync(path.join(folder, f), "utf8") : git("show", `${ref}:${dir}/${f}`)]));
  // A folder with an estimator.js holds the CPU engine (reconstruct.glsl next to it).
  if (files["estimator.js"]) { for (const f of ["estimator.js", "fast-filter.js", "fast-score.js"]) modules[`v${i}/${f}`] = files[f]; return { ref: path.basename(folder), old: files["reconstruct.glsl"] }; }
  // The bench reads the field and can put the true motion in its place.
  const hooked = t => disk ? t.replace("view = 0 })", "view = 0, truth })").replace("uField = solve(", "uField = truth || solve(").replace("dispose: gl.dispose }", "dispose: gl.dispose, field: () => own.field.texture }").replaceAll("passes.push(result);", "passes.push(result); result.label = name;").replace("renderPass.render(renderer, output, null, true);", "for (let n = (window.REPEAT || {})[renderPass.label] || 1; n--;) { renderPass.render(renderer, output, null, true); if (n) window.REPEAT.other(); }") : t;
  for (const [f, t] of Object.entries(files)) if (f.endsWith(".js")) modules[`v${i}/${f}`] = hooked(t);
  return { ref: ref.includes("=") ? path.basename(folder) : ref, files, gt: kind === "gt" };
});
browser(async ({ mode, shard, shards, versions, filter, profile, quality, crop, amount, flowView, both, VIEW, size }) => {
  const [W, H] = size, out = [];
  const canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true }), gl = renderer.context;
  ["OES_texture_float", "OES_texture_half_float", "OES_texture_float_linear", "OES_texture_half_float_linear", "WEBGL_color_buffer_float", "EXT_color_buffer_half_float"].forEach(e => gl.getExtension(e));
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  THREE.ShaderPass = function (material) { this.material = material; this.uniforms = material.uniforms; const s = new THREE.Scene(), q = this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material); q.frustumCulled = false; s.add(q); this.render = (r, o) => r.render(s, quadCam, o, false); };
  const api = { createRenderTarget: (T, w, h, o) => new T.WebGLRenderTarget(w, h, o), disposeTarget: t => t.dispose(), disposePass: () => {} };
  const RT = (type, w = W, h = H) => new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, type, depthBuffer: true });
  const scenes = load("scenes.js")(W, H);
  const V = "varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}";
  const simple = (fragmentShader, uniforms, extra) => new THREE.ShaderPass(new THREE.ShaderMaterial({ uniforms, vertexShader: V, fragmentShader, depthTest: false, blending: THREE.NoBlending, ...extra }));
  const add = simple("uniform sampler2D t;varying vec2 v;void main(){gl_FragColor=texture2D(t,v)/64.;}", { t: { value: null } }, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor });
  const copy = simple("uniform sampler2D t;uniform float g,s;varying vec2 v;float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233))+s)*43758.5453);}void main(){vec4 c=texture2D(t,v);gl_FragColor=vec4(c.rgb+g*(h(gl_FragCoord.xy)-.5)*c.a,c.a);}", { t: { value: null }, g: { value: 0 }, s: { value: 0 } });
  const acc = RT(THREE.FloatType), B = THREE.UnsignedByteType, tmp = RT(B), cur = RT(B), prev = RT(B), next = RT(B), res = RT(B), truth = RT(B), ss = RT(B, W * 2, H * 2), motion = RT(THREE.FloatType); motion.texture.minFilter = motion.texture.magFilter = THREE.NearestFilter;
  const shot = (sc, t, target, seed) => { sc.set(t); sc.cam.updateMatrixWorld(); sc.s.updateMatrixWorld(); renderer.setClearColor(0, sc.clear === 0 ? 0 : 1); renderer.render(sc.s, sc.cam, ss, true); copy.uniforms.t.value = ss.texture; copy.uniforms.g.value = seed === undefined ? 0 : sc.grain || 0; copy.uniforms.s.value = seed || 0; copy.render(renderer, target); };
  // True motion to the previous frame, as a fraction of the frame.
  const motionMaterial = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { now: { value: new THREE.Matrix4() }, then: { value: new THREE.Matrix4() } }, vertexShader: "uniform mat4 now,then;varying vec4 a,b;void main(){a=now*vec4(position,1.);b=then*vec4(position,1.);gl_Position=a;}", fragmentShader: "varying vec4 a,b;void main(){gl_FragColor=vec4((b.xy/b.w-a.xy/a.w)*.5,0.,1.);}" });
  const shootMotion = sc => { const meshes = [], mvp = () => { sc.cam.updateMatrixWorld(); sc.s.updateMatrixWorld(); const vp = new THREE.Matrix4().multiplyMatrices(sc.cam.projectionMatrix, new THREE.Matrix4().getInverse(sc.cam.matrixWorld)); return meshes.map(m => new THREE.Matrix4().multiplyMatrices(vp, m.matrixWorld)); };
    sc.s.traverse(o => { if (o.isMesh) meshes.push(o); }); sc.set(-1); const then = mvp(); sc.set(0); const now = mvp(), saved = meshes.map(m => m.material);
    meshes.forEach((m, i) => { const k = motionMaterial.clone(); k.uniforms.now.value = now[i]; k.uniforms.then.value = then[i]; m.material = k; }); renderer.setClearColor(0, 0); renderer.render(sc.s, sc.cam, motion, true); meshes.forEach((m, i) => { m.material = saved[i]; }); };
  const pixels = (target, F) => { const p = F ? new Float32Array(4 * W * H) : new Uint8Array(4 * W * H); renderer.readRenderTargetPixels(target, 0, 0, W, H, p); return p; };
  const psnr = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; if (i % 4 !== 3) s += d * d; } return +(10 * Math.log10(65025 / Math.max(1e-6, s / (a.length * .75)))).toFixed(2); };
  // Mean of the worst 1 % of 16x16 blocks (RMS error): this is what looks broken.
  const worst = (a, b) => { const e = []; for (let y = 0; y + 16 <= H; y += 16) for (let x = 0; x + 16 <= W; x += 16) { let s = 0; for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) { const k = 4 * ((y + j) * W + x + i); for (let c = 0; c < 3; c++) { const d = a[k + c] - b[k + c]; s += d * d; } } e.push(Math.sqrt(s / 768)); } e.sort((p, q) => q - p); const n = Math.ceil(e.length * .01); return +(e.slice(0, n).reduce((p, q) => p + q) / n).toFixed(1); };
  // Average end point error of the motion in pixels, where the scene shows something.
  const epe = (f, g) => { let s = 0, n = 0; for (let i = 0; i < f.length; i += 4) if (g[i + 3] > 0) { s += Math.min(60, Math.hypot((f[i] - g[i]) * W, (f[i + 1] - g[i + 1]) * H)); n++; } return +(s / n).toFixed(2); };
  const engines = versions.map((v, i) => {
    if (!v.old) { const flow = load(`v${i}/flow.js`).create(THREE, api, (_t, p) => v.files[p.split("/").pop()]); return Object.assign((view, target) => flow.render(renderer, target, cur, [{ frame: -1, texture: prev.texture, target: prev }, ...both ? [{ frame: 1, texture: next.texture, target: next }] : []], 0, { scale: [1, 1], amount, smoothing: 1.25, limit: .49, detail: W / (4 << quality), view, truth: v.gt ? motion.texture : null }), { flow }); }
    const w = Math.floor(W / [1, 8, 16, 32][quality]), h = Math.floor(H / [1, 8, 16, 32][quality]), a = RT(B, w, h), est = load(`v${i}/estimator.js`)[quality ? "createSmoothEstimator" : "createEstimator"]();
    const rec = simple("varying vec2 vUv;" + v.old.replace(/precision highp float;|varying vec2 vUv;/g, ""), { tCurrent: { value: null }, tFlow: { value: null }, uvScale: { value: new THREE.Vector2(1, 1) }, resolution: { value: new THREE.Vector2(W, H) }, levelSize: { value: new THREE.Vector2() }, strength: { value: amount } }, { vertexShader: V.replace("v;", "vUv;").replace("v=", "vUv=") });
    const get = src => { copy.uniforms.t.value = src.texture; copy.uniforms.g.value = 0; copy.render(renderer, a); const p = new Uint8Array(4 * w * h); renderer.readRenderTargetPixels(a, 0, 0, w, h, p); return p; };
    return (view, target) => { if (view) return; const f = est.estimate(get(cur), get(prev), w, h, .7, W, H); if (w !== W) for (let k = 0; k < f.data.length; k += 4) { f.data[k] *= (W - 1) / (w - 1); f.data[k + 1] *= (H - 1) / (h - 1); }
      const t = new THREE.DataTexture(f.data, f.width, f.height, THREE.RGBAFormat, THREE.FloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; rec.uniforms.tCurrent.value = cur.texture; rec.uniforms.tFlow.value = t; rec.uniforms.levelSize.value.set(f.width, f.height); rec.render(renderer, target); t.dispose(); };
  });
  const names = mode === "time" ? [] : Object.keys(scenes).filter(n => new RegExp(filter).test(n)).filter((_n, i) => i % shards === shard), cols = 2 + versions.length, tw = crop ? crop[2] : 640, th = crop ? crop[3] : 360;
  const sheet = document.createElement("canvas"); sheet.width = cols * tw; sheet.height = Math.max(1, names.length) * th; const ctx = sheet.getContext("2d"); ctx.font = "18px sans-serif";
  const small = document.createElement("canvas"); small.width = W; small.height = H; const sctx = small.getContext("2d");
  const paint = (p, c, r, label) => { const d = sctx.createImageData(W, H); for (let y = 0; y < H; y++) d.data.set(p.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4); for (let i = 3; i < d.data.length; i += 4) d.data[i] = 255; sctx.putImageData(d, 0, 0); if (crop) ctx.drawImage(small, ...crop, c * tw, r * th, tw, th); else ctx.drawImage(small, c * tw, r * th, tw, th); ctx.fillStyle = "#ff0"; ctx.fillText(label, c * tw + 6, r * th + 18); };
  // FLOW=1 paints the motion instead of the result: hue = direction, brightness = length against 3 x the scene's mean.
  const wheel = simple("uniform sampler2D t;uniform vec3 k;varying vec2 v;void main(){vec2 m=texture2D(t,v).rg*k.xy;float l=length(m)/k.z,a=atan(m.y,m.x);gl_FragColor=vec4(min(1.,l)*(.5+.5*cos(a+vec3(0.,2.1,4.2))),1.);}", { t: { value: null }, k: { value: new THREE.Vector3() } });
  const motionPicture = (t, mean) => { wheel.uniforms.t.value = t; wheel.uniforms.k.value.set(W, H, Math.max(3 * mean, 12)); wheel.render(renderer, tmp); return pixels(tmp); };
  const sum = {};
  names.forEach((name, r) => {
    const sc = scenes[name];
    renderer.autoClear = true;
    shootMotion(sc); shot(sc, -1, prev, 2); if (both) shot(sc, 1, next, 4); shot(sc, 0, cur, 1);
    renderer.setClearColor(0, 0); renderer.clearTarget(acc, true, true, true);
    for (let i = 0; i < 64; i++) { shot(sc, sc.cut ? 0 : ((i + .5) / 64 - .5) * amount, tmp, sc.grain ? 3 + i : undefined); add.uniforms.t.value = tmp.texture; renderer.autoClear = false; add.render(renderer, acc); renderer.autoClear = true; }
    copy.uniforms.t.value = acc.texture; copy.uniforms.g.value = 0; copy.render(renderer, truth); if (sc.cut) { copy.uniforms.t.value = cur.texture; copy.render(renderer, truth); }
    const row = { scene: name }, gt = pixels(truth), c = pixels(cur), m = pixels(motion, true); let mean = 0; for (let i = 0; i < m.length; i += 4) mean += Math.hypot(m[i] * W, m[i + 1] * H) / (W * H);
    row.px = sc.cut ? "cut" : +mean.toFixed(0); row.none = sc.cut ? "-" : psnr(c, gt); paint(c, 0, r, name + " input"); paint(flowView ? motionPicture(motion.texture, mean) : gt, 1, r, "true");
    versions.forEach((v, i) => { engines[i](VIEW, res); const p = pixels(res), q = Math.min(60, psnr(p, gt)), w = worst(p, gt); row[v.ref] = q; row[v.ref + " bad"] = w; (sum[v.ref] ||= []).push([q, w]);
      if (engines[i].flow?.field && !sc.cut && !v.gt) { copy.uniforms.t.value = engines[i].flow.field(); copy.render(renderer, acc); row[v.ref + " epe"] = epe(pixels(acc, true), m); }
      if (engines[i].flow?.probe) { copy.uniforms.t.value = engines[i].flow.probe(); copy.uniforms.g.value = 0; copy.render(renderer, acc); console.log(name.padEnd(28) + v.ref + ' ' + [...pixels(acc, true).slice(0, 4)].map(x => x.toFixed(3)).join(' ')); }
      if (flowView && engines[i].flow?.field && !v.gt) p.set(motionPicture(engines[i].flow.field(), mean));
      paint(p, 2 + i, r, v.ref + " " + row[v.ref] + " / " + w); });
    out.push(row);
  });
  // Engines take turns, so that other load on the machine hits all of them; the lower quartile counts.
  const time = {}, one = new Uint8Array(4), big = [0, 1, 2].map(() => RT(B, 1920, 1080)), dummy = RT(B, 4, 4);
  const timed = mode === "quality" ? [] : versions.map((_v, i) => i).filter(i => !versions[i].old && !versions[i].gt);
  const go = (i, n) => { for (let k = 0; k < n; k++) engines[i].flow.render(renderer, big[2], big[0], [{ frame: -1, texture: big[1].texture, target: big[1] }], 0, { scale: [1, 1], amount, smoothing: 1.25, limit: .49, detail: 1920 / (4 << quality) }); renderer.readRenderTargetPixels(big[2], 0, 0, 1, 1, one); };
  const measure = (list, turns, n) => { const runs = list.map(() => []); for (let turn = 0; turn < turns; turn++) list.forEach(([i, repeat], k) => { window.REPEAT = { ...repeat, other: () => renderer.clearTarget(dummy, true, false, false) }; const t = performance.now(); go(i, n); runs[k].push((performance.now() - t) / n); }); return runs.map(r => r.sort((p, q) => p - q)[Math.floor(turns / 4)]); };
  copy.uniforms.g.value = 0;
  if (timed.length) for (const name of ["small motion", "text slides, camera still", "camera pan, depth layers", "zoom 1.35x"]) {
    [0, -1].forEach((at, i) => { shot(scenes[name], at, tmp, undefined); copy.uniforms.t.value = tmp.texture; copy.render(renderer, big[i]); });
    timed.forEach(i => go(i, 4));
    const total = measure(timed.map(i => [i, {}]), 16, 8);
    timed.forEach((i, k) => { (time[versions[i].ref] ||= {})[name] = { total: +total[k].toFixed(2) }; });
    if (profile) timed.forEach((i, k) => { const labels = profile, base = measure([[i, {}], ...labels.map(l => [i, { [l]: 5 }])], 8, 4); labels.forEach((l, n) => { time[versions[i].ref][name][l] = +((base[n + 1] - base[0]) / 4).toFixed(2); }); });
  }
  return { out, time, gl: gl.getError(), png: sheet.toDataURL("image/jpeg", .92) };
}, { mode: process.env.MODE || "all", shard: Number(process.env.SHARD || 0), shards: Number(process.env.SHARDS || 1), profile: process.env.PROFILE ? fs.readdirSync(refs.map(x => x.split("=")[1]).find(Boolean) || path.join(browser.ROOT, dir)).filter(f => /^(copy|shrink|pair|band|camera|track|start|match|relax|sharpen|tile|near|vote|order|keep|blur|[a-z]+)\.glsl$/.test(f) && !/shutter/.test(f)).map(f => f.slice(0, -5)) : null, versions, filter, quality: Number(quality), crop: process.env.CROP ? process.env.CROP.split(",").map(Number) : null, amount: Number(process.env.AMOUNT) || .5, flowView: !!process.env.FLOW, both: !!process.env.BOTH, VIEW: Number(process.env.VIEW) || 0, size: (process.env.SIZE || "1280x720").split("x").map(Number) }, { modules }).then(r => { for (const row of r.out) console.log("ROW " + JSON.stringify(row)); console.log("TIME " + JSON.stringify(r.time)); if (r.gl) console.log("GL ERROR " + r.gl); fs.writeFileSync(sheet, Buffer.from(r.png.split(",")[1], "base64")); }).catch(e => { console.error(String(e.stack || e).slice(0, 2500)); process.exit(1); });
