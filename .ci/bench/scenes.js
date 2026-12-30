// Runs in the page. Returns the test scenes: { name: { s, cam, set(t), cut } }.
module.exports = (W, H) => {
  const noise = "float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}float fb(vec2 p){return n(p)*.5+n(p*2.1)*.25+n(p*4.3)*.125+n(p*9.1)*.0625;}";
  const vert = "varying vec2 v;varying vec3 nn,pp;void main(){v=uv;nn=normalize(normalMatrix*normal);vec4 q=modelViewMatrix*vec4(position,1.);pp=q.xyz;gl_Position=projectionMatrix*q;}";
  const mat = (fragment, extra) => new THREE.ShaderMaterial(Object.assign({ vertexShader: vert, fragmentShader: noise + "varying vec2 v;varying vec3 nn,pp;" + fragment, side: THREE.DoubleSide }, extra));
  // Glossy bevelled metal: the reflection moves differently from the surface, as in real projects.
  const glossy = (tone, gloss = 1) => mat(`void main(){vec3 m=normalize(nn);vec3 r=reflect(normalize(pp),m);float e=smoothstep(-.1,.7,r.y)*.55+.25*smoothstep(.75,.95,sin(r.x*5.+r.y*3.))+.2*fb(r.xy*3.);gl_FragColor=vec4(vec3(${tone.join()})*(.25+.35*abs(m.z)+${gloss.toFixed(2)}*e),1.);}`);
  const flat = c => new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });
  const poly = (...rings) => { const s = new THREE.Shape(rings[0].map(p => new THREE.Vector2(...p))); rings.slice(1).forEach(r => s.holes.push(new THREE.Path(r.map(p => new THREE.Vector2(...p))))); return s; };
  const arc = (cx, cy, r, a, b, n = 14) => Array.from({ length: n + 1 }, (_, i) => { const t = a + (b - a) * i / n; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; });
  const P = Math.PI;
  const glyphs = {
    T: [poly([[-.7, 1], [.7, 1], [.7, .6], [.22, .6], [.22, -1], [-.22, -1], [-.22, .6], [-.7, .6]])],
    U: [poly([[-.7, 1], [-.28, 1], [-.28, -.2], ...arc(0, -.25, .3, P, 2 * P), [.28, 1], [.7, 1], [.7, -.25], ...arc(0, -.25, .72, 2 * P, P)])],
    R: [poly([[-.7, 1], ...arc(.1, .4, .6, P / 2, -P / 2), [.75, -1], [.25, -1], [-.25, -.25], [-.25, -1], [-.7, -1]], [[-.25, .62], [-.25, .15], ...arc(.1, .385, .235, -P / 2, P / 2)])],
    O: [poly(arc(0, 0, 1, 0, 2 * P, 30), arc(0, 0, .5, 2 * P, 0, 24))],
    E: [poly([[-.6, 1], [.6, 1], [.6, .62], [-.18, .62], [-.18, .2], [.45, .2], [.45, -.18], [-.18, -.18], [-.18, -.62], [.6, -.62], [.6, -1], [-.6, -1]])],
    K: [poly([[-.7, 1], [-.28, 1], [-.28, .25], [.25, 1], [.75, 1], [.1, .1], [.8, -1], [.28, -1], [-.15, -.25], [-.28, -.42], [-.28, -1], [-.7, -1]])],
  };
  const word = (text, material, { depth = .5, gap = 1.75 } = {}) => { const g = new THREE.Group(); [...text].forEach((c, i) => {
    const m = new THREE.Mesh(depth ? new THREE.ExtrudeGeometry(glyphs[c], { amount: depth, bevelEnabled: true, bevelThickness: .08, bevelSize: .06, bevelSegments: 3, curveSegments: 6 }) : new THREE.ShapeGeometry(glyphs[c]), material);
    m.position.x = m.x0 = (i - (text.length - 1) / 2) * gap; m.k = i; g.add(m); }); return g; };
  const lines = () => { const g = new THREE.Group(), add = (w, h, x, y, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), flat(0x222222)); m.position.set(x, y, z); g.add(m); };
    for (let i = -8; i <= 8; i++) { add(60, .015, 0, i * 2.2, -3); add(.015, 60, i * 2.2, 0, -3); }
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.9, 2.94, 90), flat(0x202020)); ring.position.z = -.5; g.add(ring); return g; };
  const plane = (material, z = -12, w = 120, h = 70) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material); m.position.z = z; return m; };
  const grey = () => plane(flat(0x5c5c5c)), dark = () => plane(flat(0x0a0c0e));
  const photo = () => plane(mat("void main(){vec2 p=v*vec2(50.,28.);vec3 k=mix(vec3(.12,.1,.08),vec3(.75,.55,.25),smoothstep(.3,.75,fb(p*.6)))*(.5+fb(p*3.));k+=.25*smoothstep(.62,.7,n(p*2.));gl_FragColor=vec4(k,1.);}"));
  const soft = () => plane(mat("void main(){vec2 p=v*vec2(16.,9.);gl_FragColor=vec4(mix(vec3(.08,.09,.1),vec3(.55,.42,.12),smoothstep(.35,.65,fb(p*.5))),1.);}"));
  const make = (parts, move, o = {}) => { const s = new THREE.Scene(), cam = new THREE.PerspectiveCamera(50, W / H, .05, 300); cam.position.z = 9; parts.forEach(p => s.add(p)); return { s, cam, set(t) { move(cam, t, ...parts); }, ...o }; };
  const silver = glossy([.8, .82, .85]), dusk = glossy([.3, .3, .3], .35), gold = glossy([.95, .7, .3]);
  const bits = n => { const g = new THREE.Group(); for (let i = 0; i < n; i++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(.1 + .3 * ((i * 7919) % 97) / 97, .06), flat(i % 3 ? 0x5577dd : 0xddeeff)); m.a = i * 2.39996; m.r = 1 + (i * 31 % 100) / 18; m.rotation.z = m.a; m.position.z = 1; g.add(m); } return g; };
  // Flat coloured boxes, each with its own way and turn. A list of [x, y, size, angle, color].
  const boxes = list => { const g = new THREE.Group(); for (const [x, y, size, angle, color] of list) { const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), flat(color)); Object.assign(m, { x, y, angle }); g.add(m); } return g; };
  const drift = (speed, turn) => (cam, t, g) => each(g, m => { m.position.set(m.x + t * speed * (m.y > 0 ? .27 : -.42), m.y + t * speed * (m.x > 0 ? .18 : -.09), 0); m.rotation.z = m.angle + t * turn; });
  // Real title clips: clouds almost without detail, sparse glints at many depths, small reflective letters, codec noise.
  const cloud = () => plane(mat("void main(){vec2 p=v*vec2(7.,4.);gl_FragColor=vec4(mix(vec3(.17,.17,.22),vec3(.42,.36,.66),smoothstep(.25,.7,n(p)*.6+n(p*2.3)*.4)),1.);}"));
  const glints = (count, spread = 9) => { const g = new THREE.Group(), glow = mat("void main(){vec2 p=abs(v-.5)*2.;float d=exp(-dot(p,p)*14.)+.7*exp(-p.y*40.-p.x*5.);gl_FragColor=vec4(vec3(.85,.7,1.)*d*(1.-smoothstep(.7,1.,max(p.x,p.y))),1.);}", { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < count; i++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glow), r = k => { const q = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return q - Math.floor(q); }; m.scale.setScalar(.15 + .35 * r(1)); m.position.set((r(2) - .5) * 2 * spread, (r(3) - .5) * 1.2 * spread, -5 + 8 * r(4)); g.add(m); } return g; };
  const title = (tone, size = .42) => { const g = word("KORE", glossy(tone), { gap: 1.9 }); g.scale.setScalar(size); return g; };
  const each = (g, f) => g.children.forEach((m, i) => f(m, i));
  return {
    "grey text, orbit + grid": make([word("TURO", dusk), lines(), grey()], (cam, t, g) => { cam.position.set(2 + t * .55, -1 + t * .3, 8.5); cam.lookAt(new THREE.Vector3(.4, 0, 0)); cam.rotateZ(.25 + t * .03); }),
    "text slides, camera still": make([word("TURO", silver), lines(), grey()], (cam, t, g) => { g.position.set(t * .7, t * .25, 0); g.rotation.z = .1 + t * .05; }),
    "camera pan, depth layers": make([word("KORE", silver), photo()], (cam, t) => { cam.position.x = t * .8; }),
    "camera follows text": make([word("KORE", gold), photo()], (cam, t, g) => { cam.position.x = t * 1.1; g.position.x = t * 1.1; }),
    "letters tumble": make([word("TURKE", silver, { gap: 2 }), soft()], (cam, t, g) => each(g, (m, i) => { m.rotation.set(.5 * i + t * .28, .4 + t * (.2 + .1 * i), .3 * Math.sin(i) + t * .15); m.position.y = Math.sin(i * 2) + t * .5 * Math.cos(i * 1.7); })),
    "letters scatter fast": make([word("TURKE", gold, { gap: 2 }), dark()], (cam, t, g) => each(g, (m, i) => { const a = i * 2.4; m.position.set(m.x0 + t * 1.6 * Math.cos(a), t * 1.6 * Math.sin(a), 0); m.rotation.z = .4 * i + t * .4; })),
    "flat text, thin": make([word("TURKE", flat(0xffffff), { depth: 0, gap: 2 }), dark()], (cam, t, g) => { g.scale.setScalar(.35); g.position.set(-2 + t * .6, 1 - t * .1, 0); }),
    "spin 40deg": make([word("KORE", silver), soft()], (cam, t, g) => { g.rotation.y = .3 + t * .7; g.rotation.z = t * .1; }),
    "roll 6deg": make([word("KORE", silver), photo()], (cam, t) => { cam.rotation.z = t * .105; }),
    "zoom 1.35x": make([word("KORE", silver), photo()], (cam, t) => { cam.position.z = 6 * Math.pow(1.35, -t); cam.rotation.z = t * .08; }),
    "zoom 2x + tilt": make([word("KORE", gold), photo()], (cam, t) => { cam.position.z = 5 * Math.pow(2, -t); cam.rotation.z = t * .2; cam.position.y = t * .4; }),
    "zoom, dark ground": make([word("KORE", silver), dark()], (cam, t) => { cam.position.z = 6 * Math.pow(1.35, -t); cam.rotation.z = t * .08; }),
    "zoom 2x, flat text": make([word("TURO", flat(0xffffff), { depth: 0 }), dark()], (cam, t) => { cam.position.z = 7 * Math.pow(1.8, -t); }),
    "whip on dark": make([word("KORE", gold), dark()], (cam, t) => { cam.position.x = t * 2.2; }),
    "whip 200px": make([word("KORE", silver), photo()], (cam, t) => { cam.position.x = t * 2.9; }),
    "bits + zoom": make([word("KORE", silver), bits(260), dark()], (cam, t, g, b) => { cam.position.z = 9 * Math.pow(1.12, -t); cam.rotation.z = t * .06; each(b, m => { const r = m.r * (1 + .25 * t); m.position.x = r * Math.cos(m.a); m.position.y = r * Math.sin(m.a) * .6; }); }),
    "transparent layer": make([word("TURO", gold)], (cam, t, g) => { g.position.set(t * .5, 0, 0); g.rotation.y = -.4 + t * .15; }, { clear: 0 }),
    "video noise": make([word("KORE", silver), photo()], (cam, t, g) => { cam.position.x = t * .25; g.position.y = t * .5; }, { grain: .06 }),
    "small motion": make([word("KORE", silver), photo()], (cam, t, g) => { g.position.x = t * .04; cam.position.y = t * .02; }),
    "flat boxes": make([boxes([[-2.7, 1.8, 2.2, .35, 0xe6331a], [1.8, -1.3, 2.2, .35, 0x1a99e6]]), dark()], drift(1, .067)),
    "many boxes": make([boxes([[-5.5, 2.3, 2.7, .35, 0xe6331a], [5.1, 2.1, 2.2, .9, 0x1a99e6], [-4.8, -2.3, 2, 1.2, 0xf2cc1a], [4.4, -2.5, 2.9, .2, 0x33cc4d], [2, 2.6, .85, 0, 0xffffff], [-2.1, -.35, 1, .6, 0xb34de6], [2.4, -.25, .45, .8, 0x808080], [-.7, 2.9, .3, 0, 0xff8000], [.35, -3, .2, .3, 0xffffff]]), dark()], drift(1, .067)),
    "boxes, faster": make([boxes([[-2.7, 1.8, 2.2, .35, 0xe6331a], [1.8, -1.3, 2.2, .35, 0x1a99e6], [4.2, 2, .8, 0, 0xffffff]]), grey()], drift(2.2, .12)),
    "boxes, no background": make([boxes([[-2.7, 1.8, 2.2, .35, 0xe6331a], [1.8, -1.3, 2.2, .35, 0x1a99e6]])], drift(1, .067), { clear: 0 }),
    // The same two boxes at several angles: looks for a rare wrong motion.
    ...Object.fromEntries([0, .2, .5, .8, 1.15, 1.4].map(a => ["turned " + a, make([boxes([[-2.655, 1.77, 2.2, a, 0xe6331a], [1.77, -1.33, 2.2, a, 0x1a99e6]])], drift(1, .067), { clear: 0 })])),
    "flat shape grows": make([word("O", flat(0xffffff), { depth: 0 }), plane(flat(0x204080))], (cam, t, g) => { g.scale.setScalar(2 * (1 + .18 * t)); }),
    "clip: glints, zoom + roll": make([title([.7, .7, .72]), cloud(), glints(90)], (cam, t, g) => { cam.position.z = 9 * Math.pow(1.12, -t); cam.rotation.z = t * .05; g.rotation.y = .5 + t * .12; }, { grain: .012 }),
    "clip: glints, fast pan": make([title([.7, .7, .72]), cloud(), glints(90)], (cam, t, g) => { cam.position.x = t * .5; cam.position.y = t * .12; g.rotation.y = -.3 + t * .1; }, { grain: .012 }),
    "clip: letters turn, still sky": make([title([.75, .75, .78], .8), cloud(), glints(60)], (cam, t, g) => each(g, (m, i) => { m.rotation.y = .4 + i * .3 + t * .2; m.rotation.x = .15 * i + t * .06; }), { grain: .012 }),
    "clip: orbit around title": make([title([.7, .7, .72], .8), cloud(), glints(90)], (cam, t) => { const a = .3 + t * .09; cam.position.set(9 * Math.sin(a), 1 + t * .2, 9 * Math.cos(a)); cam.lookAt(new THREE.Vector3(0, 0, 0)); }, { grain: .012 }),
    "clip: slow drift": make([title([.7, .7, .72], .8), cloud(), glints(90)], (cam, t, g) => { cam.position.x = t * .06; cam.position.z = 9 - t * .08; g.rotation.y = .3 + t * .03; }, { grain: .012 }),
    "cut": make([word("KORE", silver), photo()], (cam, t, g, bg) => { const o = t < -.5; cam.position.set(o ? 1.5 : 0, o ? .8 : 0, o ? 3 : 9); cam.rotation.z = o ? 1 : 0; bg.position.x = o ? 20 : 0; g.rotation.y = o ? .9 : 0; }, { cut: true }),
    "cut same style": make([word("KORE", silver), photo()], (cam, t, g, bg) => { const o = t < -.5; cam.position.set(o ? 9 : 0, 0, 9); bg.position.x = o ? -30 : 0; g.position.y = o ? 1.2 : 0; }, { cut: true }),
  };
};
