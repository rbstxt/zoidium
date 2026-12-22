"use strict";
// Sampling nodes always read the effect's input layer. tDiffuse is already
// premultiplied, so neighborhood sums accumulate straight from tDiffuse and
// unpremultiply once at the end.
function compileSampling(node,{input,num,add,functions,allocate,cost}) {
 const p=node.params,uv=`(${input("uv","vec4(vUv,0.0,1.0)")}).xy`;
 if(node.type==="sample") {
  cost(1);add("color",`ne_sample(${uv})`);return true;
 }
 if(node.type==="blur") {
  const name=allocate("blur"),count=p.mode<2?Math.min(5,Math.floor(Math.sqrt(p.taps))):p.taps;
  cost(p.mode<2?count*count:count);
  const lines=[`vec4 ${name}(vec2 uv,float radius,float angle,vec2 center){vec4 sum=vec4(0.0);vec2 baseUv=uv*uvScale;`];
  let total=0;
  if(p.mode<2) {
   lines.push("vec2 step=radius*uvScale/resolution;");
   for(let y=0;y<count;y++)for(let x=0;x<count;x++) {
    const dx=count===1?0:x/(count-1)*2-1,dy=count===1?0:y/(count-1)*2-1,weight=p.mode===1?Math.exp(-2*(dx*dx+dy*dy)):1;
    total+=weight;
    const tap=`texture2D(tDiffuse,baseUv+vec2(${dx.toFixed(8)},${dy.toFixed(8)})*step)`;
    lines.push(p.mode===1?`sum+=${tap}*${weight.toFixed(8)};`:`sum+=${tap};`);
   }
  }else {
   lines.push(p.mode===2?"vec2 dir=vec2(cos(angle),sin(angle))*radius*uvScale/resolution;":"vec2 dir=(uv-center)*radius*uvScale/max(resolution.x,resolution.y);");
   total=count;
   for(let i=0;i<count;i++) {
    const t=count===1?0:i/(count-1)*2-1;
    lines.push(`sum+=texture2D(tDiffuse,baseUv+dir*${t.toFixed(8)});`);
   }
  }
  lines.push(`return vec4(sum.a>0.000001?sum.rgb/sum.a:vec3(0.0),sum.a/${total.toFixed(8)});}`);functions.push(lines.join("\n"));
  add("color",`${name}(${uv},${num("radius")},${num("angle")},vec2(${num("cx")},${num("cy")}))`);return true;
 }
 if(node.type==="edge") {
  cost(9);const name=allocate("edge");
  const lines=[`vec4 ${name}(vec2 uv,float radius,float strength){float gx=0.0,gy=0.0;vec2 baseUv=uv*uvScale;vec2 step=radius*uvScale/resolution;float alpha=texture2D(tDiffuse,baseUv).a;`];
  const sx=[[-1,0,1],[-2,0,2],[-1,0,1]],sy=[[-1,-2,-1],[0,0,0],[1,2,1]];
  for(let y=0;y<3;y++)for(let x=0;x<3;x++) {
   if(x===1&&y===1)continue;
   const wx=sx[y][x],wy=sy[y][x];
   const acc=[];
   if(wx)acc.push(`gx+=l*${wx.toFixed(1)};`);
   if(wy)acc.push(`gy+=l*${wy.toFixed(1)};`);
   lines.push(`{float l=dot(texture2D(tDiffuse,baseUv+vec2(${(x-1).toFixed(1)},${(y-1).toFixed(1)})*step).rgb,vec3(0.3,0.59,0.11));${acc.join("")}}`);
  }
  lines.push("return vec4(vec3(length(vec2(gx,gy))*strength),alpha);}");functions.push(lines.join("\n"));
  add("color",`${name}(${uv},${num("radius")},${num("strength")})`);return true;
 }
 return false;
}
module.exports={compileSampling};
