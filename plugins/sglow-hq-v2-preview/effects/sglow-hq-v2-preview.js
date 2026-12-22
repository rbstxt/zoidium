"use strict";
    
    // S_Glow native FX: threshold, blur at a resolution chosen from the width, composite.
    const MAX_TAPS=24;
    this.defaultName = "S_Glow (beta 1.1)";
    const number = (name, value, min, max, step) => ({
      dynamic: true, name, type: PZ.property.type.NUMBER, value,
      min, max, step: (step || 1) * 0.1, decimals: 2,
    });
    const option = (name, items, value) => ({
      dynamic: true, name, type: PZ.property.type.OPTION, value, items,
    });
    const color = (name, value) => ({
      dynamic: true, name, type: PZ.property.type.COLOR, value,
    });
    this.propertyDefinitions = {
      enabled: option("Enabled", "off;on", 1),
      brightness: number("Brightness", 2, 0, undefined, 10),
      color: color("Color", [1, 1, 1]),
      threshold: number("Threshold", .5, 0, undefined),
      thresholdAddColor: color("Threshold Add Color", [0, 0, 0]),
      glowWidth: number("Glow Width", 96, 0, undefined, 100),
      widthX: number("Width X", 1, 0, undefined, 5),
      widthY: number("Width Y", 1, 0, undefined, 5),
      widthRed: number("Width Red", 1, 0, undefined, 5),
      widthGreen: number("Width Green", 1.2, 0, undefined, 5),
      widthBlue: number("Width Blue", 1.4, 0, undefined, 5),
      subpixel: option("Subpixel", "off;on", 1),
      show: option("Show", "Result;Threshold", 0),
      combine: option("Combine", "Mult;Add;Screen;Difference;Overlay", 2),
      edgeMode: option("Edge Mode", "Transparent;Reflect", 1),
      affectAlpha: number("Affect Alpha", 1, 0, undefined, 5),
      glowFromAlpha: number("Glow From Alpha", 0, 0, 1),
      glowUnderSource: number("Glow Under Source", 0, 0, 1),
      lightBackground: number("Light Background", 0, 0, 1),
      sourceOpacity: number("Source Opacity", 1, 0, 1),
      atmosphereAmp: number("Atmosphere Amp", 0, 0, undefined, 10),
      atmosphereFreq: number("Atmosphere Freq", 1, .1, 20, 10),
      atmosphereDetail: number("Atmosphere Detail", .6, 0, 1),
      atmosphereSeed: number("Atmosphere Seed", .123, 0, 100),
      atmosphereSpeed: number("Atmosphere Speed", 1, undefined, undefined, 5),
      expandBorders: option("Expand Borders", "off;on", 0),
      opacity: option("Opacity", "All Opaque;Normal;As Premult", 1),
        quality: option("Quality", "Fast;Balanced;High;Ultra", 2),
        engine: option("Blur Engine", "Compatibility (legacy);AE Match (3-box)", 1),
      time: {...number("Time", 0, -1000000, 1000000, 10),decimals:3},
      timeMode: {
        name:"Time Mode",type:PZ.property.type.OPTION,value:0,items:"Automatic;Manual",
        changed(){ this.parentObject.syncAtmosphereTimeMode(); },
      },
      manualTimeExpression:{visible:false,name:"Manual Time Expression",type:PZ.property.type.TEXT,value:""},
      manualTimeAnimated:{visible:false,name:"Manual Time Animation",type:PZ.property.type.NUMBER,value:0},
    };
    for(const [key,decimals] of Object.entries({"brightness":3,"threshold":4,"glowWidth":2,"widthX":3,"widthY":3,"widthRed":3,"widthGreen":3,"widthBlue":3,"affectAlpha":4,"glowFromAlpha":4,"glowUnderSource":4,"lightBackground":4,"sourceOpacity":4,"atmosphereAmp":3,"atmosphereFreq":2,"atmosphereDetail":4,"atmosphereSeed":3,"atmosphereSpeed":3}))this.propertyDefinitions[key].decimals=decimals;
    const tips={
  "enabled": "Turns this effect on or off.",
  "brightness": "Controls glow intensity; values above 1000 are allowed.",
  "color": "Tints emitted light.",
  "threshold": "Excludes dim source pixels.",
  "thresholdAddColor": "Raises thresholds separately per color channel.",
  "glowWidth": "Sets glow reach in native image pixels.",
  "widthX": "Scales horizontal glow width.",
  "widthY": "Scales vertical glow width.",
  "widthRed": "Scales red glow width.",
  "widthGreen": "Scales green glow width.",
  "widthBlue": "Scales blue glow width.",
  "subpixel": "Smooths animation of fractional widths.",
  "show": "Displays the final result or thresholded emitter.",
  "combine": "Chooses how glow blends with the source.",
  "edgeMode": "Chooses sampling outside the input edges.",
  "affectAlpha": "Controls the glow contribution to opacity.",
  "glowFromAlpha": "Blends from RGB emission to alpha emission.",
  "glowUnderSource": "Places the source over the glow.",
  "lightBackground": "Modulates glow with source brightness.",
  "sourceOpacity": "Fades the source without reducing glow generation.",
  "expandBorders": "Adds transparent padding so soft glow extends beyond image edges. The composition still clips its final frame.",
  "atmosphereAmp": "Controls atmospheric dust and shadows; zero gives smooth glow.",
  "atmosphereFreq": "Higher values make finer atmosphere patterns.",
  "atmosphereDetail": "Adds fine grain to the atmosphere.",
  "atmosphereSeed": "Changes the repeatable noise pattern.",
  "atmosphereSpeed": "Controls atmosphere evolution; zero freezes it.",
  "time": "Sets atmosphere time in seconds in Manual mode.",
  "timeMode": "Automatic follows the project timeline. Manual reveals an editable Time value.",
  "opacity": "Selects how input alpha is interpreted.",
  "quality": "Controls blur sampling precision and GPU cost.",
  "engine": "Chooses the older compatibility blur or the faster calibrated three-box blur."
};
    for(const [key,tip] of Object.entries(tips))this.propertyDefinitions[key].description=tip;
    let support;
    if(this._zoidiumGetAsset && ZoidiumPluginApis.modules){
      support=ZoidiumPluginApis.modules.createRequire(this._zoidiumGetAsset,{root:"./plugins/sglow-hq-v2-preview/"})("./support.js");
      this.releaseSupport=support.install(this,PZ,THREE,ZoidiumPluginApis);
    }
    let appliedTimeMode=null,timeReady=false,timeDisposed=false,timeRefreshQueued=false;
    const refreshTimeView=()=>{
      if(timeRefreshQueued)return;
      timeRefreshQueued=true;
      // Defer row rebuilding until the native control finishes its change event.
      queueMicrotask(()=>{
        timeRefreshQueued=false;
        if(timeDisposed)return;
        const view=this.children.find(child=>child._zoidiumCategoryName==="Atmosphere");
        view?.onListChanged.update();
      });
    };
    this.syncAtmosphereTimeMode=()=>{
      if(!timeReady)return;
      const mode=Number(this.properties.timeMode.get()),time=this.properties.time;
      if(mode===appliedTimeMode)return;
      if(mode===0){
        if(appliedTimeMode===1 || appliedTimeMode===null && time.expression?.source!=="time"){
          this.properties.manualTimeExpression.set(time.expression?.source||"");
          this.properties.manualTimeAnimated.set(time.animated?1:0);
        }
        if(time.keyframes.length===0)time.keyframes.push(new PZ.keyframe(0,0));
        time.expression=new PZ.expression("time");
        time.animated=true;
      }else if(appliedTimeMode===0){
        const manual=this.properties.manualTimeExpression.get();
        time.expression=manual?new PZ.expression(manual):null;
        time.animated=this.properties.manualTimeAnimated.get()===1;
      }
      time.visible=mode===1;
      appliedTimeMode=mode;
      refreshTimeView();
    };
    // Restore existing property objects so saved addresses and UI views stay valid.
    this.applySettingsSnapshot=data=>{
      timeReady=false;appliedTimeMode=null;
      for(const property of this.properties){
        if(property instanceof PZ.property.dynamic){
          property.expression=null;property.animated=false;
          if(property.keyframes)property.keyframes.splice(0,property.keyframes.length);
        }
      }
      this.properties.load(data);
      timeReady=true;
      this.syncAtmosphereTimeMode();
      this.update(0);
      queueMicrotask(()=>{
        if(timeDisposed)return;
        for(const child of this.children)if(child._sglowParameterSection)child.onListChanged.update();
      });
    };
    this.properties.addAll(this.propertyDefinitions, this);
    // These lists are display views of the original properties, not new storage.
    // Keep the original list at children[0] so saved animation addresses stay valid.
    const sections = [
      ["Glow", ["enabled", "brightness", "color", "threshold", "thresholdAddColor",
        "glowWidth", "widthX", "widthY", "widthRed", "widthGreen", "widthBlue",
        "subpixel", "show", "combine", "edgeMode", "affectAlpha", "glowFromAlpha",
        "glowUnderSource", "lightBackground", "sourceOpacity", "expandBorders"]],
      ["Atmosphere", ["atmosphereAmp", "atmosphereFreq", "atmosphereDetail",
        "atmosphereSeed", "atmosphereSpeed", "timeMode", "time"]],
      ["Output", ["opacity"]],
      ["Advanced", ["quality", "engine"]],
    ];
    this.properties.visible=false;
    this.children=this.children.filter(child=>!child._sglowParameterSection);
    for(const [label,keys] of sections){
      const view=new PZ.propertyList(null,this);
      view.addAll(Object.fromEntries(keys.map(key=>[key,this.properties[key]])));
      Object.defineProperties(view,{
        _zoidiumCategoryName:{value:label},
        _sglowParameterSection:{value:true},
        // The original hidden list owns runtime traversal and asset collection.
        // Do not visit the same animated properties again through their UI views.
        forEachItemOfType:{value:()=>{}},
        traverse:{value:()=>{}},
      });
      this.children.push(view);
    }

    
    const vertex = `
    varying vec2 vUv;
    void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}`;
    const prelude = `
    precision highp float;
    varying vec2 vUv;
    `;
    const brightFns = `
    uniform float uThreshold,uFromAlpha,uOpacityMode;
    uniform vec3 uThresholdAdd;
    vec3 bright(vec4 c){
      // CM3 input RGB is already premultiplied by alpha.
      if(uOpacityMode<0.5)c.a=1.0;
      vec3 s=mix(c.rgb,vec3(c.a),clamp(uFromAlpha,0.0,1.0));
      vec3 t=vec3(uThreshold)+uThresholdAdd;
      vec3 q=max(s-t,vec3(0.0));
      float sum=max(s.r,0.0)+max(s.g,0.0)+max(s.b,0.0);
      float lowest=min(t.r,min(t.g,t.b));
      float gain=min(1.0,(q.r+q.g+q.b)/(max(1.0-lowest,0.0078125)*max(sum,1.0e-20)));
      return s*gain;
    }
    `;
    // Threshold every source texel, then average the 2 or 4 that share an output texel.
    const extractFS = prelude + `
    uniform sampler2D uSource;
    uniform vec2 uSrcScale,uTexel;
    ` + brightFns + `
    vec3 take(vec2 d){return bright(texture2D(uSource,(vUv+d*uTexel)*uSrcScale));}
    void main(){
      gl_FragColor=vec4(uTexel.x+uTexel.y==0.0?take(vec2(0.0))
        :0.25*(take(vec2(-0.5))+take(vec2(0.5,-0.5))+take(vec2(-0.5,0.5))+take(vec2(0.5))),1.0);
    }`;
    // Halve one or both axes with a 1-3-3-1 filter. It never samples past an edge.
    const downFS = prelude + `
    uniform sampler2D uSource;
    uniform vec2 uTexel;
    void main(){
      vec2 d=0.75*uTexel;
      gl_FragColor=0.25*(texture2D(uSource,vUv-d)+texture2D(uSource,vUv+d)
        +texture2D(uSource,vUv+vec2(d.x,-d.y))+texture2D(uSource,vUv+vec2(-d.x,d.y)));
    }`;
    const upsample = `
    // Cubic B-spline upsampling in four reads; plain sampling along a full-size axis.
    vec3 upsample(sampler2D glow,vec4 size){
      vec2 p=vUv*size.xy-0.5,i=floor(p),f=p-i,g=1.0-f;
      vec2 w0=g*g*g/6.0,w3=f*f*f/6.0,w1=(4.0-6.0*f*f+3.0*f*f*f)/6.0,g0=w0+w1,g1=1.0-g0;
      vec2 a=mix(p,i-1.0+w1/g0,size.zw)+0.5,b=mix(p,i+1.0+w3/g1,size.zw)+0.5;
      a/=size.xy;b/=size.xy;
      return (texture2D(glow,a).rgb*g0.x+texture2D(glow,vec2(b.x,a.y)).rgb*g1.x)*g0.y
        +(texture2D(glow,vec2(a.x,b.y)).rgb*g0.x+texture2D(glow,b).rgb*g1.x)*g1.y;
    }
    `;
    // One axis of the blur, plus the result of a wider blur. Each tap reads two
    // texels: RGB weights and an offset.
    const blurFS = prelude + upsample + `
    uniform sampler2D uWider;
    uniform vec4 uWiderSize;
    uniform sampler2D uSource;
    uniform vec2 uStep;
    uniform float uReflect;
    uniform vec3 uCenter;
    uniform vec4 uTaps[${MAX_TAPS}];
    uniform int uTapCount;
    vec3 take(vec2 p){
      vec3 color=texture2D(uSource,1.0-abs(mod(p,2.0)-1.0)).rgb;
      if(uReflect>0.5)return color;
      // Fade over the last texel: a tap can read one texel on each side of the edge.
      vec2 inside=min(p,1.0-p);
      return color*clamp((uStep.x>0.0?inside.x/uStep.x:inside.y/uStep.y)+0.5,0.0,1.0);
    }
    void main(){
      vec3 color=texture2D(uSource,vUv).rgb*uCenter;
      for(int i=0;i<${MAX_TAPS};i++){
        if(i>=uTapCount)break;
        vec2 d=uStep*uTaps[i].a;
        color+=(take(vUv-d)+take(vUv+d))*uTaps[i].rgb;
      }
      if(uWiderSize.x>0.0)color+=upsample(uWider,uWiderSize);
      gl_FragColor=vec4(color,1.0);
    }`;

    const noiseFns = `
    uniform vec2 uAtmosScale,uAtmosOffset;
    uniform float uAspect,uAtmosFreq,uAtmosDetail,uAtmosSeed,uAtmosSpeed,uTime;
    // The eight-octave wrapper and temporal phase come from RAYS_ATMOSPHERE.
    // This standard simplex implementation and seed translation remain approximate.
    vec3 mod289(vec3 x){return x-floor(x/289.0)*289.0;}
    vec4 mod289(vec4 x){return x-floor(x/289.0)*289.0;}
    vec4 permute(vec4 x){return mod289((x*34.0+1.0)*x);}
    float simplex(vec3 v){
     const vec2 C=vec2(1.0/6.0,1.0/3.0);
     vec3 i=floor(v+dot(v,C.yyy)),x0=v-i+dot(i,C.xxx);
     vec3 g=step(x0.yzx,x0.xyz),l=1.0-g;
     vec3 i1=min(g,l.zxy),i2=max(g,l.zxy);
     vec3 x1=x0-i1+C.xxx,x2=x0-i2+C.yyy,x3=x0-0.5;
     i=mod289(i);
     vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
     vec4 j=p-49.0*floor(p/49.0),x_=floor(j/7.0),y_=floor(j-7.0*x_);
     vec4 x=(x_*2.0+0.5)/7.0-1.0,y=(y_*2.0+0.5)/7.0-1.0,h=1.0-abs(x)-abs(y);
     vec4 b0=vec4(x.xy,y.xy),b1=vec4(x.zw,y.zw),s0=floor(b0)*2.0+1.0,s1=floor(b1)*2.0+1.0,sh=-step(h,vec4(0.0));
     vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy,a1=b1.xzyw+s1.xzyw*sh.zzww;
     vec3 p0=vec3(a0.xy,h.x),p1=vec3(a0.zw,h.y),p2=vec3(a1.xy,h.z),p3=vec3(a1.zw,h.w);
     vec4 norm=inversesqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
     p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
     vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);m*=m;
     return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
    }
    float octaves(float from,float to){
      // The native DSL coordinate unit is unresolved; calibrate grain scale
      // against the same-image AE preview rather than changing octave count.
      vec2 xy=2.8*(vUv*uAtmosScale+uAtmosOffset-0.5)*vec2(1.0,uAspect);
      vec3 q=vec3(uAtmosFreq*xy,0.1*uAtmosSpeed*(uTime+1.0));
      q+=uAtmosSeed*vec3(17.17,41.73,93.31);
      float value=0.0,weight=1.0;
      for(float octave=0.0;octave<8.0;octave++){
        if(octave>=to)break;
        if(octave>=from)value+=weight*simplex(q);
        q*=2.0;weight*=clamp(uAtmosDetail,0.0,1.0);
      }
      return value;
    }
    `;
    const noiseFS = prelude + noiseFns + `
    uniform vec2 uOctaves;
    void main(){gl_FragColor=vec4(octaves(0.0,uOctaves.x)*0.25+0.5);}`;

    const compositeFS = prelude + upsample + noiseFns + `
    uniform sampler2D uOriginal,uGlow,uNoise;
    uniform vec4 uGlowSize,uNoiseSize;
    uniform vec3 uSharp,uColor;
    uniform vec2 uSrcScale,uOctaves;
    uniform float uBrightness,uShow,uAdjustment,uAtmosAmp,uNoiseGain;
    uniform float uCombine,uAffectAlpha,uGlowUnder,uLight,uSourceOpacity,uDither;
    ` + brightFns + `
    float screen1(float x,float y){return x+y-x*y;}
    vec4 combine4(vec4 g,vec4 b){
      if(uCombine<0.5)return g*b;
      if(uCombine<1.5)return g+b;
      if(uCombine<2.5)return g+b-min(g,vec4(1.0))*min(b,vec4(1.0));
      if(uCombine<3.5)return vec4(abs(g.rgb-b.rgb),screen1(g.a,b.a));
      vec3 rgb=mix(2.0*g.rgb*b.rgb,1.0-2.0*(1.0-g.rgb)*(1.0-b.rgb),step(vec3(0.5),b.rgb));
      float a=b.a<0.5?2.0*g.a*b.a:1.0-2.0*(1.0-g.a)*(1.0-b.a);
      return vec4(rgb,a);
    }
    float atmosphere(){
      if(uAtmosAmp==0.0)return 1.0;
      float value=octaves(uOctaves.x,uOctaves.y);
      if(uOctaves.x>0.0)value+=upsample(uNoise,uNoiseSize).r*4.0-2.0;
      return 1.0-uAtmosAmp*(value*uNoiseGain-0.07*clamp(uAtmosDetail,0.0,1.0));
    }
    void main(){
      vec4 source=texture2D(uOriginal,vUv*uSrcScale);
      // Keep CM3 premultiplied RGB unchanged in Normal mode.
      if(uOpacityMode<0.5)source.a=1.0;
      if(uShow>0.5){gl_FragColor=vec4(bright(source)*atmosphere(),1.0);return;}
      vec3 rgb=bright(source)*uSharp;
      if(uGlowSize.x>0.0)rgb+=upsample(uGlow,uGlowSize);
      if(rgb!=vec3(0.0))rgb*=uBrightness*uColor*atmosphere();
      float light=clamp(uLight,0.0,1.0);
      rgb*=mix(vec3(1.0),2.0*source.rgb,light);
      // A negative atmosphere sample is a hole in the emitted glow, not
      // negative light that subtracts from the retained source underneath.
      // Apply this at the glow/alpha boundary, preserving positive HDR peaks.
      rgb=max(rgb,vec3(0.0));
      float coverage=clamp(max(rgb.r,max(rgb.g,rgb.b)),0.0,1.0);
      float affect=clamp(uAffectAlpha,0.0,1.0);
      float sourceOpacity=clamp(uSourceOpacity,0.0,1.0);
      // When glow cannot add coverage, fade the associated result as a whole.
      float preserve=1.0-affect;
      vec4 glow=vec4(rgb,clamp(coverage*max(uAffectAlpha,1.0),0.0,1.0));
      vec4 s=source*mix(sourceOpacity,1.0,preserve);
      vec4 normal=mix(combine4(glow,s),s+glow,light);
      vec4 back=mix(combine4(glow,vec4(0.0)),glow,light);
      vec4 under=s+back*(1.0-s.a);
      vec4 result=mix(normal,under,screen1(clamp(uGlowUnder,0.0,1.0),light));
      // Reduce coverage and its premultiplied color together. This prevents
      // bright RGB from surviving beneath an almost transparent edge.
      float alpha=mix(s.a,result.a,affect);
      result.rgb*=result.a>0.000001?alpha/result.a:0.0;
      result.a=alpha;
      result*=mix(1.0,sourceOpacity,preserve);
      if(uOpacityMode<0.5)result.a=1.0;
      if(uOpacityMode>1.5)result.rgb*=result.a;
      // Stable, neutral sub-LSB dither at the final 8-bit output only.
      // Float scratch buffers preserve the much fainter halo before this step.
      if(uDither>0.5 && max(result.r,max(result.g,result.b))>0.0){
        float noise=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))))-0.5;
        result.rgb=max(vec3(0.0),result.rgb+vec3(noise*clamp(result.a,0.0,1.0)/255.0));
      }
      // On adjustment layers, cover the backdrop only where it exists, so the
      // original no longer shows through while transparent areas (including
      // expanded-border padding) stay transparent.
      if(uAdjustment>0.5)result.a=max(result.a,source.a);
      gl_FragColor=result;
    }`;
    
    this.load = async function(data) {
      timeReady=false;appliedTimeMode=null;timeDisposed=false;
      // An unloaded effect that loads again needs its compositor support back.
      if(support&&!this.releaseSupport)this.releaseSupport=support.install(this,PZ,THREE,ZoidiumPluginApis);
      const makeMat=(fragmentShader,uniforms)=>new THREE.ShaderMaterial({
        uniforms,vertexShader:vertex,fragmentShader,depthTest:false,depthWrite:false,blending:THREE.NoBlending,
      });
      const vec2=()=>({value:new THREE.Vector2(1,1)}),vec3=()=>({value:new THREE.Vector3()}),vec4=()=>({value:new THREE.Vector4()});
      const floats=names=>Object.fromEntries(names.split(" ").map(name=>[name,{value:0}]));
      // Uniforms that several passes read.
      const threshold={uSrcScale:vec2(),uThresholdAdd:vec3(),...floats("uThreshold uFromAlpha uOpacityMode")};
      const noise={uAtmosScale:vec2(),uAtmosOffset:vec2(),uOctaves:vec2(),
        ...floats("uAspect uAtmosFreq uAtmosDetail uAtmosSeed uAtmosSpeed uTime")};
      this.extractMat=makeMat(extractFS,{...threshold,uSource:{value:null},uTexel:vec2()});
      this.downMat=makeMat(downFS,{uSource:{value:null},uTexel:vec2()});
      this.blurMat=makeMat(blurFS,{
        uSource:{value:null},uStep:vec2(),uCenter:vec3(),uWider:{value:null},uWiderSize:vec4(),
        uTaps:{value:new Float32Array(MAX_TAPS*4)},...floats("uReflect uTapCount"),
      });
      this.noiseMat=makeMat(noiseFS,noise);
      this.compositeMat=makeMat(compositeFS,{...threshold,...noise,uColor:vec3(),uSharp:vec3(),uOriginal:{value:null},
        uGlow:{value:null},uGlowSize:vec4(),uNoise:{value:null},uNoiseSize:vec4(),
        ...floats("uBrightness uShow uAdjustment uCombine uAffectAlpha uGlowUnder uLight uSourceOpacity uDither uAtmosAmp uNoiseGain")});
      this.camera=new THREE.Camera();
      this.scene=new THREE.Scene();
      this.quad=new THREE.Mesh(new THREE.PlaneBufferGeometry(2,2),this.extractMat);
      this.quad.frustumCulled=false;
      this.scene.add(this.quad);
      const targets=this.targets=new Map();
      const E=this.extractMat.uniforms,D=this.downMat.uniforms,B=this.blurMat.uniforms,C=this.compositeMat.uniforms;
      const freshMips=new Set();
      const glowState={w:0,h:0,source:null,minVariance:0,slot:0};
      let renderer=null;
      const target=(key,w,h)=>{
        let result=targets.get(key);
        if(!result){
          const half=renderer.extensions.get("OES_texture_half_float")&&renderer.extensions.get("OES_texture_half_float_linear")&&
            renderer.extensions.get("EXT_color_buffer_half_float");
          result=ZoidiumPluginApis.gl.createRenderTarget(THREE,w,h,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,
            format:THREE.RGBAFormat,type:half?THREE.HalfFloatType:THREE.UnsignedByteType,depthBuffer:false,stencilBuffer:false});
          targets.set(key,result);
        }
        if(result.width!==w||result.height!==h)result.setSize(w,h);
        return result;
      };
      const draw=(material,output)=>{this.quad.material=material;renderer.render(this.scene,this.camera,output,true);return output;};
      const levelSize=(size,level)=>Math.max(1,Math.round(size/2**level));
      // The thresholded source, halved x times across and y times down.
      const mip=(x,y)=>{
        const {w,h,source}=glowState,key=x*16+y,output=target(key,levelSize(w,x),levelSize(h,y));
        if(freshMips.has(key))return output;
        freshMips.add(key);
        if(x<2&&y<2){
          E.uSource.value=source;E.uTexel.value.set(x/w,y/h);
          return draw(this.extractMat,output);
        }
        const input=mip(x>=y?x-1:x,y>=x?y-1:y);
        D.uSource.value=input.texture;D.uTexel.value.set(x>=y?1/input.width:0,y>=x?1/input.height:0);
        return draw(this.downMat,output);
      };
      // Quadratic B-spline taps: the shape of three equal boxes in a row. The
      // taps of a channel add up to its weight.
      const kernel=(variances,weights,level,scale)=>{
        const taps=B.uTaps.value,center=B.uCenter.value,overhead=level?1/3+.25-.75/4**level:0;
        let reach=0;
        const spline=variances.map((variance,channel)=>{
          if(!weights[channel])return null;
          // Take off what the downsampling and the upsampling already add.
          const residual=variance/(scale*scale)-overhead;
          if(!(residual>0))return i=>i===0?1:0;
          const step=.5/Math.sqrt(residual);
          reach=Math.max(reach,1.5/step);
          return i=>{const t=i*step;return t<.5?.75-t*t:t<1.5?.5*(1.5-t)**2:0;};
        });
        const count=Math.min(MAX_TAPS,Math.ceil(reach/2));
        const sums=spline.map((at,channel)=>{
          if(!at)return 1;
          let sum=at(0);
          for(let i=1;i<=count*2;i++)sum+=2*at(i);
          return sum/weights[channel];
        });
        center.set(...spline.map((at,channel)=>at?at(0)/sums[channel]:0));
        for(let i=0;i<count;i++){
          let near=0,far=0;
          for(let channel=0;channel<3;channel++){
            const at=spline[channel],a=at?at(2*i+1)/sums[channel]:0,b=at?at(2*i+2)/sums[channel]:0;
            taps[i*4+channel]=a+b;near+=a;far+=b;
          }
          taps[i*4+3]=2*i+1+(far?far/(near+far):0);
        }
        B.uTapCount.value=count;
      };
      // Blur the channels that have a weight by their variances, in pixels, and
      // add the previous, wider glow. Call it for the widest glow first.
      const addGlow=(varX,varY,weights)=>{
        const {w,h,minVariance}=glowState,sizeOf=C.uGlowSize.value;
        const level=variances=>Math.min(10,Math.max(0,Math.floor(.5*Math.log2(
          Math.min(...variances.filter((_,channel)=>weights[channel]))/minVariance))));
        const x=level(varX),y=level(varY),input=mip(x,y),slot=glowState.slot++;
        const temp=target(256+slot*2,input.width,input.height),output=target(257+slot*2,input.width,input.height);
        kernel(varX,weights,x,w/input.width);
        B.uSource.value=input.texture;B.uStep.value.set(1/input.width,0);
        B.uWider.value=C.uGlow.value;B.uWiderSize.value.set(0,0,0,0);
        draw(this.blurMat,temp);
        kernel(varY,weights.map(weight=>weight?1:0),y,h/input.height);
        B.uSource.value=temp.texture;B.uStep.value.set(0,1/input.height);
        B.uWiderSize.value.copy(sizeOf);
        draw(this.blurMat,output);
        C.uGlow.value=output.texture;
        sizeOf.set(input.width,input.height,x?1:0,y?1:0);
      };
      const size=value=>value>0?value:0; // Expressions can return NaN or a negative width.
      this.pass={
        enabled:true,needsSwap:true,clear:false,renderToScreen:false,
        uniforms:{uvScale:vec2()},
        render:(passRenderer,writeBuffer,readBuffer)=>{
          renderer=passRenderer;
          const p=this.cached,uvScale=this.pass.uniforms.uvScale.value,expanded=this.expandedFrame;
          // Only this part of the buffer holds the layer.
          const w=Math.round(readBuffer.width*uvScale.x),h=Math.round(readBuffer.height*uvScale.y);
          const reference=this.parent&&this.parentLayer?.properties.resolution.get()||[w,h];
          // Widths are in layer pixels, whatever the preview size is.
          const scaleX=(expanded?expanded.sourceW:w)/reference[0],scaleY=(expanded?expanded.sourceH:h)/reference[1];
          C.uAdjustment.value=PZ.layer?.adjustment&&this.parent&&this.parentLayer instanceof PZ.layer.adjustment?1:0;
          C.uOriginal.value=readBuffer.texture;
          threshold.uSrcScale.value.copy(uvScale);
          C.uAspect.value=expanded?expanded.sourceH/expanded.sourceW:h/w;
          C.uAtmosScale.value.set(expanded?w/expanded.sourceW:1,expanded?h/expanded.sourceH:1);
          C.uAtmosOffset.value.set(expanded?-expanded.padX/expanded.sourceW:0,expanded?-expanded.padY/expanded.sourceH:0);
          threshold.uThreshold.value=p.threshold;
          threshold.uThresholdAdd.value.set(...p.thresholdAddColor);
          threshold.uFromAlpha.value=p.glowFromAlpha;
          threshold.uOpacityMode.value=expanded&&p.opacity===0?1:p.opacity;
          C.uBrightness.value=p.brightness;
          C.uColor.value.set(...p.color);
          C.uShow.value=p.show;
          C.uCombine.value=p.combine;
          C.uAffectAlpha.value=p.affectAlpha;
          C.uGlowUnder.value=p.glowUnderSource;
          C.uLight.value=p.lightBackground;
          C.uSourceOpacity.value=p.sourceOpacity;
          C.uAtmosAmp.value=p.atmosphereAmp*.5;
          C.uAtmosFreq.value=p.atmosphereFreq;
          C.uAtmosDetail.value=p.atmosphereDetail;
          C.uAtmosSeed.value=p.atmosphereSeed;
          C.uAtmosSpeed.value=p.atmosphereSpeed;
          C.uTime.value=p.time;
          C.uDither.value=p.brightness>0&&writeBuffer?.texture?.type===THREE.UnsignedByteType?1:0;
          C.uGlow.value=null;C.uGlowSize.value.set(0,0,0,0);
          C.uSharp.value.set(0,0,0);
          freshMips.clear();
          Object.assign(glowState,{w,h,source:readBuffer.texture,minVariance:[4,5.8,8,10][p.quality],slot:0});
          if(!p.show&&p.brightness>0){
            B.uReflect.value=p.edgeMode;
            const channels=[p.widthRed,p.widthGreen,p.widthBlue].map(size),xMul=size(p.widthX),yMul=size(p.widthY);
            if(p.engine===1){
              // Three boxes of radius width / 3 have this variance.
              const variance=(width,length,scale)=>{
                width=Math.min(3*Math.max(0,Math.floor(length/2)-1),width)||0;
                if(p.subpixel===0)width=Math.round(width);
                return width/3*(width/3+1)*scale*scale;
              };
              const varX=channels.map(c=>variance(size(p.glowWidth)*xMul*c,reference[0],scaleX));
              const varY=channels.map(c=>variance(size(p.glowWidth)*yMul*c,reference[1],scaleY));
              const isSharp=channels.map((_,i)=>varX[i]+varY[i]<1e-6);
              C.uSharp.value.set(...isSharp.map(Number));
              // Channels of similar width share one blur.
              let left=[0,1,2].filter(i=>!isSharp[i]);
              while(left.length){
                const limit=Math.max(...left.map(i=>channels[i]))/2.5;
                addGlow(varX,varY,[0,1,2].map(i=>left.includes(i)&&channels[i]>=limit?1:0));
                left=left.filter(i=>channels[i]<limit);
              }
            }else if(p.glowWidth>0){
              // Compatibility (legacy): a mix of blurs that double in size.
              const count=[3,4,5,5][p.quality];
              const axis=(a,b)=>a<.0001?0:Math.min(3,Math.sqrt(a/Math.max(b,.0001)));
              const xScale=axis(xMul,yMul),yScale=axis(yMul,xMul);
              const reach=Math.sqrt(xMul*yMul*scaleX*scaleY)*p.glowWidth/3;
              const weights=channels.map(c=>{
                const list=Array.from({length:count},(_,i)=>Math.exp(-.5*(Math.log(Math.max(.01,reach*c)/(6*2**i))/.78)**2));
                const sum=list.reduce((a,b)=>a+b);
                return list.map(weight=>weight/Math.max(sum,1e-12));
              });
              for(let i=count-1;i>=0;i--){
                const variance=scale=>Array(3).fill((.75+35*scale*scale)*(4**(i+1)-1)/3);
                addGlow(variance(xScale),variance(yScale),weights.map(list=>list[i]));
              }
            }
          }
          if(p.atmosphereAmp){
            const detail=Math.min(1,size(p.atmosphereDetail)),cell=(expanded?expanded.sourceW:w)/(2.8*p.atmosphereFreq);
            // Stop at octaves too faint to see. Draw the ones with large cells at quarter size.
            const count=detail===1?8:Math.min(8,1+Math.floor(Math.log(.004)/Math.log(detail)));
            const low=Math.min(count,Math.max(0,Math.floor(Math.log2(cell/32))+1));
            let energy=0;
            for(let i=0;i<count;i++)energy+=detail**(2*i);
            // Keep the noise contrast when Detail adds octaves.
            C.uNoiseGain.value=1/Math.sqrt(energy);
            C.uOctaves.value.set(low,count);
            if(low){
              const output=draw(this.noiseMat,target(512,levelSize(w,2),levelSize(h,2)));
              C.uNoise.value=output.texture;C.uNoiseSize.value.set(output.width,output.height,1,1);
            }
          }
          draw(this.compositeMat,writeBuffer);
        },
      };
      this.properties.load(data&&data.properties);
      if(/^S_Glow(?: HQ.*| \(beta [\d.]+\))?$/.test(data?.properties?.name||""))this.properties.name?.set("S_Glow (beta 1.1)");
      timeReady=true;
      const saved=data?.properties;
      if(saved?.time!==undefined && saved.timeMode===undefined){
        const savedTime=saved.time;
        const expression=typeof savedTime?.expression==="string"?savedTime.expression:savedTime?.expression?.source;
        const customKeys=Array.isArray(savedTime?.keyframes)&&savedTime.keyframes.some(key=>
          Number(key.value||0)!==0 || Number(key.frame||0)!==0);
        // Preserve explicit older clocks; migrate a plain "time" expression to Automatic.
        if(expression?.trim()!=="time" && (expression || customKeys))this.properties.timeMode.set(1);
      }
      this.syncAtmosphereTimeMode();
      this.update(0); // Ensure usable defaults before the first preview render.
    };
    this.toJSON=function(){return {type:this.type,properties:this.properties};};
    this.update=function(frame){
      if(!this.pass)return;
      this.cached={};
      for(const key of Object.keys(this.propertyDefinitions)){
        if(key==="enabled")continue;
        const value=this.properties[key].get(frame);
        this.cached[key]=this.propertyDefinitions[key].type===PZ.property.type.OPTION?Number(value):value;
      }
      this.pass.enabled=Number(this.properties.enabled.get(frame))===1;
    };
    this.resize=function(){};
    this.unload=function(){
      timeDisposed=true;
      this.releaseSupport?.();this.releaseSupport=null;
      this.borderResources?.dispose();this.borderResources=null;
      for(const target of this.targets?.values()||[])target.dispose();
      this.targets?.clear();
      for(const material of [this.extractMat,this.downMat,this.blurMat,this.noiseMat,this.compositeMat])material?.dispose();
      this.quad?.geometry.dispose();
    };
