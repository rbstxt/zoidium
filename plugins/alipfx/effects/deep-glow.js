"use strict";

const require = ZoidiumPluginApis.modules.createRequire(this._zoidiumGetAsset, { root: "./plugins/alipfx/" });
const { install, number, option, color } = require("./effects/passes.js");
const { createGlow, channelWeights, EDGE, COMMON, shared } = require("./effects/glow-common.js");

// Weight of each pyramid level for a glow radius in pixels.
const WEIGHTS = [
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
const BRIGHT = `uniform sampler2D tDiffuse;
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
const BORDER = `uniform sampler2D tDiffuse;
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
const STREAK = `uniform sampler2D uSource;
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
const COMPOSITE = `uniform sampler2D tDiffuse;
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

const uniforms = shared();
install(this, {
  name: "Deep Glow",
  shared: uniforms,
  properties: {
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
  },
}, (kit) => {
  const bright = kit.material(BRIGHT), composite = kit.material(COMPOSITE), drawGlow = createGlow(kit);
  const border = kit.material(BORDER), streak = kit.material(STREAK);
  return (renderer, output, frame) => {
    const { values: v, texture, uvScale, size, layer, scale: [sx, sy] } = frame;
    const spread = Math.max(v.Radius, 0) * 0.5;
    const stretch = Math.max(v.Aspect_Ratio, 0.0001);
    const angle = v.Aspect_Angle * Math.PI / 180;
    const radius = spread * Math.sqrt(stretch * sx * sy);
    const split = 0.2 * Math.min(1, Math.max(0, v.Chromatic));
    const weights = channelWeights(WEIGHTS, [radius * (1 + split), radius, radius * (1 - split)]);
    uniforms.uAspect.value = size[0] / size[1];
    uniforms.uRot.value.set(Math.cos(angle), Math.sin(angle));
    const seed = { uThreshold: v.Threshold, uSoftKnee: v.SoftKnee };
    const result = drawGlow(renderer, bright, seed, frame, weights, stretch * sx / sy);

    const uStreaks = Math.max(v.Streaks, 0), length = spread * 2.5;
    let streaks = result.glow, corners = result.glow;
    if (uStreaks > 0) {
      // The level with pixels as wide as the step between two reads, so no stripes show.
      const step = Math.max(1, length * stretch * sx / 16);
      const level = Math.min(result.levels.length - 1, Math.max(0, Math.round(Math.log2(step)) - 1));
      streaks = kit.draw(renderer, streak, kit.target(renderer, "streak", result.size), {
        uSource: result.levels[level].texture, uWeightK: 2 * length,
        uStreakMax: [Math.cos(angle), Math.sin(angle)].map((v, i) => v * length * stretch * sx / size[i]),
      });
    }
    const uNorm = kernelInsideLayer(spread, layer[0], layer[1]);
    if (uNorm < 0.999) {
      corners = kit.draw(renderer, border, kit.target(renderer, "border", [1, 1]), { tDiffuse: texture, uUvScale: uvScale });
    }
    kit.draw(renderer, composite, output, {
      tDiffuse: texture, uUvScale: uvScale,
      uGlow: result.glow.texture, uGlowSize: result.size, uGlowScale: result.scale,
      uStreak: streaks.texture, uStreakSize: result.size, uStreaks, uBorderTex: corners.texture, uNorm,
      uIntensity: v.Intensity, uSaturation: v.Saturation, uVignette: v.Vignette,
      uTintMode: v.Tint_Mode, uTintBlend: v.Tint_Blend_Mode,
      uColorInner: v.Color_Inner, uColorOuter: v.Color_Outer,
    });
  };
});
