"use strict";

const { install, number, option } = ZoidiumPluginApis.modules.createRequire(this._zoidiumGetAsset, {
  root: "./plugins/alipfx/",
})("./effects/passes.js");

// Widest blur, in pixels of the picture it runs on. Wider blurs run on a
// picture halved often enough, which the blur itself hides.
const MAX_SIGMA = 10;
const COPY = `uniform sampler2D uSource;
uniform vec2 uUvScale;
uniform vec2 uSize;
void main(){
  vec2 e=0.5/uSize;
  gl_FragColor=texture2D(uSource,clamp(vUv,e,1.0-e)*uUvScale);
}`;
// The input is premultiplied, so color and alpha blur together. One read
// between two pixels covers both of them. Past the edge the picture either
// repeats its last pixel or fades to transparent.
const BLUR = `uniform sampler2D uSource;
uniform vec2 uUvScale;
uniform vec2 uSize;
uniform vec2 uAxis;
uniform float uSigma;
uniform float uRepeat;
vec4 tap(float offset){
  vec2 p=vUv*uSize+offset*uAxis;
  float inside=clamp(min(dot(p,uAxis),dot(uSize-p,uAxis))+0.5,0.0,1.0);
  return texture2D(uSource,clamp(p,vec2(0.5),uSize-0.5)/uSize*uUvScale)*max(inside,uRepeat);
}
void main(){
  float radius=ceil(3.0*uSigma),k=-0.5/(uSigma*uSigma),total=1.0;
  vec4 sum=tap(0.0);
  for(int i=0;i<15;i++){
    float a=float(2*i+1);
    if(a>radius)break;
    float wa=exp(k*a*a),wb=exp(k*(a+1.0)*(a+1.0)),w=wa+wb,o=a+wb/w;
    sum+=(tap(o)+tap(-o))*w;
    total+=2.0*w;
  }
  gl_FragColor=sum/total;
}`;

install(this, {
  name: "Gaussian Blur",
  properties: {
    enabled: option("Enabled", 1, "off;on"),
    Blurriness: number("Blurriness", 18.49),
    Blur_Dimensions: option("Blur Dimensions", 0, "Both;Horizontal;Vertical"),
    Repeat_Edge_Pixels: option("Repeat Edge Pixels", 0, "off;on"),
  },
}, (kit) => {
  const copy = kit.material(COPY), blur = kit.material(BLUR);
  return (renderer, output, { values, texture, uvScale, size, scale }) => {
    const sigma = [0, 1].map((axis) =>
      values.Blur_Dimensions === 2 - axis ? 0 : Math.max(values.Blurriness, 0) * scale[axis]);
    let source = { uSource: texture, uUvScale: uvScale, uSize: size }, step = 0;
    const next = (material, extra, to) => {
      const target = to || kit.target(renderer, step++, extra?.size || source.uSize);
      kit.draw(renderer, material, target, { ...source, ...extra?.uniforms });
      source = { uSource: target.texture, uUvScale: [1, 1], uSize: [target.width, target.height] };
    };
    const halvings = sigma.map((s) => Math.max(0, Math.ceil(Math.log2(s / MAX_SIGMA))));
    for (let level = 1; level <= Math.max(...halvings); level += 1) {
      next(copy, { size: size.map((v, i) => Math.max(1, Math.round(v / 2 ** Math.min(level, halvings[i])))) });
    }
    const reduced = Math.max(...halvings) > 0;
    // Halving and enlarging blur a little themselves: a quarter pixel squared.
    const passes = [0, 1].map((axis) => ({
      uAxis: [1 - axis, axis],
      uSigma: halvings[axis] ? Math.sqrt((sigma[axis] / 2 ** halvings[axis]) ** 2 - 0.25) : sigma[axis],
      uRepeat: values.Repeat_Edge_Pixels,
    })).filter((uniforms) => uniforms.uSigma > 0.01);
    passes.forEach((uniforms, i) =>
      next(blur, { uniforms }, !reduced && i === passes.length - 1 ? output : null));
    if (reduced || passes.length === 0) next(copy, null, output);
  };
});
