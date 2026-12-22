"use strict";

// The glow that S_Glow and Deep Glow share: a chain of halved pictures, mixed
// back together with a weight per level and color channel.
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

const EDGE = `uniform vec2 uRot;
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
const DOWN = `uniform sampler2D uSource;
uniform vec2 uSourceTexel;
` + EDGE + `
void main(){
  vec2 rx=rot(vec2(uSourceTexel.x,0.0)),ry=rot(vec2(0.0,uSourceTexel.y));
  vec4 c=tap(uSource,vUv+rx+ry)+tap(uSource,vUv+rx-ry)
    +tap(uSource,vUv-rx+ry)+tap(uSource,vUv-rx-ry);
  gl_FragColor=vec4(c.rgb*0.25,1.0);
}`;
const UP = `uniform sampler2D uLow;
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

// Fills in the bright pass at half size and spreads it. `rho` is the width to
// height ratio of the glow.
function createGlow(kit) {
  const down = kit.material(DOWN), up = kit.material(UP);
  return (renderer, bright, seed, { texture, uvScale, size }, weights, rho) => {
    // Level sizes, down to the deepest level that carries weight or one pixel.
    const wanted = weights.reduce((deepest, w, level) => (w[0] + w[1] + w[2] > 1e-5 ? level : deepest), 0);
    const ratio = Math.sqrt(Math.max(1e-4, rho));
    const squash = [1 / ratio, ratio].map((v) => Math.max(0.5, Math.min(2, v)));
    const sizes = [size.map((v) => Math.max(1, Math.round(v / 2)))];
    while (sizes.length <= wanted && Math.max(...sizes[sizes.length - 1]) > 1) {
      const divisor = 2 ** (sizes.length + 1);
      sizes.push(size.map((v, i) => Math.max(1, Math.round(v * squash[i] / divisor))));
    }
    const last = sizes.length - 1;
    for (let level = last + 1; level <= wanted; level += 1) {
      weights[last] = weights[last].map((w, i) => w + weights[level][i]);
    }

    const levels = [kit.draw(renderer, bright, kit.target(renderer, "d0", sizes[0]),
      { tDiffuse: texture, uUvScale: uvScale, uLayerSize: size, ...seed })];
    for (let level = 1; level <= last; level += 1) {
      levels[level] = kit.draw(renderer, down, kit.target(renderer, "d" + level, sizes[level]),
        { uSource: levels[level - 1].texture, uSourceTexel: sizes[level - 1].map((v) => 1 / v) });
    }
    let glow = levels[last], scale = weights[last];
    for (let level = last - 1; level >= 0; level -= 1) {
      glow = kit.draw(renderer, up, kit.target(renderer, "u" + level, sizes[level]), {
        uLow: glow.texture, uCurrent: levels[level].texture,
        uLowHalfTexel: [0.5 / glow.width, 0.5 / glow.height],
        uLowWeight: scale, uCurrentWeight: weights[level],
      });
      scale = [1, 1, 1];
    }
    return { bright: levels[0], glow, size: sizes[0], scale };
  };
}

module.exports = {
  createGlow, channelWeights, EDGE, COMMON,
  shared: () => ({
    uRot: { value: new THREE.Vector2(1, 0) },
    uAspect: { value: 1 },
    uEdge: { value: 2 },
  }),
};
