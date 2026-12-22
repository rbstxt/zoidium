"use strict";

const require = ZoidiumPluginApis.modules.createRequire(this._zoidiumGetAsset, { root: "./plugins/alipfx/" });
const { install, number, option, color } = require("./effects/passes.js");
const { createGlow, channelWeights, EDGE, COMMON, shared } = require("./effects/glow-common.js");

// Weight of each pyramid level for a glow width in pixels.
const WEIGHTS = [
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
const BRIGHT = `uniform sampler2D tDiffuse;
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
const COMPOSITE = `uniform sampler2D tDiffuse;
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

const uniforms = shared();
install(this, {
  name: "S_Glow",
  shared: uniforms,
  properties: {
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
  },
  loaded(effect) {
    effect.properties.time.expression ||= new PZ.expression("time");
  },
}, (kit) => {
  const bright = kit.material(BRIGHT), composite = kit.material(COMPOSITE), drawGlow = createGlow(kit);
  return (renderer, output, frame) => {
    const { values: v, size, scale: [sx, sy] } = frame;
    const wx = Math.max(v.Width_X, 0), wy = Math.max(v.Width_Y, 0);
    const radius = Math.max(v.Glow_Width, 0) * Math.sqrt(wx * wy * sx * sy);
    const weights = channelWeights(WEIGHTS,
      [v.Width_Red, v.Width_Green, v.Width_Blue].map((width) => radius * Math.max(width, 0)));
    uniforms.uEdge.value = v.Edge_Mode < 0.5 ? 0 : 1;
    uniforms.uAspect.value = size[0] / size[1];
    const seed = { uThreshold: v.Threshold, uThresholdAdd: v.Threshold_Add_Color, uGlowFromAlpha: v.Glow_From_Alpha };
    const result = drawGlow(renderer, bright, seed, frame, weights, (wx * sx) / Math.max(wy * sy, 1e-4));
    kit.draw(renderer, composite, output, {
      tDiffuse: frame.texture, uUvScale: frame.uvScale, ...seed,
      uGlow: result.glow.texture, uGlowSize: result.size, uGlowScale: result.scale,
      uColor: v.Color, uBrightness: v.Brightness, uShow: v.Show, uCombine: v.Combine,
      uAffectAlpha: v.Affect_Alpha, uGlowUnderSource: v.Glow_Under_Source, uSourceOpacity: v.Source_Opacity,
      uTime: v.time, uAtmosAmp: v.Atmosphere_Amp, uAtmosFreq: v.Atmosphere_Freq,
      uAtmosDetail: v.Atmosphere_Detail, uAtmosSeed: v.Atmosphere_Seed, uAtmosSpeed: v.Atmosphere_Speed,
    });
  };
});
