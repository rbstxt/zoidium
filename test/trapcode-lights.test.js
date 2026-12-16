"use strict";

// Coverage for the C4D-style lights: install/uninstall restores the stock Light
// class, each type names the backend it renders with, legacy ids keep loading,
// and the per-frame sync writes the properties to the THREE light.

const assert = require("node:assert/strict");
const test = require("node:test");
const { loadSuite, createPZ, createTHREE, readSource } = require("./trapcode-env");

function stockLightClass(PZ, THREE) {
  const defs = {
    position: { dynamic: true, group: true, name: "Position", type: PZ.property.type.VECTOR3, objects: [
      { dynamic: true, name: "Position.X", type: 0, value: 0 },
      { dynamic: true, name: "Position.Y", type: 0, value: 10 },
      { dynamic: true, name: "Position.Z", type: 0, value: 0 },
    ] },
    target: { dynamic: true, group: true, name: "Target", type: PZ.property.type.VECTOR3, objects: [
      { dynamic: true, name: "Target.X", type: 0, value: 0 },
      { dynamic: true, name: "Target.Y", type: 0, value: 0 },
      { dynamic: true, name: "Target.Z", type: 0, value: 0 },
    ] },
    color: { dynamic: true, group: true, name: "Color", type: PZ.property.type.COLOR, objects: [
      { dynamic: true, name: "Color.R", type: 0, value: 1 },
      { dynamic: true, name: "Color.G", type: 0, value: 1 },
      { dynamic: true, name: "Color.B", type: 0, value: 1 },
    ] },
    skyColor: { dynamic: true, group: true, name: "Sky", type: PZ.property.type.COLOR, objects: [
      { dynamic: true, name: "Sky.R", type: 0, value: 1 },
      { dynamic: true, name: "Sky.G", type: 0, value: 1 },
      { dynamic: true, name: "Sky.B", type: 0, value: 1 },
    ] },
    groundColor: { dynamic: true, group: true, name: "Ground", type: PZ.property.type.COLOR, objects: [
      { dynamic: true, name: "Ground.R", type: 0, value: 0 },
      { dynamic: true, name: "Ground.G", type: 0, value: 0 },
      { dynamic: true, name: "Ground.B", type: 0, value: 0 },
    ] },
    intensity: { dynamic: true, name: "Intensity", type: 0, value: 1 },
    angle: { dynamic: true, name: "Angle", type: 0, value: 60 },
  };

  class StockLight extends PZ.object3d {
    constructor() {
      super();
      this.threeObj = null;
      this.objectType = 1;
    }
    load(e) {
      if (typeof e === "object") this.objectType = e.objectType;
      this.changeObjectType(this.objectType);
      this.properties.load(e && e.properties);
    }
    changeObjectType(e) {
      this.objectType = e;
      this.threeObj = e === 4 ? new THREE.HemisphereLight(16777215, 16777215, 1) : new THREE.SpotLight(16777215, 1, 0, Math.PI / 3, 0.5, 1);
      this.properties.addAll({
        color: PZ.property.create(defs.color),
        position: PZ.property.create(defs.position),
        target: PZ.property.create(defs.target),
        intensity: PZ.property.create(defs.intensity),
        angle: PZ.property.create(defs.angle),
        ...(e === 4 ? { groundColor: PZ.property.create(defs.groundColor) } : {}),
      });
      this.properties.name.set("Light");
      this.parentChanged();
    }
    update() {}
  }
  StockLight.propertyDefinitions = Object.assign({
    name: { visible: false, name: "Name", type: PZ.property.type.TEXT, value: "Light" },
  }, defs);
  return StockLight;
}

function setup(files = ["trapcode-common.js", "lights-c4d.js"]) {
  const { PZ, THREE } = loadSuite([]);
  PZ.object3d.light = stockLightClass(PZ, THREE);
  const stockPrototype = Object.assign({}, PZ.object3d.light.prototype);
  const stock = {
    changeObjectType: PZ.object3d.light.prototype.changeObjectType,
    update: PZ.object3d.light.prototype.update,
    load: PZ.object3d.light.prototype.load,
  };
  // The common and lights sources see the same PZ/THREE globals as the runtime.
  new Function("PZ", "THREE", readSource("trapcode-common.js"))(PZ, THREE);
  new Function("PZ", "THREE", readSource("lights-c4d.js"))(PZ, THREE);
  return { PZ, THREE, stock, stockPrototype, Light: PZ.object3d.light };
}

test("stock methods remain untouched and legacy load wrapper restores on disable", () => {
  const { PZ, Light, stock } = setup();
  PZ.trapcode.lights.install(PZ);
  assert.equal(Light.prototype.changeObjectType, stock.changeObjectType);
  assert.equal(Light.prototype.update, stock.update);
  assert.equal(Light.propertyDefinitions.decay, undefined);
  PZ.trapcode.lights.uninstall();
  assert.equal(Light.prototype.load, stock.load);
});

for (const [label, data, backend, expectedType] of [
  ["Light+ alone Hemisphere", { objectType: 4, properties: { color: [0.3, 0.5, 0.8], groundColor: [0, 0, 0], name: "Saved hemisphere" } }, "HemisphereLight", 3],
  ["both enabled Hemisphere", { objectType: 4, properties: { color: [0.3, 0.5, 0.8], groundColor: [0, 0, 0], name: "Saved hemisphere" } }, "HemisphereLight", 3],
  ["DaviFX Area", { objectType: 4, properties: { width: 20, height: 30, color: [1, 0, 0], name: "Saved area" } }, "PointLight", "zoidium:trapcode-suite/area-light"],
  ["both enabled Area", { objectType: 4, properties: { width: 20, height: 30, name: "Saved area" } }, "PointLight", "zoidium:trapcode-suite/area-light"],
  ["DaviFX Hemisphere", { objectType: 5, properties: { skyColor: [0.3, 0.5, 0.8], groundColor: [0, 0, 0], name: "Saved sky" } }, "HemisphereLight", "zoidium:trapcode-suite/hemisphere-light"],
  ["legacy IES", { objectType: 6, properties: { name: "Saved IES" } }, "SpotLight", "zoidium:trapcode-suite/ies-light"],
  ["legacy Portal", { objectType: 8, properties: { name: "Saved portal" } }, "PointLight", "zoidium:trapcode-suite/portal-light"],
]) {
  test(label + " loads without changing its saved name", () => {
    const { PZ, THREE, Light } = setup();
    PZ.trapcode.lights.install(PZ);
    const light = new Light(); light.type = 3; light.load(data); light.update(0);
    assert.ok(light.threeObj instanceof THREE[backend]);
    assert.equal(light.type, expectedType);
    assert.equal(light.properties.name.get(), data.properties.name);
    PZ.trapcode.lights.uninstall();
    light.update(0);
  });
}

test("new Trapcode lights have separate namespaced factories and type-specific names", () => {
  const { PZ, Light, stock } = setup();
  const registrations = new Map();
  PZ.trapcode.lights.install(PZ, { registerClass(entry) {
    registrations.set(entry.type, entry); return () => registrations.delete(entry.type);
  } });
  for (const entry of registrations.values()) {
    const light = entry.factory(); light.load(null); light.update(0);
    assert.equal(light.toJSON().type, entry.type);
    assert.equal(light.properties.name.get(), entry.name);
  }
  const hemi = new Light(); hemi.load({objectType: 4, properties: {groundColor: [0,0,0]}});
  assert.equal(hemi.changeObjectType, stock.changeObjectType);
  assert.ok(hemi.threeObj.groundColor);
  PZ.trapcode.lights.uninstall();
  assert.equal(registrations.size, 0);
});


test("adding Light+ Hemisphere with no stored properties uses the stock backend", () => {
  const {PZ, THREE, Light, stock} = setup();
  PZ.trapcode.lights.install(PZ);
  const light = new Light(); light.type = 3;
  light.load({objectType: 4});
  assert.equal(light.type, 3);
  assert.equal(light.changeObjectType, stock.changeObjectType);
  assert.ok(light.threeObj instanceof THREE.HemisphereLight);
  light.update(0);
  PZ.trapcode.lights.uninstall();
});

test("all eight catalogue entries are listed with donor names and backends", () => {
  const { PZ, THREE } = setup();
  const listed = PZ.trapcode.lights.catalogue.filter((entry) => entry.listed);
  assert.equal(listed.length, 8);
  assert.deepEqual(listed.map((entry) => entry.id).sort(), [1, 2, 3, 4, 5, 6, 7, 8]);

  const registrations = new Map();
  PZ.trapcode.lights.install(PZ, { registerClass(entry) {
    registrations.set(entry.type, entry); return () => registrations.delete(entry.type);
  } });
  try {
    const ies = registrations.get("zoidium:trapcode-suite/ies-light").factory();
    ies.load(null);
    assert.equal(ies.properties.name.get(), "Photometric IES Light");
    assert.ok(ies.threeObj instanceof THREE.SpotLight);
    assert.equal(ies.properties.iesProfile.get(), "Downlight");
    assert.ok(ies.properties.angle && ies.properties.penumbra);

    const portal = registrations.get("zoidium:trapcode-suite/portal-light").factory();
    portal.load(null);
    assert.equal(portal.properties.name.get(), "Portal Light");
    // Portal samples a rectangle with one-sided spot lights.
    assert.ok(portal.threeObj instanceof THREE.PointLight);
    assert.equal(portal.properties.width.get(), 10);
    assert.equal(portal.properties.height.get(), 10);
  } finally {
    PZ.trapcode.lights.uninstall();
  }
});

test("a legacy light loads when another plugin has wrapped its load()", () => {
  const { PZ, Light } = setup();
  PZ.trapcode.lights.install(PZ);
  try {
    const light = new Light(); light.type = 3;
    const native = light.load;
    let calls = 0;
    light.load = function () { calls++; return native.apply(this, arguments); };
    light.load({ objectType: 5, properties: { name: "Saved sky" } });
    assert.equal(calls, 1);
    assert.equal(light.type, "zoidium:trapcode-suite/hemisphere-light");
    assert.equal(light.properties.name.get(), "Saved sky");
  } finally {
    PZ.trapcode.lights.uninstall();
  }
});

test("donor-shaped IES and Portal JSON load with their parameters", () => {
  const { PZ, THREE, Light } = setup();
  PZ.trapcode.lights.install(PZ);
  try {
    const ies = new Light(); ies.type = 3;
    ies.load({ objectType: 6, properties: { name: "Stage IES", iesProfile: "stage.ies", angle: 45, penumbra: 0.3 } });
    assert.ok(ies.threeObj instanceof THREE.SpotLight);
    assert.equal(ies.properties.iesProfile.get(), "stage.ies");
    assert.equal(ies.properties.angle.get(), 45);
    ies.update(11);
    assert.equal(ies.threeObj.decay, 1);

    const portal = new Light(); portal.type = 3;
    portal.load({ objectType: 8, properties: { name: "Window portal", width: 12, height: 16 } });
    assert.equal(portal.properties.width.get(), 12);
    assert.equal(portal.properties.height.get(), 16);
    portal.update(11);
  } finally {
    PZ.trapcode.lights.uninstall();
  }
});

test("light sync is deterministic under shuffled frame order", () => {
  const { PZ, Light } = setup();
  const registrations = new Map();
  PZ.trapcode.lights.install(PZ, { registerClass(entry) {
    registrations.set(entry.type, entry); return () => registrations.delete(entry.type);
  } });
  try {
    for (const type of ["zoidium:trapcode-suite/ies-light", "zoidium:trapcode-suite/portal-light",
      "zoidium:trapcode-suite/sun-light", "zoidium:trapcode-suite/point-light"]) {
      const direct = registrations.get(type).factory();
      direct.load(null);
      direct.update(7);
      const expected = JSON.stringify([direct.threeObj.color, direct.threeObj.intensity,
        direct.threeObj.position, direct.threeObj.width, direct.threeObj.height]);
      const history = registrations.get(type).factory();
      history.load(null);
      for (const frame of [2, 9, 4, 0, 7]) history.update(frame);
      assert.equal(JSON.stringify([history.threeObj.color, history.threeObj.intensity,
        history.threeObj.position, history.threeObj.width, history.threeObj.height]), expected, type);
    }
  } finally {
    PZ.trapcode.lights.uninstall();
  }
});

test("selection helper maps suite-only ids to stock gizmo ids and restores", () => {
  const { PZ, THREE, Light } = setup();
  const seen = [];
  PZ.ui = {
    helper3d: class {
      objectsChanged() {
        const target = this.objects && this.objects[0];
        seen.push(target ? target.objectType : null);
      }
    },
  };
  PZ.trapcode.lights.install(PZ);
  try {
    const helper = new PZ.ui.helper3d();
    for (const [objectType, expected] of [[5, 4], [6, 1], [7, 3], [8, 3], [2, 2]]) {
      const light = new Light();
      light.load({ objectType, properties: { name: "H" + objectType } });
      helper.objects = [light];
      helper.objectsChanged();
      assert.equal(light.objectType, objectType, "real id restored after gizmo mapping");
    }
    assert.deepEqual(seen, [4, 1, 3, 2, 2], "helper saw stock ids");
    // Stock lights pass through untouched.
    const stock = new Light();
    stock.type = 3;
    stock.objectType = 3;
    helper.objects = [stock];
    helper.objectsChanged();
    assert.deepEqual(seen.slice(-1), [3]);
  } finally {
    PZ.trapcode.lights.uninstall();
  }
  assert.equal(PZ.ui.helper3d.prototype.objectsChanged.alive, undefined, "wrapper removed on disable");
});

test("helpers constructed before install are rebound to the mapping", () => {
  const { PZ, Light } = setup();
  const watched = [];
  const makeList = () => ({
    length: 0,
    0: null,
    onListChanged: {
      watch(fn, fire) { watched.push(fn); if (fire) fn(); },
      unwatch(fn) { const i = watched.indexOf(fn); if (i >= 0) watched.splice(i, 1); },
    },
  });
  // A boot-time helper3d: bound to the original method in its constructor.
  PZ.ui = {
    helper3d: class {
      constructor() {
        this.objects = makeList();
        this.helper = null;
        this.objectsChanged_bound = this.objectsChanged.bind(this);
        this.objects.onListChanged.watch(this.objectsChanged_bound);
      }
      objectsChanged() {
        const target = this.objects && this.objects.length === 1 ? this.objects[0] : null;
        this.helper = target ? target.objectType : null;
      }
    },
  };
  const staleBound = [];
  globalThis.CM = { mainViewport: { helper3d: new PZ.ui.helper3d() } };
  staleBound.push(globalThis.CM.mainViewport.helper3d.objectsChanged_bound);
  try {
    PZ.trapcode.lights.install(PZ);
    const helper = globalThis.CM.mainViewport.helper3d;
    assert.notEqual(helper.objectsChanged_bound, staleBound[0], "live helper rebound");
    const sun = new Light();
    sun.load({ objectType: 7, properties: { name: "Sun" } });
    helper.objects = { length: 1, 0: sun, onListChanged: helper.objects.onListChanged };
    helper.objectsChanged_bound();
    assert.equal(helper.helper, 3, "boot-time helper saw the mapped gizmo id");
    assert.equal(sun.objectType, 7, "real id restored");
    assert.equal(watched.filter((fn) => fn === staleBound[0]).length, 0, "stale binding unsubscribed");
  } finally {
    delete globalThis.CM;
    PZ.trapcode.lights.uninstall();
  }
});

// Picker defaults must light the visible front of CM3's radius-10 Sphere.
// Put positional lights outside it, with a target at its center. Saved data
// takes its own path through load and must retain the author's position.
test("Light+ and Trapcode picker lights start outside the default Sphere", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { PZ } = setup();
  const registrations = new Map();
  PZ.trapcode.lights.install(PZ, { registerClass(entry) {
    registrations.set(entry.type, entry);
    return () => registrations.delete(entry.type);
  } });
  for (const folder of ["light-plus", "trapcode-suite"]) {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "plugins", folder, "manifest.json")));
    const picker = manifest.objectTypes.find(entry => entry.name === (folder === "light-plus" ? "Light+" : "Trapcode Lights"));
    for (const entry of picker.list.filter(entry => !entry.name.includes("Hemisphere"))) {
      const serialized = entry.data.properties.position;
      assert.equal(serialized.animated, false);
      assert.equal(serialized.keyframes.length, 1);
      assert.equal(serialized.keyframes[0].frame, 0);
      const position = serialized.keyframes[0].value;
      assert.ok(Math.hypot(...position) > 10, entry.name + " must be outside the Sphere");
      assert.ok(position[2] > 10, entry.name + " must illuminate its camera-facing surface");
      if (folder === "light-plus") {
        assert.equal(entry.type, 3, "Light+ still uses stock CM3 lights");
        continue;
      }
      const light = registrations.get(entry.type).factory();
      // The suite stub accepts decoded vector values; CM3 decodes group
      // keyframes into the child properties before the light's update.
      light.load({ ...entry.data, properties: { position } });
      light.update(0);
      if (entry.data.objectType === 7) continue; // Sun position now comes from azimuth and elevation.
      assert.deepEqual([light.threeObj.position.x, light.threeObj.position.y, light.threeObj.position.z], position);
      const savedPosition = [-20, 30, -40];
      const saved = registrations.get(entry.type).factory();
      saved.load({ ...entry.data, properties: { position: savedPosition } });
      for (const frame of [10, 0, 10]) {
        saved.update(frame);
        assert.deepEqual([saved.threeObj.position.x, saved.threeObj.position.y, saved.threeObj.position.z], savedPosition);
      }
    }
  }
  PZ.trapcode.lights.uninstall();
});

const iesFixture = `IESNA:LM-63-2002
[TEST] Local fixture
TILT=NONE
1 1000 1 3 3 1 2 0 0 0
1 1 10
0 45 90
0 90 180
100 50 0
20 10 0
100 50 0
`;

test("LM-63 candela interpolation respects vertical and horizontal symmetry", () => {
  const {PZ} = setup();
  const api = PZ.trapcode.lights;
  const data = api.parseIES(iesFixture);
  assert.equal(api.sampleIES(data, 0, 0), 1);
  assert.equal(api.sampleIES(data, 45, 90), 0.1);
  assert.equal(api.sampleIES(data, 45, 270), 0.1);
  assert.equal(api.sampleIES(data, 22.5, 45), 0.45);
  assert.equal(api.sampleIES(data, 120, 0), 0);
  assert.throws(() => api.parseIES(iesFixture.replace('TILT=NONE', 'TILT=remote.ies')), /TILT=NONE/);
  assert.throws(() => api.parseIES(iesFixture.replace('3 3 1 2', '3 3 2 2')), /Type C/);
  assert.throws(() => api.parseIES(iesFixture.replace('0 45 90', '0 90 45')), /angles/);
  assert.throws(() => api.parseIES(iesFixture.replace('100 50 0\n20', '-100 50 0\n20')), /negative/);
});

function vectorMath(THREE) {
  const p = THREE.Vector3.prototype;
  p.lengthSq = function () { return this.x*this.x + this.y*this.y + this.z*this.z; };
  p.normalize = function () { const n = Math.sqrt(this.lengthSq()) || 1; return this.set(this.x/n,this.y/n,this.z/n); };
  p.crossVectors = function (a,b) { const x=a.y*b.z-a.z*b.y,y=a.z*b.x-a.x*b.z,z=a.x*b.y-a.y*b.x; return this.set(x,y,z); };
}

function factorySetup() {
  const env = setup(); vectorMath(env.THREE);
  const registrations = new Map();
  env.PZ.trapcode.lights.install(env.PZ, {registerClass(entry) { registrations.set(entry.type,entry); return () => registrations.delete(entry.type); }});
  env.make = (name) => { const light = registrations.get('zoidium:trapcode-suite/'+name+'-light').factory(); light.load(null); return light; };
  return env;
}

test("area dimensions move emitter samples and unload disposes the editor rectangle", () => {
  const {PZ,make} = factorySetup();
  try {
    const light=make('area'); light.properties.position.set([0,0,10]); light.update(0);
    const before = light.threeObj.areaSamples.map(s=>[s.position.x,s.position.y,s.position.z]);
    light.properties.width.set(40); light.properties.height.set(20); light.update(9);
    const after = light.threeObj.areaSamples.map(s=>[s.position.x,s.position.y,s.position.z]);
    assert.equal(after[0][0], before[0][0]*4);
    assert.equal(after[0][1], before[0][1]*2);
    assert.equal(light.threeObj.intensity,0);
    assert.equal(light.threeObj.areaSamples.length,9);
    assert.equal(light.threeObj.areaSamples.reduce((n,s)=>n+s.intensity,0),1.0000000000000002);
    const geometry=light.threeObj.areaHelper.geometry; light.unload(); assert.equal(geometry.disposed,true);
  } finally {PZ.trapcode.lights.uninstall();}
});

test("portal reads this frame's sun properties regardless of evaluation order", () => {
  const {PZ,make} = factorySetup();
  try {
    const sun=make('sun'), portal=make('portal');
    sun.properties.sunElevation.set(10); portal.update(12);
    const low=portal.threeObj.areaSamples[0].intensity;
    sun.properties.sunElevation.set(70); portal.update(12);
    assert.ok(portal.threeObj.areaSamples[0].intensity>low);
    const expected=JSON.stringify(portal.threeObj.areaSamples[0].color);
    sun.update(12); portal.update(12);
    assert.equal(JSON.stringify(portal.threeObj.areaSamples[0].color),expected);
  } finally {PZ.trapcode.lights.uninstall();}
});

test("sun azimuth/elevation determine direction, color, power and ambient fill", () => {
  const {PZ,make} = factorySetup();
  try {
    const sun=make('sun'); sun.properties.sunAzimuth.set(90); sun.properties.sunElevation.set(0); sun.update(0);
    assert.ok(Math.abs(sun.threeObj.position.x-1000)<1e-6);
    assert.equal(sun.threeObj.intensity,0);
    const low=sun.threeObj.color.b;
    sun.properties.sunElevation.set(90); sun.update(0);
    assert.ok(Math.abs(sun.threeObj.position.y-1000)<1e-6);
    assert.equal(sun.threeObj.intensity,1);
    assert.ok(sun.threeObj.color.b>low);
    assert.ok(sun.skyFill.intensity>0.2);
  } finally {PZ.trapcode.lights.uninstall();}
});

test("IES source text survives saved-property reload", () => {
  const {PZ,make} = factorySetup();
  try {
    const first=make('ies'); first.properties.iesProfile.set('fixture.ies');first.properties.iesData.set(iesFixture);
    const saved={properties:{iesProfile:first.properties.iesProfile.get(),iesData:first.properties.iesData.get()}};
    const reloaded=make('ies'); reloaded.load(saved);
    assert.equal(reloaded.properties.iesData.get(),iesFixture);
    assert.equal(PZ.trapcode.lights.sampleIES(PZ.trapcode.lights.parseIES(reloaded.properties.iesData.get()),45,90),0.1);
  } finally {PZ.trapcode.lights.uninstall();}
});

test("IES atlas changes with the selected distribution and releases slots and shaders", () => {
  const {PZ,THREE,Light}=setup();
  class Texture { constructor(data,width,height){this.image={data,width,height};} dispose(){this.disposed=true;} }
  THREE.DataTexture=Texture;
  const oldChunk=`float angleCos = dot( directLight.direction, spotLight.direction );\ndirectLight.color *= spotEffect * punctualLightIntensityToIrradianceFactor( lightDistance, spotLight.distance, spotLight.decay );`;
  THREE.ShaderChunk={lights_pars_begin:oldChunk};
  THREE.ShaderLib={standard:{uniforms:{},fragmentShader:'standard'},physical:{uniforms:{},fragmentShader:'physical'}};
  PZ.trapcode.lights.install(PZ);
  const texture=THREE.ShaderLib.standard.uniforms.zoidiumIESAtlas.value;
  const light=new Light();light.load({objectType:6});light.update(0);
  const down=new Uint8Array(texture.image.data);
  light.properties.iesProfile.set('Uniform');light.update(1);
  assert.notDeepEqual(texture.image.data,down);
  assert.equal(texture.image.data[127*4],255);
  assert.equal(light.threeObj.distance,-1, 'nonzero distance preserves r91 decay tag');
  assert.equal(light.threeObj.decay,-1000.1);
  const slot=light.iesSlot;light.unload();assert.equal(light.iesSlot,undefined);
  const reused=new Light();reused.load({objectType:6});reused.update(2);assert.equal(reused.iesSlot,slot);
  assert.equal(texture.clone(),texture,'material clones share a single live atlas');
  PZ.trapcode.lights.uninstall();
  assert.equal(texture.disposed,true);
  assert.equal(THREE.ShaderChunk.lights_pars_begin,oldChunk);
  assert.equal(THREE.ShaderLib.standard.fragmentShader,'standard');
  assert.equal(THREE.ShaderLib.standard.uniforms.zoidiumIESAtlas,undefined);
});

test("rect area path drives width, height and aim when the shader library is present", () => {
  const { PZ, THREE } = setup();
  THREE.ShaderChunk = { lights_pars_begin: "spotLight.decay" };
  THREE.ShaderLib = { standard: { uniforms: {} }, physical: { uniforms: {} } };
  const registrations = new Map();
  PZ.trapcode.lights.install(PZ, { registerClass(entry) {
    registrations.set(entry.type, entry); return () => registrations.delete(entry.type);
  } });
  try {
    assert.ok(THREE.UniformsLib.LTC_1, "bundled LTC tables installed");
    const area = registrations.get("zoidium:trapcode-suite/area-light").factory();
    area.load(null);
    assert.ok(area.threeObj.isRectAreaLight, "real RectAreaLight backend in the editor");
    area.properties.width.set(40);
    area.properties.height.set(20);
    area.properties.intensity.set(3);
    area.update(5);
    assert.equal(area.threeObj.width, 40);
    assert.equal(area.threeObj.height, 20);
    assert.equal(area.threeObj.intensity, 3);
    assert.deepEqual(area.threeObj.lookedAt, [0, 0, 0]);
    assert.deepEqual([area.threeObj.areaHelper.scale.x, area.threeObj.areaHelper.scale.y], [40, 20]);
    const portal = registrations.get("zoidium:trapcode-suite/portal-light").factory();
    portal.load(null);
    assert.ok(portal.threeObj.isRectAreaLight, "portal shares the rectangular backend");
    portal.update(5);
  } finally {
    PZ.trapcode.lights.uninstall();
  }
  assert.equal(THREE.UniformsLib.LTC_1, undefined, "disable removes the bundled tables");
  assert.equal(THREE.ShaderLib.standard.uniforms.ltc_1, undefined, "disable removes the LTC uniforms");
});

test("infinite light applies Kelvin tint and shadow coverage without changing stock lights", () => {
  const {PZ,make}=factorySetup();
  try {
    const light=make('infinite');light.threeObj.shadow.camera={};
    light.properties.temperature.set(2000);light.properties.shadowSoftness.set(3);light.properties.shadowExtent.set(400);light.update(0);
    assert.ok(light.threeObj.color.b<light.threeObj.color.r);
    assert.equal(light.threeObj.shadow.radius,3);
    assert.equal(light.threeObj.shadow.camera.left,-200);
    light.properties.temperature.set(6500);light.update(0);
    assert.ok(light.threeObj.color.b>0.9);
  } finally {PZ.trapcode.lights.uninstall();}
});

test("compile hook preserves custom material callbacks and restores them on dispose and disable", () => {
  const {PZ,THREE}=setup();
  class Material {
    constructor(){this.listeners=new Map();}
    addEventListener(name,fn){this.listeners.set(name,fn);}
    removeEventListener(name,fn){if(this.listeners.get(name)===fn)this.listeners.delete(name);}
    dispose(){this.listeners.get('dispose')?.();}
  }
  const original=function () {};
  Material.prototype.onBeforeCompile=original;
  THREE.Material=Material;
  THREE.DataTexture=class {constructor(data,width,height){this.image={data,width,height};}dispose(){}};
  THREE.ShaderChunk={lights_pars_begin:'spotLight.decay'};
  THREE.ShaderLib={standard:{uniforms:{},fragmentShader:'standard'}};
  PZ.trapcode.lights.install(PZ);
  const m=new Material(), custom=function(shader){shader.uniforms.custom={value:42};};
  m.onBeforeCompile=custom;
  const shader={uniforms:{}};
  m.onBeforeCompile(shader);
  assert.equal(shader.uniforms.custom.value,42);
  assert.ok(shader.uniforms.zoidiumIESAtlas.value);
  assert.notEqual(m.onBeforeCompile.toString(),custom.toString(),'r91 program cache must see the patched compile key');
  m.dispose();assert.equal(m.onBeforeCompile,custom);assert.equal(m.listeners.size,0);
  const alive=new Material();alive.onBeforeCompile=custom;alive.onBeforeCompile({uniforms:{}});
  PZ.trapcode.lights.uninstall();
  assert.equal(Material.prototype.onBeforeCompile,original);
  assert.equal(alive.onBeforeCompile,custom);
  assert.equal(alive.listeners.size,0);
});

test("photometric capacity chooses the same saved addresses under reversed evaluation order", () => {
  const {PZ,THREE,Light}=setup();
  THREE.DataTexture=class {constructor(data,width,height){this.image={data,width,height};}dispose(){}};
  THREE.ShaderChunk={lights_pars_begin:'spotLight.decay'};THREE.ShaderLib={standard:{uniforms:{},fragmentShader:'standard'}};
  PZ.trapcode.lights.install(PZ);
  try {
    const lights=Array.from({length:17},(_,i)=>{const light=new Light();light.load({objectType:6});light.getAddress=()=>[i];return light;});
    // Only evaluate lights that fit the capacity; no warning is needed here.
    lights[0].update(0);
    const expected=lights.map(light=>light.iesSlot);
    for(const light of lights.slice().reverse().filter(light=>light.iesSlot!==undefined))light.update(9);
    assert.deepEqual(lights.map(light=>light.iesSlot),expected);
    assert.equal(lights.filter(light=>light.iesSlot!==undefined).length,16);
    assert.equal(new Set(lights.filter(light=>light.iesSlot!==undefined).map(light=>light.iesSlot)).size,16);
  }finally{PZ.trapcode.lights.uninstall();}
});

test("the lights of a replaced project do not take IES slots from the open project", () => {
  const {PZ,THREE,Light}=setup();
  THREE.DataTexture=class {constructor(data,width,height){this.image={data,width,height};}dispose(){}};
  THREE.ShaderChunk={lights_pars_begin:'spotLight.decay'};THREE.ShaderLib={standard:{uniforms:{},fragmentShader:'standard'}};
  PZ.project=class {};
  PZ.trapcode.lights.install(PZ);
  try {
    const make=(project,index,profile)=>{const light=new Light();light.load({objectType:6});light.properties.iesProfile.set(profile);
      light.getAddress=()=>[index];light.tryGetParentOfType=type=>type===PZ.project?project:null;return light;};
    const old=new PZ.project(),open=new PZ.project();
    const replaced=Array.from({length:16},(_,index)=>make(old,index,'Downlight'));
    replaced.forEach(light=>light.update(0));
    const light=make(open,99,'Uniform'),atlas=THREE.ShaderLib.standard.uniforms.zoidiumIESAtlas.value;
    light.update(0);
    assert.equal(light.iesSlot,0);
    const uniform=new Uint8Array(atlas.image.data);
    assert.equal(uniform[127*4],255);
    // A cached frame of the other project writes its own profile to the slot.
    replaced[0].update(0);
    assert.notDeepEqual(atlas.image.data,uniform);
    light.update(0);
    assert.deepEqual(atlas.image.data,uniform);
  }finally{PZ.trapcode.lights.uninstall();}
});

// The IES rows must use CM3's own option and file-row markup (div.editbox
// with select.pz-inputbox / actionbutton icon buttons), with no plugin-made
// widgets or inline chrome styles. The stored TEXT values stay compatible.
function stubStyle() {
  const map = {};
  return new Proxy({ get cssText() {
    return Object.entries(map).map(([key, value]) => key + ":" + value).join(";");
  } }, {
    get(target, key) { return key === "cssText" ? target.cssText : map[key]; },
    set(target, key, value) { map[key] = value; return true; },
    ownKeys: () => [],
    getOwnPropertyDescriptor: () => undefined,
  });
}

function stubElement(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [],
    attributes: {},
    className: "",
    value: "",
    title: "",
    innerText: "",
    files: [],
    clicked: false,
    onclick: null,
    onchange: null,
    dataset: {},
    setAttribute(name, value) { el.attributes[name] = value; },
    appendChild(child) { el.children.push(child); return child; },
    click() { el.clicked = true; },
  };
  let text = "";
  let style = stubStyle();
  Object.defineProperty(el, "textContent", {
    configurable: true,
    get: () => text,
    set: (value) => { text = value; if (value === "") el.children = []; },
  });
  Object.defineProperty(el, "style", {
    configurable: true,
    get: () => style,
    // Browsers forward `el.style = "..."` to cssText; mirror that here.
    set: (css) => {
      style = stubStyle();
      String(css).split(";").forEach((pair) => {
        const at = pair.indexOf(":");
        if (at > 0) style[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
      });
    },
  });
  return el;
}

function stubIESOwner() {
  const store = { iesProfile: "Downlight", iesData: "", iesFilename: "" };
  const owner = { properties: {} };
  for (const key of Object.keys(store)) {
    owner.properties[key] = {
      parentObject: owner,
      get: () => store[key],
      set: (value) => { store[key] = value; },
      getAddress: () => ["test", key],
    };
  }
  return { owner, store };
}

test("IES Profile renders CM3's own option markup and IES File renders a CM3 file row", async () => {
  const { PZ } = setup();
  PZ.ui = { generateIcon(name) { const svg = stubElement("svg"); svg.iconName = name; return svg; } };
  const registrations = new Map();
  globalThis.ZoidiumPluginApis = { propertyControls: { register(id, spec) {
    registrations.set(id, spec);
    return () => registrations.delete(id);
  } } };
  try {
    PZ.trapcode.lights.install(PZ);
    assert.equal(registrations.get("trapcode-suite/ies-file").type, PZ.property.type.TEXT);
    assert.equal(registrations.get("trapcode-suite/ies-file-row").type, PZ.property.type.TEXT);
    const doc = { createElement: stubElement };
    const context = { document: doc, PZ };
    const { owner, store } = stubIESOwner();

    const profileRow = registrations.get("trapcode-suite/ies-file").create(owner.properties.iesProfile, context);
    assert.ok(profileRow.className.split(" ").includes("editbox"));
    assert.equal(profileRow.children.length, 1);
    const select = profileRow.children[0];
    assert.equal(select.tagName, "SELECT");
    assert.ok(select.className.split(" ").includes("pz-inputbox"));
    assert.deepEqual(Object.keys(select.style), [], "no inline styles on the CM3 dropdown");
    assert.deepEqual(select.children.map((option) => option.value), ["Uniform", "Downlight", "Wall wash"]);
    assert.equal(select.value, "Downlight");
    // A loaded file joins the options; picking a preset keeps the file text.
    store.iesFilename = "stage.ies";
    store.iesData = iesFixture;
    profileRow.pz_refresh();
    assert.deepEqual(select.children.map((option) => option.value), ["Uniform", "Downlight", "Wall wash", "stage.ies"]);
    select.value = "Uniform";
    select.onchange();
    assert.equal(store.iesProfile, "Uniform");
    assert.equal(store.iesData, iesFixture, "preset keeps the loaded file data");
    assert.equal(store.iesFilename, "stage.ies");

    const fileRow = registrations.get("trapcode-suite/ies-file-row").create(owner.properties.iesFilename, context);
    assert.ok(fileRow.className.split(" ").includes("editbox"));
    assert.equal(fileRow.children.length, 4);
    const [input, load, remove, label] = fileRow.children;
    assert.equal(input.tagName, "INPUT");
    assert.equal(input.attributes.type, "file");
    assert.equal(input.attributes.accept, ".ies");
    assert.equal(load.tagName, "BUTTON");
    assert.ok(load.className.split(" ").includes("actionbutton"), "no plugin-made Load button");
    assert.equal(remove.className, "actionbutton");
    assert.equal(load.children[0].iconName, "load");
    assert.equal(remove.children[0].iconName, "remove");
    load.onclick();
    assert.equal(input.clicked, true, "folder button opens the file chooser");
    assert.equal(label.innerText, "stage.ies");
    assert.equal(label.title, "stage.ies");
    // Loading a file stores its name, text and profile in one edit.
    input.files = [{ name: "rig.ies", size: 100, text: async () => iesFixture }];
    await input.onchange();
    assert.equal(store.iesProfile, "rig.ies");
    assert.equal(store.iesData, iesFixture);
    assert.equal(store.iesFilename, "rig.ies");
    assert.deepEqual(select.children.map((option) => option.value),
      ["Uniform", "Downlight", "Wall wash", "rig.ies"], "file load refreshes the profile dropdown");
    assert.equal(select.value, "rig.ies");
    // An invalid file leaves the stored properties alone.
    input.files = [{ name: "broken.ies", size: 10, text: async () => "not an IES file" }];
    await input.onchange();
    assert.equal(store.iesProfile, "rig.ies");
    assert.equal(store.iesData, iesFixture);
    // Removing the active file falls back to Downlight; otherwise the preset stays.
    remove.onclick();
    assert.equal(store.iesProfile, "Downlight");
    assert.equal(store.iesData, "");
    assert.equal(store.iesFilename, "");
    assert.deepEqual(select.children.map((option) => option.value),
      ["Uniform", "Downlight", "Wall wash"], "removal drops the file from the profile dropdown");
    fileRow.pz_refresh();
    assert.equal(label.innerText, "(none)");
    store.iesProfile = "Uniform";
    store.iesFilename = "rig.ies";
    remove.onclick();
    assert.equal(store.iesProfile, "Uniform");
    assert.equal(store.iesFilename, "");
    // Long names truncate like CM3's file rows.
    store.iesFilename = "a-very-long-fixture-name.ies";
    fileRow.pz_refresh();
    assert.equal(label.innerText, "a-very-long-fixtu...");
    assert.equal(label.title, "a-very-long-fixture-name.ies");
  } finally {
    PZ.trapcode.lights.uninstall();
    delete globalThis.ZoidiumPluginApis;
  }
  assert.equal(registrations.size, 0, "disable unregisters both IES controls");
});

test("IES Filename is a visible file row and stored keys stay compatible", () => {
  const { PZ, Light } = setup();
  PZ.trapcode.lights.install(PZ);
  try {
    const light = new Light();
    light.load({ objectType: 6 });
    assert.equal(light.properties.iesProfile.definition.zoidiumControl, "trapcode-suite/ies-file");
    assert.equal(light.properties.iesFilename.definition.zoidiumControl, "trapcode-suite/ies-file-row");
    assert.equal(light.properties.iesFilename.definition.name, "IES File");
    assert.notEqual(light.properties.iesFilename.definition.visible, false);
    assert.equal(light.properties.iesData.definition.visible, false, "IES Data stays hidden");
    assert.equal(light.properties.iesProfile.get(), "Downlight");
    assert.equal(light.properties.iesFilename.get(), "");
    // Saved projects without the new row still load.
    const saved = new Light();
    saved.load({ objectType: 6, properties: { name: "Old", iesProfile: "stage.ies", iesData: iesFixture } });
    assert.equal(saved.properties.iesProfile.get(), "stage.ies");
    assert.equal(saved.properties.iesData.get(), iesFixture);
    assert.equal(saved.properties.iesFilename.get(), "");
  } finally {
    PZ.trapcode.lights.uninstall();
  }
});

function compileHookMaterials() {
  const { PZ, THREE } = setup();
  THREE.Material ||= class {};
  THREE.ShaderChunk ||= {};
  THREE.ShaderChunk.lights_pars_begin = "float angleCos = dot( directLight.direction, spotLight.direction ); spotLight.decay";
  THREE.ShaderLib ||= {};
  THREE.DataTexture.prototype.dispose ||= function () {};
  PZ.trapcode.lights.install(PZ);
  assert.ok(Object.getOwnPropertyDescriptor(THREE.Material.prototype, "onBeforeCompile")?.get,
    "Enabling the suite must install the compile hook");
  return { PZ, THREE };
}

test("the photometry compile hook does not keep materials alive", async () => {
  require("node:v8").setFlagsFromString("--expose-gc");
  const collect = require("node:vm").runInNewContext("gc");
  const { THREE, PZ } = compileHookMaterials();
  const references = (() => Array.from({ length: 50 }, () => {
    const material = new THREE.Material();
    assert.equal(typeof material.onBeforeCompile, "function");
    return new WeakRef(material);
  }))();
  for (let round = 0; round < 12 && references.some(ref => ref.deref()); round++) {
    await new Promise(setImmediate);
    collect();
  }
  assert.equal(references.filter(ref => ref.deref()).length, 0);
  PZ.trapcode.lights.uninstall();
});

test("removing the photometry hook still restores a live material's own callback", () => {
  const { THREE, PZ } = compileHookMaterials();
  const material = new THREE.Material();
  const own = () => {};
  material.onBeforeCompile = own;
  assert.notEqual(material.onBeforeCompile, own);
  const plain = new THREE.Material();
  assert.equal(typeof plain.onBeforeCompile, "function");
  PZ.trapcode.lights.uninstall();
  assert.equal(material.onBeforeCompile, own);
  assert.equal(Object.getOwnPropertyDescriptor(THREE.Material.prototype, "onBeforeCompile")?.get, undefined);
});

function shadowCasters(root) {
  const out = [];
  const walk = (node) => {
    if (node.castShadow) out.push(node);
    for (const child of node.children || []) walk(child);
  };
  walk(root);
  return out;
}

test("the Area fallback never renders nine shadow maps and keeps one centre sample", () => {
  const { PZ, THREE } = setup();
  PZ.trapcode.lights.install(PZ);
  try {
    const area = new PZ.object3d.light();
    area.load({ objectType: 4, properties: { width: 40, height: 20 } });
    const root = area.threeObj;
    assert.ok(root instanceof THREE.PointLight);
    assert.equal(root.areaSamples.length, 9);
    area.update(0);
    assert.equal(shadowCasters(root).length, 0, "a fallback Area casts no shadows by default");

    root.castShadow = true;
    area.update(0);
    assert.equal(root.castShadow, false, "the zero-intensity point root never casts a cube map");
    const casters = shadowCasters(root);
    assert.equal(casters.length, 1, "one shadow map is enough for a rectangle");
    assert.equal(casters[0], root.areaSamples[4], "the centre sample carries the shadow");
    assert.deepEqual([casters[0].shadow.mapSize.width, casters[0].shadow.mapSize.height], [1024, 1024]);

    for (const sample of root.areaSamples) sample.castShadow = true;
    area.update(0);
    const clamped = shadowCasters(root);
    assert.equal(clamped.length, 1, "stray per-sample shadow flags collapse to the centre");
    assert.equal(clamped[0], root.areaSamples[4]);

    root.castShadow = false;
    root.areaSamples[4].castShadow = false;
    area.update(0);
    assert.equal(shadowCasters(root).length, 0, "turning the request off returns to no shadow pass");
  } finally {
    PZ.trapcode.lights.uninstall();
  }
});

test("an unchanged directional shadow coverage does not rebuild its projection", () => {
  const { PZ } = setup();
  PZ.trapcode.lights.install(PZ);
  try {
    const sun = new PZ.object3d.light();
    sun.load({ objectType: 3, properties: { name: "Infinite", decay: 1 } });
    const shadow = sun.threeObj.shadow;
    let updates = 0;
    shadow.camera = { updateProjectionMatrix() { updates += 1; } };
    sun.update(0);
    assert.equal(updates, 1, "the first frame applies the coverage");
    assert.equal(shadow.camera.left, -100);
    assert.equal(shadow.camera.right, 100);
    assert.equal(shadow.radius, 1);
    sun.update(1);
    assert.equal(updates, 1, "an unchanged coverage keeps the projection");
    sun.properties.shadowExtent.set(400);
    sun.update(2);
    assert.equal(updates, 2, "a new coverage updates the projection");
    assert.equal(shadow.camera.right, 200);
    sun.properties.shadowSoftness.set(4);
    sun.update(3);
    assert.equal(updates, 3);
    assert.equal(shadow.radius, 4);
    sun.update(4);
    assert.equal(updates, 3);
  } finally {
    PZ.trapcode.lights.uninstall();
  }
});
