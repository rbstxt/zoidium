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

// Weights per pyramid level for the red, green and blue radii.
function channelWeights(table, radii) {
  const channels = radii.map((radius) => sampleWeights(table, radius));
  return channels[0].map((_, level) => channels.map((channel) => channel[level]));
}

function setUniforms(material, values) {
  for (const [name, value] of Object.entries(values)) {
    const uniform = material.uniforms[name];
    if (Array.isArray(value)) uniform.value.fromArray(value);
    else uniform.value = value;
  }
}

// Share of the Deep Glow kernel that falls inside a layer of this size.
function kernelInsideLayer(spread, width, height) {
  const halfW = width / 2, halfH = height / 2, n = 12;
  if (spread <= Math.min(halfW, halfH)) return 1;
  let mass = 0;
  for (let iy = 0; iy < n; iy += 1) {
    for (let ix = 0; ix < n; ix += 1) {
      const r = Math.hypot(((ix + 0.5) / n) * width - halfW, ((iy + 0.5) / n) * height - halfH);
      if (r < spread) mass += width * height / (n * n) / (1 + 5 * r);
    }
  }
  const total = 2 * Math.PI / 25 * (5 * spread - Math.log(1 + 5 * spread));
  return Math.min(1, mass / Math.max(total, 1e-6));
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
      cached,
      dispose() {
        for (const t of targets.values()) t.dispose();
        targets.clear();
        for (const m of mats) m.dispose();
        geometry.dispose();
      },
    };
    this.pass = {
      enabled: true, needsSwap: true, clear: false, renderToScreen: false,
      uniforms: { uvScale: vec2() },
      render: (renderer, writeBuffer, readBuffer) => {
        const c = cached;
        const uUvScale = this.pass.uniforms.uvScale.value.toArray();
        const tDiffuse = readBuffer.texture;
        const lw = Math.max(1, Math.round(readBuffer.width * uUvScale[0]));
        const lh = Math.max(1, Math.round(readBuffer.height * uUvScale[1]));
        const resolution = this.parentLayer?.properties.resolution?.get();
        const ref = resolution?.[0] > 0 && resolution[1] > 0 ? resolution : [lw, lh];
        // Preview pixels per layer pixel, so the look does not depend on preview quality.
        const sx = lw / ref[0], sy = lh / ref[1];
        const spread = deep ? Math.max(c.Radius, 0) * 0.5 : 0;
        const stretch = deep ? Math.max(c.Aspect_Ratio, 0.0001) : 1;
        const angle = deep ? c.Aspect_Angle * Math.PI / 180 : 0;
        let weights, rho;
        if (deep) {
          const radius = spread * Math.sqrt(stretch * sx * sy);
          const k = 0.2 * Math.min(1, Math.max(0, c.Chromatic));
          rho = stretch * sx / sy;
          weights = channelWeights(D_TABLE, [radius * (1 + k), radius, radius * (1 - k)]);
        } else {
          const wx = Math.max(c.Width_X, 0), wy = Math.max(c.Width_Y, 0);
          const radius = Math.max(c.Glow_Width, 0) * Math.sqrt(wx * wy * sx * sy);
          rho = (wx * sx) / Math.max(wy * sy, 1e-4);
          weights = channelWeights(S_TABLE,
            [c.Width_Red, c.Width_Green, c.Width_Blue].map((width) => radius * Math.max(width, 0)));
        }
        rho = Math.sqrt(Math.max(1e-4, rho));

        // Level sizes, down to the deepest level that carries weight or one pixel.
        const wanted = weights.reduce((deepest, w, level) => (w[0] + w[1] + w[2] > 1e-5 ? level : deepest), 0);
        const squash = [1 / rho, rho].map((v) => Math.max(0.5, Math.min(2, v)));
        const half = (size, level, factor) => Math.max(1, Math.round(size * factor / 2 ** (level + 1)));
        const sizes = [[half(lw, 0, 1), half(lh, 0, 1)]];
        while (sizes.length <= wanted && Math.max(...sizes[sizes.length - 1]) > 1) {
          sizes.push([half(lw, sizes.length, squash[0]), half(lh, sizes.length, squash[1])]);
        }
        const last = sizes.length - 1;
        for (let level = last + 1; level <= wanted; level += 1) {
          weights[last] = weights[last].map((w, i) => w + weights[level][i]);
        }

        common.uEdge.value = deep ? 2 : (c.Edge_Mode < 0.5 ? 0 : 1);
        common.uAspect.value = lw / lh;
        common.uRot.value.set(Math.cos(angle), Math.sin(angle));

        const seed = deep
          ? { uThreshold: c.Threshold, uSoftKnee: c.SoftKnee }
          : { uThreshold: c.Threshold, uThresholdAdd: c.Threshold_Add_Color, uGlowFromAlpha: c.Glow_From_Alpha };
        const levels = [target("d0", ...sizes[0], renderer)];
        setUniforms(bright, { tDiffuse, uUvScale, uLayerSize: [lw, lh], ...seed });
        draw(renderer, bright, levels[0]);
        for (let level = 1; level <= last; level += 1) {
          const [w, h] = sizes[level - 1];
          levels[level] = target("d" + level, ...sizes[level], renderer);
          setUniforms(down, { uSource: levels[level - 1].texture, uSourceTexel: [1 / w, 1 / h] });
          draw(renderer, down, levels[level]);
        }

        let glow = levels[last], glowScale = weights[last];
        for (let level = last - 1; level >= 0; level -= 1) {
          const out = target("u" + level, ...sizes[level], renderer);
          setUniforms(up, {
            uLow: glow.texture, uCurrent: levels[level].texture,
            uLowHalfTexel: [0.5 / glow.width, 0.5 / glow.height],
            uLowWeight: glowScale, uCurrentWeight: weights[level],
          });
          draw(renderer, up, out);
          glow = out;
          glowScale = [1, 1, 1];
        }

        const shared = { tDiffuse, uUvScale, uGlow: glow.texture, uGlowSize: sizes[0], uGlowScale: glowScale };
        if (deep) {
          const uStreaks = Math.max(c.Streaks, 0), length = spread * 2.5;
          let streaks = glow, corners = glow;
          if (uStreaks > 0) {
            streaks = target("streak", ...sizes[0], renderer);
            setUniforms(streak, {
              uSource: levels[0].texture, uWeightK: 2 * length,
              uStreakMax: [Math.cos(angle) * length * stretch * sx / lw, Math.sin(angle) * length * stretch * sx / lh],
            });
            draw(renderer, streak, streaks);
          }
          const uNorm = kernelInsideLayer(spread, ref[0], ref[1]);
          if (uNorm < 0.999) {
            corners = target("border", 1, 1, renderer);
            setUniforms(border, { tDiffuse, uUvScale });
            draw(renderer, border, corners);
          }
          setUniforms(composite, {
            ...shared, uStreak: streaks.texture, uStreakSize: sizes[0], uStreaks,
            uBorderTex: corners.texture, uNorm,
            uIntensity: c.Intensity, uSaturation: c.Saturation, uVignette: c.Vignette,
            uTintMode: c.Tint_Mode, uTintBlend: c.Tint_Blend_Mode,
            uColorInner: c.Color_Inner, uColorOuter: c.Color_Outer,
          });
        } else {
          setUniforms(composite, {
            ...shared, ...seed, uColor: c.Color, uBrightness: c.Brightness, uShow: c.Show, uCombine: c.Combine,
            uAffectAlpha: c.Affect_Alpha, uGlowUnderSource: c.Glow_Under_Source, uSourceOpacity: c.Source_Opacity,
            uTime: c.time, uAtmosAmp: c.Atmosphere_Amp, uAtmosFreq: c.Atmosphere_Freq,
            uAtmosDetail: c.Atmosphere_Detail, uAtmosSeed: c.Atmosphere_Seed, uAtmosSpeed: c.Atmosphere_Speed,
          });
        }
        draw(renderer, composite, writeBuffer);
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
    for (const name of Object.keys(this.propertyDefinitions)) {
      const value = this.properties[name].get(frame);
      state.cached[name] = Array.isArray(value) ? value.map(Number) : Number(value);
    }
    this.pass.enabled = state.cached.enabled === 1;
  };

  effect.unload = function () {
    if (state) state.dispose();
    state = null;
    this.pass = null;
  };
};
