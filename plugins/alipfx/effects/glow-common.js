"use strict";

// Shared multi-pass glow renderer for the Afterzoid S_Glow and Deep Glow
// effects. A bright pass feeds a half-size downsample chain; a tent-filter
// upsample chain mixes the levels, and one full-size pass composites the glow
// with the source. Render targets are created on first draw and released on
// unload.
const S_TABLE = [
  [10, 0.048, 0.952, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [20, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0],
  [40, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
  [80, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
  [120, 0, 0, 0, 0, 0.3419, 0.6581, 0, 0, 0, 0, 0],
  [180, 0, 0, 0, 0, 0, 0.8031, 0.1969, 0, 0, 0, 0],
  [260, 0, 0, 0, 0, 0, 0.2024, 0.7976, 0, 0, 0, 0],
  [400, 0, 0, 0, 0, 0, 0, 0.6374, 0.3626, 0, 0, 0],
  [600, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
  [900, 0, 0, 0, 0, 0, 0, 0, 0.4431, 0.5569, 0, 0],
];
const D_TABLE = [
  [10, 0.1364, 0.5883, 0.2753, 0, 0, 0, 0, 0, 0, 0, 0],
  [20, 0.0674, 0, 0.7417, 0.1909, 0, 0, 0, 0, 0, 0, 0],
  [40, 0, 0.0283, 0, 0.9717, 0, 0, 0, 0, 0, 0, 0],
  [80, 0, 0.0428, 0, 0, 0.9572, 0, 0, 0, 0, 0, 0],
  [120, 0.0412, 0, 0, 0.0681, 0.1079, 0.7828, 0, 0, 0, 0, 0],
  [200, 0.0389, 0, 0, 0.0197, 0, 0.4391, 0.5023, 0, 0, 0, 0],
  [350, 0.0274, 0, 0, 0.0304, 0.0019, 0, 0.6312, 0.3091, 0, 0, 0],
  [500, 0.021, 0, 0, 0, 0.0373, 0.0829, 0.019, 0.8398, 0, 0, 0],
  [700, 0.0221, 0, 0, 0, 0.041, 0, 0, 0.6279, 0.309, 0, 0],
  [1000, 0.0185, 0, 0, 0, 0, 0.0456, 0.0768, 0.0205, 0.8387, 0, 0],
];

function sampleWeights(table, radius) {
  const r = Math.max(Number(radius) || 0, 0.001);
  let a = table[0], b = table[0], f = 0;
  if (r >= table[table.length - 1][0]) a = b = table[table.length - 1];
  else if (r > table[0][0]) {
    for (let i = 0; i < table.length - 1; i += 1) {
      if (r <= table[i + 1][0]) {
        a = table[i]; b = table[i + 1];
        f = (Math.log(r) - Math.log(a[0])) / (Math.log(b[0]) - Math.log(a[0]));
        break;
      }
    }
  }
  const w = new Array(11);
  let sum = 0;
  for (let i = 0; i < 11; i += 1) {
    w[i] = a[i + 1] * (1 - f) + b[i + 1] * f;
    sum += w[i];
  }
  for (let i = 0; i < 11; i += 1) w[i] /= sum;
  return w;
}

const VERTEX = "varying vec2 vUv;\nvoid main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}";
const EDGE = `
uniform vec2 uRot;
uniform float uAspect;
uniform float uEdge;
float mirror(float x){x=mod(x,2.0);return x<=1.0?x:2.0-x;}
bool edgeUv(inout vec2 uv){
  if(uEdge<0.5){if(uv.x<0.0||uv.x>1.0||uv.y<0.0||uv.y>1.0)return false;}
  else if(uEdge<1.5)uv=vec2(mirror(uv.x),mirror(uv.y));
  else uv=clamp(uv,vec2(0.0),vec2(1.0));
  return true;
}
vec2 rot(vec2 d){
  return vec2(uRot.x*d.x-uRot.y*d.y/uAspect,uRot.y*uAspect*d.x+uRot.x*d.y);
}
vec4 tap(sampler2D tex,vec2 uv){
  if(!edgeUv(uv))return vec4(0.0);
  return texture2D(tex,uv);
}
`;
const COMMON = EDGE + `
vec4 tent(sampler2D tex,vec2 uv,vec2 halfTexel){
  vec2 rx=rot(vec2(halfTexel.x,0.0)),ry=rot(vec2(0.0,halfTexel.y));
  return 0.25*(tap(tex,uv+rx+ry)+tap(tex,uv+rx-ry)+tap(tex,uv-rx+ry)+tap(tex,uv-rx-ry));
}
`;
const BRIGHT_S = `precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform vec2 uUvScale;
uniform vec2 uLayerSize;
uniform float uThreshold;
uniform vec3 uThresholdAdd;
uniform float uGlowFromAlpha;
` + EDGE + `
vec3 seed(vec4 s){
  float gf=clamp(uGlowFromAlpha,0.0,1.0);
  vec3 thr=max(vec3(uThreshold)+uThresholdAdd,vec3(0.0));
  vec3 rgb=max(s.rgb-thr,vec3(0.0));
  return mix(rgb,vec3(max(s.a-thr.r,0.0)),gf);
}
vec3 take(vec2 uv){
  if(!edgeUv(uv))return vec3(0.0);
  return seed(texture2D(tDiffuse,uv*uUvScale));
}
void main(){
  vec2 d=0.5/uLayerSize;
  vec3 c=take(vUv+vec2(d.x,d.y))+take(vUv+vec2(-d.x,d.y))
    +take(vUv+vec2(d.x,-d.y))+take(vUv+vec2(-d.x,-d.y));
  gl_FragColor=vec4(c*0.25,1.0);
}`;
const BRIGHT_D = `precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform vec2 uUvScale;
uniform vec2 uLayerSize;
uniform float uThreshold;
uniform float uSoftKnee;
` + EDGE + `
float luma(vec3 c){return dot(c,vec3(0.2126,0.7152,0.0722));}
vec3 bright(vec3 c){
  float y=luma(c),knee=max(uSoftKnee,0.0001);
  return max(c-vec3(uThreshold),0.0)*smoothstep(uThreshold-knee,uThreshold+knee,y);
}
vec3 take(vec2 uv){
  if(!edgeUv(uv))return vec3(0.0);
  return bright(texture2D(tDiffuse,uv*uUvScale).rgb);
}
void main(){
  vec2 d=0.5/uLayerSize;
  vec3 c=take(vUv+vec2(d.x,d.y))+take(vUv+vec2(-d.x,d.y))
    +take(vUv+vec2(d.x,-d.y))+take(vUv+vec2(-d.x,-d.y));
  gl_FragColor=vec4(c*0.25,1.0);
}`;
const DOWN = `precision highp float;
varying vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uSourceTexel;
` + EDGE + `
void main(){
  vec2 rx=rot(vec2(uSourceTexel.x,0.0)),ry=rot(vec2(0.0,uSourceTexel.y));
  vec4 c=tap(uSource,vUv+rx+ry)+tap(uSource,vUv+rx-ry)
    +tap(uSource,vUv-rx+ry)+tap(uSource,vUv-rx-ry);
  gl_FragColor=vec4(c.rgb*0.25,1.0);
}`;
const BORDER = `precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform vec2 uUvScale;
void main(){
  float a=texture2D(tDiffuse,vec2(0.004,0.004)*uUvScale).a
    +texture2D(tDiffuse,vec2(0.5,0.004)*uUvScale).a
    +texture2D(tDiffuse,vec2(0.996,0.004)*uUvScale).a
    +texture2D(tDiffuse,vec2(0.004,0.5)*uUvScale).a
    +texture2D(tDiffuse,vec2(0.996,0.5)*uUvScale).a
    +texture2D(tDiffuse,vec2(0.004,0.996)*uUvScale).a
    +texture2D(tDiffuse,vec2(0.5,0.996)*uUvScale).a
    +texture2D(tDiffuse,vec2(0.996,0.996)*uUvScale).a;
  gl_FragColor=vec4(a*0.125);
}`;
const UP = `precision highp float;
varying vec2 vUv;
uniform sampler2D uLow;
uniform sampler2D uCurrent;
uniform vec2 uLowHalfTexel;
uniform vec3 uLowWeight;
uniform vec3 uCurrentWeight;
` + COMMON + `
void main(){
  vec4 low=tent(uLow,vUv,uLowHalfTexel);
  vec4 cur=tap(uCurrent,vUv);
  gl_FragColor=vec4(low.rgb*uLowWeight+cur.rgb*uCurrentWeight,1.0);
}`;
const STREAK = `precision highp float;
varying vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uStreakMax;
uniform float uWeightK;
` + EDGE + `
void main(){
  vec3 sum=vec3(0.0);float wsum=0.0;
  for(int i=0;i<16;i++){
    float t=(float(i)+0.5)/16.0,w=1.0/(1.0+uWeightK*t);
    sum+=(tap(uSource,vUv+t*uStreakMax).rgb+tap(uSource,vUv-t*uStreakMax).rgb)*w;
    wsum+=2.0*w;
  }
  gl_FragColor=vec4(sum/max(wsum,0.0001),1.0);
}`;
const COMPOSITE_S = `precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform sampler2D uGlow;
uniform vec2 uUvScale;
uniform vec2 uGlowSize;
uniform vec3 uGlowScale;
uniform vec3 uColor;
uniform float uBrightness,uShow,uCombine,uAffectAlpha,uGlowUnderSource,uSourceOpacity;
uniform float uThreshold,uGlowFromAlpha;
uniform vec3 uThresholdAdd;
uniform float uTime,uAtmosAmp,uAtmosFreq,uAtmosDetail,uAtmosSeed,uAtmosSpeed;
` + COMMON + `
float sat(float x){return clamp(x,0.0,1.0);}
float luma(vec3 c){return dot(c,vec3(0.2126,0.7152,0.0722));}
vec3 seed(vec4 s){
  float gf=sat(uGlowFromAlpha);
  vec3 thr=max(vec3(uThreshold)+uThresholdAdd,vec3(0.0));
  vec3 rgb=max(s.rgb-thr,vec3(0.0));
  return mix(rgb,vec3(max(s.a-thr.r,0.0)),gf);
}
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  float a=hash(i),b=hash(i+vec2(1.0,0.0)),c=hash(i+vec2(0.0,1.0)),d=hash(i+vec2(1.0,1.0));
  vec2 u=f*f*(3.0-2.0*f);
  return mix(mix(a,b,u.x),mix(c,d,u.x),u.y);
}
float fbm(vec2 p,float detail){
  float v=0.0,a=0.5,gain=mix(0.35,0.6,sat(detail)),lac=mix(1.8,2.5,sat(detail));
  for(int i=0;i<5;i++){v+=a*noise(p);p=p*lac+vec2(17.13,31.71);a*=gain;}
  return v;
}
float atmosphere(vec2 uv){
  if(uAtmosAmp<=0.0)return 1.0;
  float t=uTime*uAtmosSpeed*0.15;
  vec2 p=uv*max(uAtmosFreq,0.0001)*3.0+vec2(uAtmosSeed*37.17,uAtmosSeed*91.73)+vec2(t,-t*0.77);
  float baseN=fbm(p,uAtmosDetail);
  float fineN=fbm(p*mix(1.6,3.4,sat(uAtmosDetail))+11.7,1.0);
  float n=mix(baseN,fineN,sat(uAtmosDetail));
  return max(1.0+uAtmosAmp*((n-0.5)*2.0),0.0);
}
vec3 combine(vec3 base,vec3 glow){
  if(uCombine<0.5)return base*glow;
  if(uCombine<1.5)return base+glow;
  if(uCombine<2.5)return 1.0-(1.0-base)*(1.0-glow);
  if(uCombine<3.5)return abs(base-glow);
  return mix(2.0*base*glow,1.0-2.0*(1.0-base)*(1.0-glow),step(vec3(0.5),base));
}
void main(){
  vec4 src=texture2D(tDiffuse,vUv*uUvScale);
  if(uShow>0.5){
    float tv=sat(luma(seed(src)));
    gl_FragColor=vec4(vec3(tv),1.0);
    return;
  }
  vec3 glow=tent(uGlow,vUv,0.5/uGlowSize).rgb*uGlowScale*uColor*uBrightness*atmosphere(vUv);
  float srcOpacity=sat(uSourceOpacity),srcAlpha=src.a*srcOpacity;
  vec3 srcVisible=src.rgb*srcOpacity;
  vec3 over=combine(srcVisible,glow);
  vec3 under=mix(glow,srcVisible,srcAlpha);
  vec3 result=mix(over,under,sat(uGlowUnderSource));
  float glowAlpha=max(max(glow.r,glow.g),glow.b)*max(uAffectAlpha,0.0);
  gl_FragColor=vec4(result,max(srcAlpha,sat(glowAlpha)));
}`;
const COMPOSITE_D = `precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform sampler2D uGlow;
uniform sampler2D uStreak;
uniform sampler2D uBorderTex;
uniform float uNorm;
uniform vec2 uUvScale;
uniform vec2 uGlowSize;
uniform vec2 uStreakSize;
uniform vec3 uGlowScale;
uniform vec3 uColorInner;
uniform vec3 uColorOuter;
uniform float uStreaks,uIntensity,uSaturation,uVignette,uTintMode,uTintBlend;
` + COMMON + `
float sat(float x){return clamp(x,0.0,1.0);}
float luma(vec3 c){return dot(c,vec3(0.2126,0.7152,0.0722));}
vec3 blendOverlay(vec3 base,vec3 blend){
  return mix(2.0*base*blend,1.0-2.0*(1.0-base)*(1.0-blend),step(vec3(0.5),base));
}
vec3 blendSoftLight(vec3 base,vec3 blend){
  vec3 d=step(vec3(0.5),blend);
  vec3 low=base-(1.0-2.0*blend)*base*(1.0-base);
  vec3 high=base+(2.0*blend-1.0)*(sqrt(max(base,0.0))-base);
  return mix(low,high,d);
}
vec3 tint(vec3 glow){
  if(uTintMode<0.5)return glow;
  vec3 inner=clamp(uColorInner,0.0,1.0);
  vec3 t=uTintMode<1.5?inner:mix(inner,clamp(uColorOuter,0.0,1.0),0.65);
  if(uTintBlend<0.5)return glow*t;
  if(uTintBlend<1.5)return blendOverlay(glow,t);
  return blendSoftLight(glow,t);
}
void main(){
  vec4 centerTex=texture2D(tDiffuse,vUv*uUvScale);
  vec3 glow=tent(uGlow,vUv,0.5/uGlowSize).rgb*uGlowScale;
  if(uStreaks>0.0)glow+=tent(uStreak,vUv,0.5/uStreakSize).rgb*uStreaks*0.5;
  if(uNorm<0.999){
    float borderA=texture2D(uBorderTex,vec2(0.5)).a;
    glow*=mix(1.0,uNorm,1.0-borderA);
  }
  glow*=max(uIntensity,0.0)*1.5;
  vec3 tinted=tint(glow);
  tinted=tinted/(1.0+tinted);
  vec3 outCol=centerTex.rgb+tinted;
  float y=luma(outCol);
  outCol=mix(vec3(y),outCol,max(uSaturation,0.0));
  vec2 p=vUv-0.5;
  outCol*=1.0-max(uVignette,0.0)*smoothstep(0.08,0.80,dot(p,p));
  outCol=clamp(outCol,0.0,1.0);
  float glowAlpha=clamp(luma(glow)*3.0,0.0,1.0);
  gl_FragColor=vec4(outCol,max(centerTex.a,glowAlpha));
}`;

function number(name, value) {
  return { dynamic: true, name, type: PZ.property.type.NUMBER, value };
}
function option(name, value, items) {
  return { dynamic: true, name, type: PZ.property.type.OPTION, value, items };
}
function color(name, value) {
  return {
    dynamic: true, group: true, name, type: PZ.property.type.COLOR,
    objects: ["R", "G", "B"].map((channel, i) => ({
      dynamic: true, name: channel, type: PZ.property.type.NUMBER,
      value: value[i], min: 0, max: 1,
    })),
  };
}

module.exports = function createGlow(effect, deep) {
  effect.defaultName = deep ? "Deep Glow" : "S_Glow";
  effect.propertyDefinitions = deep ? {
    enabled: option("Enabled", 1, "off;on"),
    Radius: number("Radius", 1000),
    Intensity: number("Intensity", 10),
    Threshold: number("Threshold", 0),
    SoftKnee: number("SoftKnee", 0.5),
    Streaks: number("Streaks", 0),
    Chromatic: number("Chromatic", 0),
    Saturation: number("Saturation", 0.8),
    Vignette: number("Vignette", 0.6),
    Aspect_Ratio: number("Aspect Ratio", 1),
    Aspect_Angle: number("Aspect Angle", 0),
    Tint_Mode: option("Tint Mode", 0, "None;Solid;Gradient"),
    Tint_Blend_Mode: option("Tint Blend Mode", 0, "Multiply;Overlay;Soft light"),
    Color_Inner: color("Color Inner", [1, 0, 0]),
    Color_Outer: color("Color Outer", [1, 0.5019607843137255, 0]),
  } : {
    enabled: option("Enabled", 1, "off;on"),
    Brightness: number("Brightness", 69.2),
    Color: color("Color", [1, 1, 1]),
    Threshold: number("Threshold", 0),
    Threshold_Add_Color: color("Threshold Add Color", [0, 0, 0]),
    Glow_Width: number("Glow Width", 179.6),
    Width_X: number("Width X", 1),
    Width_Y: number("Width Y", 1),
    Width_Red: number("Width Red", 1),
    Width_Green: number("Width Green", 1.2),
    Width_Blue: number("Width Blue", 1.4),
    Show: option("Show", 0, "Result;Threshold"),
    Combine: option("Combine", 2, "Multiply;Add;Screen;Difference;Overlay"),
    Edge_Mode: option("Edge Mode", 1, "Transparent;Reflect"),
    Affect_Alpha: option("Affect Alpha", 1, "off;on"),
    Glow_From_Alpha: option("Glow From Alpha", 0, "off;on"),
    Glow_Under_Source: option("Glow Under Source", 0, "off;on"),
    Source_Opacity: number("Source Opacity", 1),
    time: number("time", 0),
    Atmosphere_Amp: number("Atmosphere Amp", 0),
    Atmosphere_Freq: number("Atmosphere Freq", 1),
    Atmosphere_Detail: number("Atmosphere Detail", 0.6),
    Atmosphere_Seed: number("Atmosphere Seed", 0.12),
    Atmosphere_Speed: number("Atmosphere Speed", 1),
  };
  effect.properties.addAll(effect.propertyDefinitions, effect);

  let state = null;
  effect.load = async function (data) {
    if (state) state.dispose();
    const common = {
      uRot: { value: new THREE.Vector2(1, 0) },
      uAspect: { value: 1 },
      uEdge: { value: 2 },
    };
    const makeMat = (fragmentShader, uniforms) => new THREE.ShaderMaterial({
      uniforms: Object.assign({}, common, uniforms),
      vertexShader: VERTEX, fragmentShader,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    const vec2 = () => ({ value: new THREE.Vector2(1, 1) });
    const vec3 = () => ({ value: new THREE.Vector3() });
    const mats = [];
    const mat = (shader, uniforms) => { const m = makeMat(shader, uniforms); mats.push(m); return m; };
    const bright = mat(deep ? BRIGHT_D : BRIGHT_S, deep ? {
      tDiffuse: { value: null }, uUvScale: vec2(), uLayerSize: vec2(),
      uThreshold: { value: 0 }, uSoftKnee: { value: 0.5 },
    } : {
      tDiffuse: { value: null }, uUvScale: vec2(), uLayerSize: vec2(),
      uThreshold: { value: 0 }, uThresholdAdd: vec3(), uGlowFromAlpha: { value: 0 },
    });
    const down = mat(DOWN, { uSource: { value: null }, uSourceTexel: vec2() });
    const up = mat(UP, {
      uLow: { value: null }, uCurrent: { value: null }, uLowHalfTexel: vec2(),
      uLowWeight: vec3(), uCurrentWeight: vec3(),
    });
    const streak = deep ? mat(STREAK, {
      uSource: { value: null }, uStreakMax: vec2(), uWeightK: { value: 0 },
    }) : null;
    const border = deep ? mat(BORDER, { tDiffuse: { value: null }, uUvScale: vec2() }) : null;
    const composite = mat(deep ? COMPOSITE_D : COMPOSITE_S, deep ? {
      tDiffuse: { value: null }, uGlow: { value: null }, uStreak: { value: null },
      uBorderTex: { value: null }, uNorm: { value: 1 },
      uUvScale: vec2(), uGlowSize: vec2(), uStreakSize: vec2(), uGlowScale: vec3(),
      uColorInner: vec3(), uColorOuter: vec3(),
      uStreaks: { value: 0 }, uIntensity: { value: 0 }, uSaturation: { value: 0 },
      uVignette: { value: 0 }, uTintMode: { value: 0 }, uTintBlend: { value: 0 },
    } : {
      tDiffuse: { value: null }, uGlow: { value: null }, uUvScale: vec2(),
      uGlowSize: vec2(), uGlowScale: vec3(), uColor: vec3(),
      uBrightness: { value: 0 }, uShow: { value: 0 }, uCombine: { value: 0 },
      uAffectAlpha: { value: 0 }, uGlowUnderSource: { value: 0 }, uSourceOpacity: { value: 0 },
      uThreshold: { value: 0 }, uThresholdAdd: vec3(), uGlowFromAlpha: { value: 0 },
      uTime: { value: 0 }, uAtmosAmp: { value: 0 }, uAtmosFreq: { value: 0 },
      uAtmosDetail: { value: 0 }, uAtmosSeed: { value: 0 }, uAtmosSpeed: { value: 0 },
    });
    const scene = new THREE.Scene();
    const camera = new THREE.Camera();
    const geometry = new THREE.PlaneBufferGeometry(2, 2);
    const quad = new THREE.Mesh(geometry, null);
    quad.frustumCulled = false;
    scene.add(quad);
    const targets = new Map();
    let halfFloat = null;
    const target = (key, width, height, renderer) => {
      let t = targets.get(key);
      if (t && (t.width !== width || t.height !== height)) {
        t.dispose();
        targets.delete(key);
        t = null;
      }
      if (!t) {
        if (halfFloat === null) {
          const ext = renderer.extensions;
          halfFloat = !!(ext.get("OES_texture_half_float") && ext.get("OES_texture_half_float_linear") && ext.get("EXT_color_buffer_half_float"));
        }
        t = ZoidiumPluginApis.gl.createRenderTarget(THREE, width, height, {
          minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
          format: THREE.RGBAFormat, type: halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
          depthBuffer: false, stencilBuffer: false,
        });
        targets.set(key, t);
      }
      return t;
    };
    const draw = (renderer, material, output) => {
      quad.material = material;
      renderer.render(scene, camera, output, true);
    };
    const cached = {};
    state = {
      common, bright, down, up, streak, border, composite, scene, camera, geometry, quad, targets, cached,
      dispose() {
        for (const t of targets.values()) t.dispose();
        targets.clear();
        for (const m of mats) m.dispose();
        geometry.dispose();
      },
    };
    this._glowState = state;
    this.pass = {
      enabled: true, needsSwap: true, clear: false, renderToScreen: false,
      uniforms: { uvScale: vec2() },
      render: (renderer, writeBuffer, readBuffer) => {
        const c = cached, st = state;
        const uv = this.pass.uniforms.uvScale.value;
        const lw = Math.max(1, Math.round(readBuffer.width * uv.x));
        const lh = Math.max(1, Math.round(readBuffer.height * uv.y));
        let ref = [lw, lh];
        try {
          const r = this.parentLayer && this.parentLayer.properties.resolution.get();
          if (r && r[0] > 0 && r[1] > 0) ref = r;
        } catch (_error) { /* detached preview */ }
        const sx = lw / ref[0], sy = lh / ref[1];
        const aspect = lw / lh;
        let weights, ax = 1, ay = 1, rotation = null;
        if (deep) {
          const spread = Math.max(c.Radius, 0) * 0.5;
          const ar = Math.max(c.Aspect_Ratio, 0.0001);
          const rho = Math.max(1e-4, ar * sx / sy);
          ax = 1 / Math.sqrt(rho); ay = Math.sqrt(rho);
          const rad = spread * Math.sqrt(ar * sx * sy);
          const k = 0.2 * Math.min(1, Math.max(0, c.Chromatic));
          const wr = sampleWeights(D_TABLE, rad * (1 + k));
          const wg = sampleWeights(D_TABLE, rad);
          const wb = sampleWeights(D_TABLE, rad * (1 - k));
          weights = new Array(11);
          for (let l = 0; l < 11; l += 1) weights[l] = [wr[l], wg[l], wb[l]];
          const a = c.Aspect_Angle * Math.PI / 180;
          if (Math.abs(c.Aspect_Angle) > 1e-6) rotation = [Math.cos(a), Math.sin(a)];
        } else {
          const base = Math.max(c.Glow_Width, 0);
          const wx = Math.max(c.Width_X, 0), wy = Math.max(c.Width_Y, 0);
          const rho = Math.max(1e-4, (wx * sx) / Math.max(wy * sy, 1e-4));
          ax = 1 / Math.sqrt(rho); ay = Math.sqrt(rho);
          const geom = base * Math.sqrt(wx * wy * sx * sy);
          const wr = sampleWeights(S_TABLE, geom * Math.max(c.Width_Red, 0));
          const wg = sampleWeights(S_TABLE, geom * Math.max(c.Width_Green, 0));
          const wb = sampleWeights(S_TABLE, geom * Math.max(c.Width_Blue, 0));
          weights = new Array(11);
          for (let l = 0; l < 11; l += 1) weights[l] = [wr[l], wg[l], wb[l]];
        }
        // Find the deepest level that carries weight.
        let maxL = 0;
        for (let l = 0; l < 11; l += 1) {
          if (weights[l][0] + weights[l][1] + weights[l][2] > 1e-5) maxL = l;
        }
        const axd = Math.max(0.5, Math.min(2, ax)), ayd = Math.max(0.5, Math.min(2, ay));
        const sizes = [[Math.max(1, Math.round(lw / 2)), Math.max(1, Math.round(lh / 2))]];
        let last = 0;
        for (let l = 1; l <= maxL; l += 1) {
          const prev = sizes[l - 1];
          if (prev[0] <= 1 && prev[1] <= 1) break;
          const f = 1 << (l + 1);
          sizes.push([
            Math.max(1, Math.round(lw * (l === 0 ? 1 : axd) / f)) || 1,
            Math.max(1, Math.round(lh * (l === 0 ? 1 : ayd) / f)) || 1,
          ]);
          last = l;
        }
        if (last < maxL) {
          for (let l = last + 1; l <= maxL; l += 1) {
            weights[last][0] += weights[l][0];
            weights[last][1] += weights[l][1];
            weights[last][2] += weights[l][2];
          }
          maxL = last;
          sizes.length = maxL + 1;
        }
        const edge = deep ? 2 : (c.Edge_Mode < 0.5 ? 0 : 1);
        st.common.uEdge.value = edge;
        st.common.uAspect.value = aspect;
        if (rotation) st.common.uRot.value.set(rotation[0], rotation[1]);
        else st.common.uRot.value.set(1, 0);

        // Bright pass at half size.
        const u = st.bright.uniforms;
        u.tDiffuse.value = readBuffer.texture;
        u.uUvScale.value.copy(uv);
        u.uLayerSize.value.set(lw, lh);
        if (deep) {
          u.uThreshold.value = c.Threshold;
          u.uSoftKnee.value = c.SoftKnee;
        } else {
          u.uThreshold.value = c.Threshold;
          u.uThresholdAdd.value.set(c.ThresholdAdd[0], c.ThresholdAdd[1], c.ThresholdAdd[2]);
          u.uGlowFromAlpha.value = c.GlowFromAlpha;
        }
        const d = [];
        d[0] = target("d0", sizes[0][0], sizes[0][1], renderer);
        draw(renderer, st.bright, d[0]);

        // Downsample chain.
        for (let l = 1; l <= maxL; l += 1) {
          const sw = sizes[l - 1][0], sh = sizes[l - 1][1];
          const du = st.down.uniforms;
          du.uSource.value = d[l - 1].texture;
          du.uSourceTexel.value.set(1 / sw, 1 / sh);
          d[l] = target("d" + l, sizes[l][0], sizes[l][1], renderer);
          draw(renderer, st.down, d[l]);
        }

        // Upsample chain.
        let glowTex, glowSize, glowScale = [1, 1, 1];
        if (maxL === 0) {
          glowTex = d[0].texture;
          glowSize = sizes[0];
          glowScale = weights[0];
        } else {
          let lowTex = d[maxL].texture, lowSize = sizes[maxL];
          let lowWeight = weights[maxL];
          for (let l = maxL - 1; l >= 0; l -= 1) {
            const uu = st.up.uniforms;
            uu.uLow.value = lowTex;
            uu.uCurrent.value = d[l].texture;
            uu.uLowHalfTexel.value.set(0.5 / lowSize[0], 0.5 / lowSize[1]);
            uu.uLowWeight.value.set(lowWeight[0], lowWeight[1], lowWeight[2]);
            uu.uCurrentWeight.value.set(weights[l][0], weights[l][1], weights[l][2]);
            const out = target("u" + l, sizes[l][0], sizes[l][1], renderer);
            draw(renderer, st.up, out);
            lowTex = out.texture;
            lowSize = sizes[l];
            lowWeight = [1, 1, 1];
          }
          glowTex = lowTex;
          glowSize = sizes[0];
        }

        if (deep) {
          const streakAmt = Math.max(c.Streaks, 0);
          let streakTex = glowTex, streakSize = sizes[0];
          if (streakAmt > 0) {
            const spread = Math.max(c.Radius, 0) * 0.5;
            const ar = Math.max(c.Aspect_Ratio, 0.0001);
            const rad = c.Aspect_Angle * Math.PI / 180;
            const maxRef = spread * 2.5 * ar * sx;
            const su = st.streak.uniforms;
            su.uSource.value = d[0].texture;
            su.uStreakMax.value.set(
              Math.cos(rad) * maxRef / lw,
              Math.sin(rad) * maxRef / lh,
            );
            su.uWeightK.value = 2 * spread * 2.5;
            const out = target("streak", sizes[0][0], sizes[0][1], renderer);
            draw(renderer, st.streak, out);
            streakTex = out.texture;
            streakSize = sizes[0];
          }
          const cu = st.composite.uniforms;
          cu.tDiffuse.value = readBuffer.texture;
          cu.uUvScale.value.copy(uv);
          cu.uGlow.value = glowTex;
          cu.uGlowSize.value.set(glowSize[0], glowSize[1]);
          cu.uGlowScale.value.set(glowScale[0], glowScale[1], glowScale[2]);
          cu.uStreak.value = streakTex;
          cu.uStreakSize.value.set(streakSize[0], streakSize[1]);
          cu.uStreaks.value = streakAmt;
          const spreadRef = Math.max(c.Radius, 0) * 0.5;
          const halfW = ref[0] * 0.5, halfH = ref[1] * 0.5;
          let norm = 1;
          if (spreadRef > Math.min(halfW, halfH)) {
            let mass = 0;
            const n = 12, cw = ref[0] / n, ch = ref[1] / n;
            for (let iy = 0; iy < n; iy += 1) {
              const y = -halfH + (iy + 0.5) * ch;
              for (let ix = 0; ix < n; ix += 1) {
                const x = -halfW + (ix + 0.5) * cw;
                const r = Math.hypot(x, y);
                if (r < spreadRef) mass += cw * ch / (1 + 5 * r);
              }
            }
            const total = 2 * Math.PI / 25 * (5 * spreadRef - Math.log(1 + 5 * spreadRef));
            norm = Math.min(1, mass / Math.max(total, 1e-6));
          }
          let borderTex = glowTex;
          if (norm < 0.999) {
            const bu = st.border.uniforms;
            bu.tDiffuse.value = readBuffer.texture;
            bu.uUvScale.value.copy(uv);
            const bt = target("border", 1, 1, renderer);
            draw(renderer, st.border, bt);
            borderTex = bt.texture;
          }
          cu.uBorderTex.value = borderTex;
          cu.uNorm.value = norm;
          cu.uIntensity.value = c.Intensity;
          cu.uSaturation.value = c.Saturation;
          cu.uVignette.value = c.Vignette;
          cu.uTintMode.value = c.Tint_Mode;
          cu.uTintBlend.value = c.Tint_Blend_Mode;
          cu.uColorInner.value.set(c.Color_Inner[0], c.Color_Inner[1], c.Color_Inner[2]);
          cu.uColorOuter.value.set(c.Color_Outer[0], c.Color_Outer[1], c.Color_Outer[2]);
          draw(renderer, st.composite, writeBuffer);
        } else {
          const cu = st.composite.uniforms;
          cu.tDiffuse.value = readBuffer.texture;
          cu.uUvScale.value.copy(uv);
          cu.uGlow.value = glowTex;
          cu.uGlowSize.value.set(glowSize[0], glowSize[1]);
          cu.uGlowScale.value.set(glowScale[0], glowScale[1], glowScale[2]);
          cu.uColor.value.set(c.Color[0], c.Color[1], c.Color[2]);
          cu.uBrightness.value = c.Brightness;
          cu.uShow.value = c.Show;
          cu.uCombine.value = c.Combine;
          cu.uAffectAlpha.value = c.Affect_Alpha;
          cu.uGlowUnderSource.value = c.Glow_Under_Source;
          cu.uSourceOpacity.value = c.Source_Opacity;
          cu.uThreshold.value = c.Threshold;
          cu.uThresholdAdd.value.set(c.ThresholdAdd[0], c.ThresholdAdd[1], c.ThresholdAdd[2]);
          cu.uGlowFromAlpha.value = c.Glow_From_Alpha;
          cu.uTime.value = c.time;
          cu.uAtmosAmp.value = c.Atmosphere_Amp;
          cu.uAtmosFreq.value = c.Atmosphere_Freq;
          cu.uAtmosDetail.value = c.Atmosphere_Detail;
          cu.uAtmosSeed.value = c.Atmosphere_Seed;
          cu.uAtmosSpeed.value = c.Atmosphere_Speed;
          draw(renderer, st.composite, writeBuffer);
        }
      },
    };
    this.properties.load(data && data.properties);
    if (!deep && this.properties.time && !this.properties.time.expression) {
      this.properties.time.expression = new PZ.expression("time");
    }
    this.update(0);
  };

  effect.update = function (frame) {
    if (!this.pass || !state) return;
    const p = this.properties, c = state.cached;
    this.pass.enabled = Number(p.enabled.get(frame)) === 1;
    const readNums = (names) => {
      for (const name of names) c[name] = Number(p[name].get(frame));
    };
    const readColor = (name) => {
      const v = p[name].get(frame);
      return [Number(v[0]), Number(v[1]), Number(v[2])];
    };
    if (deep) {
      readNums(["Radius", "Intensity", "Threshold", "SoftKnee", "Streaks", "Chromatic", "Saturation", "Vignette", "Aspect_Ratio", "Aspect_Angle", "Tint_Mode", "Tint_Blend_Mode"]);
      c.Color_Inner = readColor("Color_Inner");
      c.Color_Outer = readColor("Color_Outer");
    } else {
      readNums(["Brightness", "Threshold", "Glow_Width", "Width_X", "Width_Y", "Width_Red", "Width_Green", "Width_Blue", "Show", "Combine", "Edge_Mode", "Affect_Alpha", "Glow_From_Alpha", "Glow_Under_Source", "Source_Opacity", "time", "Atmosphere_Amp", "Atmosphere_Freq", "Atmosphere_Detail", "Atmosphere_Seed", "Atmosphere_Speed"]);
      c.Color = readColor("Color");
      c.ThresholdAdd = readColor("Threshold_Add_Color");
    }
  };

  effect.unload = function () {
    if (state) state.dispose();
    state = null;
    this._glowState = null;
    this.pass = null;
  };
};
