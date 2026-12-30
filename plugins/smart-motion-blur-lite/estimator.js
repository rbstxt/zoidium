"use strict";

// Keep each scan in place. A vector can travel across the entire row or
// column before the next scan starts.
const F = Float32Array;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const binomial = new F([1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16]);

function sample(a, w, h, x, y) {
  x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const jx = Math.min(ix + 1, w - 1), jy = Math.min(iy + 1, h - 1);
  return (1 - fy) * ((1 - fx) * a[iy * w + ix]
    + fx * a[iy * w + jx])
    + fy * ((1 - fx) * a[jy * w + ix]
    + fx * a[jy * w + jx]);
}

// Only the bands and the returned field live beyond a level.
const buffers = {};
function scratch(name, length) {
  if (!buffers[name] || buffers[name].length < length) buffers[name] = new F(length);
  return buffers[name].subarray(0, length);
}

const fastScore = require("./fast-score.js").create();
function filter(a, w, h, kernel, channels = 1, out = a) {
  if (fastFilter) return fastFilter(a, w, h, kernel, channels, out);
  const radius = kernel.length >> 1, temp = scratch("temp", a.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < channels; c++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += kernel[k + radius] * a[(y * w + clamp(x + k, 0, w - 1)) * channels + c];
    temp[(y * w + x) * channels + c] = sum;
  }
  const stride = w * channels;
  for (let y = 0; y < h; y++) for (let x = 0; x < stride; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += kernel[k + radius] * temp[clamp(y + k, 0, h - 1) * stride + x];
    out[y * stride + x] = sum;
  }
  return out;
}

function gaussian(radius) {
  const k = new F(2 * radius + 1); let total = 0;
  for (let i = -radius; i <= radius; i++) { k[i + radius] = 2 ** (-9 * i * i / (radius * radius)); total += k[i + radius]; }
  for (let i = 0; i < k.length; i++) k[i] /= total;
  return k;
}
const g7 = gaussian(7), g5 = gaussian(5);
const fastFilter = require("./fast-filter.js").create([binomial, g5, g7]);

function resize(a, w, h, nw, nh, vector = false) {
  const channels = vector ? 2 : 1;
  const out = scratch(vector ? "flow" + (a.buffer === buffers.flow0?.buffer ? 1 : 0) : "image", nw * nh * channels);
  const sx = (w - 1) / Math.max(1, nw - 1), sy = (h - 1) / Math.max(1, nh - 1);
  const offsets = scratch("x", nw);
  const fractions = new Float64Array(nw);
  for (let x = 0; x < nw; x++) {
    const q = Math.min(x * sx, w - 1);
    offsets[x] = (q | 0) * channels;
    fractions[x] = q - (q | 0);
  }
  for (let y = 0; y < nh; y++) {
    const q = Math.min(y * sy, h - 1), top = (q | 0) * w * channels, fy = q - (q | 0);
    const step = (q | 0) < h - 1 ? w * channels : 0;
    for (let x = 0; x < nw; x++) {
      const left = top + offsets[x], right = offsets[x] < (w - 1) * channels ? left + channels : left;
      const fx = fractions[x], i = (y * nw + x) * channels;
      const v = (1 - fy) * ((1 - fx) * a[left] + fx * a[right])
        + fy * ((1 - fx) * a[left + step] + fx * a[right + step]);
      out[i] = vector ? v / sx : v;
      if (vector) out[i + 1] = ((1 - fy) * ((1 - fx) * a[left + 1] + fx * a[right + 1])
        + fy * ((1 - fx) * a[left + step + 1] + fx * a[right + step + 1])) / sy;
    }
  }
  return out;
}

function pyramid(rgba, width, height) {
  const grey = scratch("grey", width * height);
  for (let i = 0; i < grey.length; i++) grey[i] = 0.3 * rgba[4 * i] + 0.59 * rgba[4 * i + 1] + 0.11 * rgba[4 * i + 2];
  let w = Math.max(3, Math.floor(width / 2)), h = Math.max(3, Math.floor(height / 2));
  let a = resize(filter(grey, width, height, binomial), width, height, w, h);
  const levels = [];
  for (;;) {
    const low = filter(a, w, h, binomial, 1, scratch("low", w * h)), band = new F(a.length);
    for (let i = 0; i < band.length; i++) band[i] = a[i] - low[i];
    levels.push({ w, h, image: band });
    const nw = Math.floor(w / 2), nh = Math.floor(h / 2);
    if (nw < 3 || nh < 3) break;
    a = resize(low, w, h, nw, nh); w = nw; h = nh;
  }
  return levels;
}

function gradients(a, w, h) {
  const g = scratch("gradient", w * h * 2), tensor = scratch("tensor", w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, l = Math.max(0, x - 1), r = Math.min(w - 1, x + 1), b = Math.max(0, y - 1), t = Math.min(h - 1, y + 1);
    const gx = (a[y * w + r] - a[y * w + l]) / Math.max(1, r - l), gy = (a[t * w + x] - a[b * w + x]) / Math.max(1, t - b);
    g[2 * i] = gx; g[2 * i + 1] = gy;
    tensor[3 * i] = gx * gx; tensor[3 * i + 1] = gx * gy; tensor[3 * i + 2] = gy * gy;
  }
  return { g, tensor: filter(tensor, w, h, g7, 3) };
}

function iterate(current, previous, w, h, vector, gradient) {
  const b = scratch("residual", vector.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, qx = x + vector[2 * i], qy = y + vector[2 * i + 1];
    if (qx < 0 || qy < 0 || qx > w - 1 || qy > h - 1) { b[2 * i] = b[2 * i + 1] = 0; continue; }
    const ix = qx | 0, iy = qy | 0, fx = qx - ix, fy = qy - iy;
    const p = iy * w + ix, r = ix < w - 1 ? p + 1 : p, step = iy < h - 1 ? w : 0;
    const residual = (1 - fy) * ((1 - fx) * previous[p] + fx * previous[r])
      + fy * ((1 - fx) * previous[p + step] + fx * previous[r + step]) - current[i];
    b[2 * i] = residual * gradient.g[2 * i]; b[2 * i + 1] = residual * gradient.g[2 * i + 1];
  }
  const smooth = filter(b, w, h, g7, 2), a = gradient.tensor;
  for (let i = 0; i < w * h; i++) {
    const xx = a[3 * i], xy = a[3 * i + 1], yy = a[3 * i + 2], det = xx * yy - xy * xy;
    if (Math.abs(det) <= 40) continue;
    vector[2 * i] -= (yy * smooth[2 * i] - xy * smooth[2 * i + 1]) / det;
    vector[2 * i + 1] -= (xx * smooth[2 * i + 1] - xy * smooth[2 * i]) / det;
  }
  return filter(vector, w, h, g5, 2);
}

function sweeps(current, previous, w, h, v) {
  if (fastScore) fastScore(current, previous, w, h, v);
  else {
    // Cache each destination score; neighboring vector changes do not change
    // that score. Keep all in-place sweep dependencies and comparison order.
    const scores=new Float64Array(w*h);scores.fill(NaN);
    const score = (x, y, vx, vy) => {
      const qx = x + vx, qy = y + vy;
      if (!(qx >= 1 && qy >= 1 && qx < w - 1 && qy < h - 1)) return Infinity;
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const d = current[(y + dy) * w + x + dx] - sample(previous, w, h, qx + dx, qy + dy);
        sum += d * d;
      }
      return sum;
    };
    const propose = (x, y, nx, ny) => {
      const i = 2 * (y * w + x), j = 2 * (ny * w + nx);
      if(v[i]===v[j]&&v[i+1]===v[j+1])return;
      const pixel=y*w+x;
      let before=scores[pixel];if(Number.isNaN(before))before=score(x,y,v[i],v[i+1]);
      const after=score(x,y,v[j],v[j+1]);
      if(after<before){v[i]=v[j];v[i+1]=v[j+1];scores[pixel]=after;}else scores[pixel]=before;
    };
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) propose(x, y, x - 1, y);
    for (let y = 1; y < h - 1; y++) for (let x = w - 2; x >= 1; x--) propose(x, y, x + 1, y);
    for (let x = 1; x < w - 1; x++) for (let y = 1; y < h - 1; y++) propose(x, y, x, y - 1);
    for (let x = 1; x < w - 1; x++) for (let y = h - 2; y >= 1; y--) propose(x, y, x, y + 1);
  }
  v.copyWithin(0, 2 * w, 4 * w);
  v.copyWithin(2 * w * (h - 1), 2 * w * (h - 2), 2 * w * (h - 1));
  for (let y = 0; y < h; y++) {
    const left = 2 * y * w, right = left + 2 * (w - 1);
    v[left] = v[left + 2]; v[left + 1] = v[left + 3];
    v[right] = v[right - 2]; v[right + 1] = v[right - 1];
  }
}

function estimate(currentRGBA, previousRGBA, width, height, sensitivity, cache) {
  const current=pyramid(currentRGBA,width,height);
  let reuse=cache&&cache.width===width&&cache.height===height&&cache.rgba?.length===previousRGBA.length;
  if(reuse)for(let i=0;i<previousRGBA.length;i++)if(cache.rgba[i]!==previousRGBA[i]){reuse=false;break;}
  const previous=reuse?cache.pyramid:pyramid(previousRGBA,width,height);
  if(cache){
    if(!cache.rgba||cache.rgba.length!==currentRGBA.length)cache.rgba=new Uint8Array(currentRGBA.length);
    cache.rgba.set(currentRGBA);cache.width=width;cache.height=height;cache.pyramid=current;
  }
  // A sensitivity that is not a finite number estimates no motion, like 0.
  const finite = Number.isFinite(sensitivity) ? sensitivity : 0;
  const depth = clamp(current.length + 2 * Math.log2(Math.max(1e-12, finite)), 0, current.length);
  const start = Math.min(current.length - 1, Math.floor(depth)), fraction = depth >= current.length ? 1 : depth - start;
  let vector = null, oldW = 0, oldH = 0;
  for (let level = start; level >= 0; level--) {
    const { w, h, image } = current[level], other = previous[level].image;
    vector = vector ? resize(vector, oldW, oldH, w, h, true) : new F(w * h * 2);
    const gradient = gradients(image, w, h);
    for (let iteration = 0; iteration < 3; iteration++) {
      vector = iterate(image, other, w, h, vector, gradient);
      if (level === 0 && iteration === 1) sweeps(image, other, w, h, vector);
    }
    if (level !== 0) sweeps(image, other, w, h, vector);
    if (level === start) for (let i = 0; i < vector.length; i++) vector[i] *= fraction;
    oldW = w; oldH = h;
  }
  const packed = new F(oldW * oldH * 4), sx = (width - 1) / (oldW - 1), sy = (height - 1) / (oldH - 1);
  for (let i = 0; i < vector.length / 2; i++) { packed[4 * i] = vector[2 * i] * sx; packed[4 * i + 1] = vector[2 * i + 1] * sy; packed[4 * i + 3] = 1; }
  return { data: packed, width: oldW, height: oldH };
}

function createEstimator(){const cache={};return {estimate:(a,b,w,h,s)=>estimate(a,b,w,h,s,cache)};}
function createSmoothEstimator(){
  let pair=null;const estimator=createEstimator();
  function equal(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  return {estimate(a,b,w,h,s,nativeW=w,nativeH=h){
    if(!pair||pair.w!==w||pair.h!==h||!equal(pair.a,a)||!equal(pair.b,b))
      pair={a:a.slice(),b:b.slice(),w,h,fields:new Map()};
    const get=index=>{
      let field=pair.fields.get(index);
      if(!field){
        if(index===0){const fw=Math.max(3,Math.floor(w/2)),fh=Math.max(3,Math.floor(h/2)),data=new F(fw*fh*4);
          for(let i=3;i<data.length;i+=4)data[i]=1;field={data,width:fw,height:fh};}
        else field=estimator.estimate(a,b,w,h,index/40);
        pair.fields.set(index,field);
      }
      return field;
    };
    s=Number.isFinite(s)?clamp(s,0,1):0;
    if(s>0&&nativeW>w){
      const levels=(width,height)=>{let n=1;width=Math.max(3,Math.floor(width/2));height=Math.max(3,Math.floor(height/2));while(Math.floor(width/2)>=3&&Math.floor(height/2)>=3){n++;width=Math.floor(width/2);height=Math.floor(height/2);}return n;};
      const fullFloor=2**(-levels(nativeW,nativeH)/2),halfFloor=2**(-levels(w,h)/2);
      const firstIndex=Math.min(40,Math.ceil(halfFloor*40+1e-9)),firstSensitivity=firstIndex/40;
      if(s<firstSensitivity){
        const base=get(firstIndex),weight=clamp((s-fullFloor)/(firstSensitivity-fullFloor),0,1),data=new F(base.data.length);
        for(let i=0;i<data.length;i+=4){data[i]=base.data[i]*weight;data[i+1]=base.data[i+1]*weight;data[i+3]=1;}
        return {data,width:base.width,height:base.height};
      }
    }
    const lo=Math.min(40,Math.floor(s*40+1e-10)),hi=Math.min(40,lo+1);
    const lower=get(lo),t=(s-lo/40)/.025;
    if(hi===lo||t<=1e-10)return {data:lower.data.slice(),width:lower.width,height:lower.height};
    const upper=get(hi),data=new F(lower.data.length);
    for(let i=0;i<data.length;i+=4){data[i]=lower.data[i]+t*(upper.data[i]-lower.data[i]);data[i+1]=lower.data[i+1]+t*(upper.data[i+1]-lower.data[i+1]);data[i+3]=1;}
    return {data,width:lower.width,height:lower.height};
  }};
}
module.exports = { estimate, createEstimator, createSmoothEstimator };
