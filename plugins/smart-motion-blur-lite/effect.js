"use strict";
// Independent reconstruction. The estimator operates on images, never clocks.
const effect=this,root="/plugins/smart-motion-blur-lite/";
const number=(key,frame,fallback,min,max)=>{let v;try{v=Number(effect._smbDebugSettings?.[key]??effect.properties[key]?.get(frame));}catch(_error){v=fallback;}return Math.min(max,Math.max(min,Number.isFinite(v)?v:fallback));};
const numeric=(name,value,min,max,step=.05)=>({dynamic:true,name,type:PZ.property.type.NUMBER,value,min,max,step,decimals:3});
const uniform=value=>({value}),v2=()=>uniform(new THREE.Vector2(1,1));
function settings(frame){return {enabled:number("enabled",frame,1,0,1)>=.5,quality:Math.round(number("quality",frame,1,0,3)),trackFrame:Math.round(number("trackFrame",frame,0,0,1)),sensitivity:number("sensitivity",frame,.7,0,1),strength:number("amount",frame,.5,0,10),radius:1270,debugVectors:0};}
function projectResolution(){
  try{const size=effect.parentProject?.sequence?.properties?.resolution?.get?.();if(Array.isArray(size)&&size[0]>0&&size[1]>0)return size;}catch(_error){}
  return null;
}
// The Quality level is the analysis size relative to the project resolution.
// The preview buffer caps it, so the effect never analyses more pixels than the
// preview holds. An export applies the level to its output frame.
function analysisPlan(quality,width,height,exporting){
  const project=projectResolution();
  return effect._smbAnalysisPlan?effect._smbAnalysisPlan({quality,width,height,projectWidth:project?.[0],projectHeight:project?.[1],exporting}):null;
}
// 1/8 can sample a small moving shape identically in both frames. Its retry
// analyses one level finer, once, and only when the coarsest field is zero.
function retryPlan(quality,width,height,exporting){
  const project=projectResolution();
  return effect._smbRetryAnalysisPlan?effect._smbRetryAnalysisPlan({quality,width,height,projectWidth:project?.[0],projectHeight:project?.[1],exporting}):null;
}
function renderContext(){
  try{const contexts=PZ.zoidium?.temporal?.contexts,context=contexts?.[contexts.length-1];if(context?.compositor)return context;}catch(_error){}
  return null;
}
function drawingForExport(context){
  if(context)return Boolean(context.exportPolicy);
  return effect._smbExporting===true;
}
// An older build patched PZ.compositor.prototype to force project-resolution
// previews. Restoring it on load makes an in-place plugin update return to
// Player+'s sizes without waiting for a page reload.
const LEGACY_PATCH="__zoidiumSmbLiteNative";
function removeLegacyResolutionPatch(){
  let proto,state;
  try{proto=PZ.compositor?.prototype;state=proto?.[LEGACY_PATCH];}catch(_error){return false;}
  if(!proto||!state)return false;
  try{
    if(proto.setSize===state.sizeHook)proto.setSize=state.setSize;
    if(proto.renderSequence===state.renderHook)proto.renderSequence=state.renderSequence;
    if(proto.unload===state.unloadHook)proto.unload=state.unload;
    delete proto[LEGACY_PATCH];
    for(const [root,requested] of state.roots||[]){
      try{state.setSize.call(root,...requested);}catch(_error){}
    }
  }catch(_error){}
  return true;
}
function createRuntime(){
  const material=new THREE.ShaderMaterial({vertexShader:"varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",fragmentShader:effect._zoidiumGetAsset("text",root+"shaders/reconstruct.glsl"),uniforms:{tCurrent:uniform(null),tFlow:uniform(null),uvScale:v2(),resolution:v2(),levelSize:v2(),strength:uniform(.5)},blending:THREE.NoBlending,premultipliedAlpha:true,depthTest:false,depthWrite:false});
  const analysisCopy=ZoidiumPluginApis.gl.createCopyPass(THREE);analysisCopy.material.blending=THREE.NoBlending;
  const runtime={reconstruct:new THREE.ShaderPass(material),analysisCopy,analysisTargets:null,analysisAtlases:null,analysisStorages:null,texture:null,current:null,previous:null,cache:null};
  runtime.gpuOwner={isZoidiumGpuOwner:true,dispose(){clearTargets(runtime);}};
  return runtime;
}
function clearTargets(runtime){for(const atlas of runtime.analysisAtlases?.values()||[])atlas.dispose();runtime.analysisAtlases=null;runtime.analysisStorages=null;for(const target of runtime.analysisTargets||[])target.dispose();runtime.analysisTargets=null;runtime.texture?.dispose();runtime.texture=null;runtime.cache=null;runtime.inputToken=null;runtime.current=runtime.previous=null;}
function equal(a,b){if(!a||!b||a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;return true;}
function readImage(renderer,target,storage,width,height){
  if(target.texture.type!==THREE.UnsignedByteType)throw new Error("Motion reference input must be an RGBA8 compositor target");
  width=width||target.width;height=height||target.height;
  if(!storage||storage.length!==width*height*4)storage=new Uint8Array(width*height*4);
  renderer.readRenderTargetPixels(target,0,0,width,height,storage);return storage;
}
function crop(bytes,sourceW,w,h){if(sourceW===w&&bytes.length===w*h*4)return bytes;const result=new Uint8Array(w*h*4);for(let y=0;y<h;y++)result.set(bytes.subarray(y*sourceW*4,(y*sourceW+w)*4),y*w*4);return result;}
function uploadField(runtime,field){
  let texture=runtime.texture;
  if(!texture||texture.image.width!==field.width||texture.image.height!==field.height){
    texture?.dispose();texture=new THREE.DataTexture(field.data,field.width,field.height,THREE.RGBAFormat,THREE.FloatType);
    texture.minFilter=texture.magFilter=THREE.LinearFilter;texture.generateMipmaps=false;texture.flipY=false;runtime.texture=texture;
  }else texture.image.data=field.data;
  texture.needsUpdate=true;
}
function draw(renderer,write,read){
  const runtime=effect._smbLite,c=effect._smbSettings||settings(0),uv=effect.pass.uniforms.uvScale.value;
  const copy=()=>{const p=effect._smbCopy;p.renderToScreen=effect.pass.renderToScreen;p.uniforms.uvScale.value.copy(uv);p.uniforms.uvOffset.value.set(0,0);p.uniforms.opacity.value=1;p.render(renderer,write,read,true);};
  if(!runtime||!c.enabled||!c.sensitivity||!c.strength)return copy();
  const samples=PZ.zoidium?.temporal?.resolveFrameSamples?.(effect)||[],previous=samples[0]?.target;
  if(!previous)return copy();
  const w=Math.max(1,Math.round(read.width*uv.x)),h=Math.max(1,Math.round(read.height*uv.y));
  if(w<6||h<6||previous.width<w||previous.height<h)return copy();
  const exporting=drawingForExport(renderContext());
  const plan=analysisPlan(c.quality,w,h,exporting);
  if(!plan)return copy();
  const retry=retryPlan(c.quality,w,h,exporting);
  const iw=plan.width,ih=plan.height;
  // resolveFrameSamples validates the host's complete input revision before
  // returning a stamped sample. Within that revision the same exact current
  // frame has the same input. Reuse only its field, never an old color frame.
  const sample=samples[0],frame=effect._zoidiumFrameSamplerFrame,token=runtime.inputToken;
  const reusable=PZ.zoidium?.debugDisableFrameSamplerInputReuse!==true&&sample?.stamp&&
    sample.stamp===previous.inputStamp&&Number.isFinite(frame)&&runtime.texture&&runtime.cache&&
    token&&token.stamp===sample.stamp&&token.target===previous&&token.frame===frame&&
    token.w===w&&token.h===h&&token.level===plan.level&&token.iw===iw&&token.ih===ih&&
    token.sensitivity===c.sensitivity&&token.uvX===uv.x&&token.uvY===uv.y&&token.renderer===renderer;
  const asyncField=effect._smbAsync?.field(renderer,samples,c.sensitivity,w,h,plan,retry);
  if(asyncField){
    if(runtime.cache?.field!==asyncField){uploadField(runtime,asyncField);runtime.cache={w,h,level:plan.level,iw,ih,sensitivity:c.sensitivity,current:null,previous:null,field:asyncField,finer:null};}
    runtime.inputToken=null;
  }else if(!reusable){
  if(!plan.exact&&effect._smbAsync)effect._smbAsync.stats.fallbacks=(effect._smbAsync.stats.fallbacks||0)+1;
  // One atlas per analysis size, keyed by size, and only for the sizes the
  // current plan can use. A still pair must read the finer inputs to prove it
  // is still, so that comparison is the only finer work it pays for; a frame
  // whose coarse field is nonzero never allocates the finer size at all.
  const atlases=runtime.analysisAtlases||(runtime.analysisAtlases=new Map());
  const allowed=new Set([iw+"x"+ih,retry?retry.width+"x"+retry.height:""]);
  for(const [size,atlas] of atlases)if(!allowed.has(size)){atlas.dispose();atlases.delete(size);}
  function ensureAtlas(aw,ah){
    const key=aw+"x"+ah;
    let atlas=atlases.get(key);
    if(!atlas){
      atlas=ZoidiumPluginApis.gl.createRenderTarget(THREE,aw,ah*2,{format:THREE.RGBAFormat,type:THREE.UnsignedByteType,minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,depthBuffer:false,stencilBuffer:false});
      atlases.set(key,atlas);
    }
    return atlas;
  }
  // Two identically sized viewports preserve the original copy shader's UV
  // interpolation. A size is sampled at most once per draw, so a cache check
  // and the retry that follows share one fresh readback instead of reading it
  // twice. Each size keeps its own readback buffer, so memoizing the coarse
  // pair survives the finer sample that follows it.
  const sampled=new Map(),storages=runtime.analysisStorages||(runtime.analysisStorages=new Map());
  function pairFor(size){
    const sizeKey=size.width+"x"+size.height,memo=sampled.get(sizeKey);
    if(memo)return memo;
    const aw=size.width,ah=size.height;
    let pair;
    if(aw===w&&ah===h){
      runtime.current=readImage(renderer,read,runtime.current);runtime.previous=readImage(renderer,previous,runtime.previous);
      pair={current:crop(runtime.current,read.width,aw,ah),previous:crop(runtime.previous,previous.width,aw,ah)};
    }else{
      const atlas=ensureAtlas(aw,ah);atlas.scissorTest=true;
      const pass=runtime.analysisCopy;pass.renderToScreen=false;pass.uniforms.uvOffset.value.set(0,0);pass.uniforms.opacity.value=1;
      atlas.viewport.set(0,0,aw,ah);atlas.scissor.set(0,0,aw,ah);
      pass.uniforms.uvScale.value.copy(uv);pass.render(renderer,atlas,read,true);
      atlas.viewport.set(0,ah,aw,ah);atlas.scissor.set(0,ah,aw,ah);
      pass.uniforms.uvScale.value.set(w/previous.width,h/previous.height);pass.render(renderer,atlas,previous,true);
      storages.set(sizeKey,readImage(renderer,atlas,storages.get(sizeKey),aw,ah*2));
      const bytes=aw*ah*4,storage=storages.get(sizeKey);
      pair={current:storage.subarray(0,bytes),previous:storage.subarray(bytes,bytes*2)};
    }
    sampled.set(sizeKey,pair);
    return pair;
  }
  const cache=runtime.cache,coarse=pairFor(plan);
  let field=null,finer=null,used=plan;
  if(cache&&cache.w===w&&cache.h===h&&cache.level===plan.level&&cache.iw===iw&&cache.ih===ih&&
    cache.sensitivity===c.sensitivity&&equal(cache.current,coarse.current)&&equal(cache.previous,coarse.previous)){
    field=cache.field;finer=cache.finer;
    // A retried field also depends on the finer inputs, which the coarse bytes
    // cannot identify: a still pair and a pair that only moves at 1/4 have the
    // same coarse bytes. Compare each stored image with its own fresh
    // counterpart before reusing the entry.
    if(field&&finer&&retry&&!effect._smbAnalysisRetry.samePair(finer,pairFor(retry))){field=null;finer=null;}
  }
  if(!field){
    const choice=effect._smbAnalysisRetry.choose(plan,retry,coarse,size=>pairFor(size),
      (pair,size)=>(plan.exact?effect._smbEstimator:effect._smbHalfEstimator).estimate(pair.current,pair.previous,size.width,size.height,c.sensitivity,w,h));
    field=choice.field;used=choice.plan;finer=choice.finer;
    if(used.width!==w||used.height!==h){const sx=(w-1)/(used.width-1),sy=(h-1)/(used.height-1);for(let i=0;i<field.data.length;i+=4){field.data[i]*=sx;field.data[i+1]*=sy;}}
    uploadField(runtime,field);
    const savedCurrent=cache?.current?.length===coarse.current.length?cache.current:new Uint8Array(coarse.current.length);
    const savedPrevious=cache?.previous?.length===coarse.previous.length?cache.previous:new Uint8Array(coarse.previous.length);
    savedCurrent.set(coarse.current);savedPrevious.set(coarse.previous);
    runtime.cache={w,h,level:plan.level,iw,ih,sensitivity:c.sensitivity,current:savedCurrent,previous:savedPrevious,field,
      finer:finer?{current:new Uint8Array(finer.current),previous:new Uint8Array(finer.previous)}:null};
  }
  runtime.inputToken={stamp:sample?.stamp,target:previous,frame,w,h,level:plan.level,iw,ih,sensitivity:c.sensitivity,uvX:uv.x,uvY:uv.y,renderer};
  }
  // Every level reconstructs the full image from its motion field. The field
  // texture keeps the estimator's own dimensions, and a reduced field is scaled
  // to the frame, so blur length stays proportional.
  const p=runtime.reconstruct,u=p.uniforms;u.tCurrent.value=read.texture;u.tFlow.value=runtime.texture;u.uvScale.value.copy(uv);u.resolution.value.set(w,h);u.levelSize.value.set(runtime.cache.field.width,runtime.cache.field.height);u.strength.value=c.strength;
  p.renderToScreen=effect.pass.renderToScreen;p.render(renderer,write,null,true);
}

effect.zoidiumClipClock=true;
ZoidiumPluginApis.defineFrameSampler.call(effect, {
  displayName: "ZSMB (beta 1.1)",
  properties: {
    qualityPresetVersion: {visible:false,name:"Quality preset version",type:PZ.property.type.NUMBER,value:2},
    quality: { dynamic:true,name:"Quality",type:PZ.property.type.OPTION,value:1,items:"Full;1/2;1/4;1/8",description:"Sets how much detail the motion analysis uses. Full analyses every pixel and is the most accurate and the slowest. 1/2, 1/4, and 1/8 analyse a smaller image for faster preview and faster export. Blur length stays the same at every level, and a smaller preview limits the analysis size." },
    enabled: { dynamic: true, name: "Enabled", type: PZ.property.type.OPTION, value: 1, items: "off;on", description: "Turn added motion blur on or off. Off passes through the current image without changing source timing." },
    trackFrame: { dynamic:true,name:"Track Frame",type:PZ.property.type.OPTION,value:0,items:"Previous;Next",description:"Choose the adjacent frame used for motion tracking. Previous compares against the preceding frame; Next compares against the following frame. Previous uses Next at frame 0 only. This does not shift the displayed source frame." },
    amount: { ...numeric("Blur Amount", 0.5, 0, 10, 0.5), decimals: 2, description: "Controls trail length after motion tracking. 0 adds no blur; the default 0.5 approximates a 180-degree shutter. Larger values produce longer trails. Identical neighboring frames may produce no added blur." },
    sensitivity: { ...numeric("Motion Sensitivity", 0.7, 0, 100, 1), scaleFactor: 0.01, dragstep: 0.1, decimals: 2, description: "Controls motion estimation separately from trail length. Lower it to reduce false motion or background smearing; raise it when large movements are missed. 0 bypasses blur. Default: 70. A reduced analysis level uses a faster, approximate response." },
  },
  getRequest(_effect, frame) {
    const c = settings(frame),reduced=c.quality>0;
    // After a cut the frame before the clip start is still readable.
    const past=frame+(effect.properties.zoidiumClockOffset||0);
    const offset=c.trackFrame===1||past===0?1:-1;
    return { enabled: c.enabled && c.sensitivity > 0 && (offset>0||past>0) && (c.debugVectors > 0 || (c.strength > 0 && c.radius > 0)), preserveInputRGB: true, lockCurrentFrame: true, reuseCurrentInput:reduced, frames: reduced?[offset,0]:[offset],decodeMedia:reduced?effect._smbDecodeMedia:null };
  },
  lifecycle: {
    load(data) {
      removeLegacyResolutionPatch();
      effect._smbExporting=false;
      effect._smbCopy = ZoidiumPluginApis.gl.createCopyPass(THREE);
      effect._smbCopy.material.blending = THREE.NoBlending;
      const requireEstimator=ZoidiumPluginApis.modules.createRequire(effect._zoidiumGetAsset.bind(effect),{root});
      const analysisMode=requireEstimator("./analysis-mode.js");
      effect._smbAnalysisPlan=analysisMode.analysisPlan;
      effect._smbRetryAnalysisPlan=analysisMode.retryAnalysisPlan;
      effect._smbAnalysisRetry=requireEstimator("./analysis-retry.js");
      effect._smbEstimator=requireEstimator("./estimator.js").createEstimator();
      effect._smbTooltips=requireEstimator("./tooltips.js").install(PZ,effect);
      effect._smbHalfEstimator=requireEstimator("./estimator.js").createSmoothEstimator();
      if(typeof Worker!=="undefined")effect._smbAsync=requireEstimator("./async-analysis.js").create(effect,THREE,PZ,root);
      if(typeof VideoDecoder!=="undefined"){
        effect._smbVideo=requireEstimator("./video-decoder.js").create(effect,THREE,root);
        effect._smbDecodeMedia=params=>effect._smbVideo?.decode(params);
      }
      try { effect._smbLite = createRuntime(); } catch (error) {
        console.warn("ZSMB is unavailable; passing through input.", error);
      }
      effect.pass = {
        enabled: true, needsSwap: true, clear: false, renderToScreen: false,
        uniforms: { uvScale: v2() }, render: draw,
      };
      effect.properties.load(data?.properties);
      // Version 2 introduced the 1/4 and 1/8 levels. Projects saved before it
      // only offered Full and 1/2 plus the older Quarter and Eighth values,
      // which the previous build mapped to 1/2.
      const presetVersion=Number(data?.properties?.qualityPresetVersion);
      if(!(presetVersion>=2)&&!effect.properties.quality.animated&&effect.properties.quality.get(0)>1){
        effect.properties.quality.set(1);
      }
      effect.properties.qualityPresetVersion?.set?.(2);
      const savedName=data?.properties?.name;
      if(typeof savedName === "string" && /^(?:Smart Motion Blur Lite|ZSMB)(?: v\d+| \(beta [\d.]+\))?$/.test(savedName)) {
        effect.properties.name?.set("ZSMB (beta 1.1)");
      }
    },
    update(frame) { effect._smbSettings = settings(frame); },
    prepare: async function (frame,context) {
      const c=settings(frame),compositor=context?.frameSamplerRoot||context?.compositor,exporting=Boolean(context?.exportPolicy);
      effect._smbExporting=exporting;
      const plan=analysisPlan(c.quality,compositor?.readBuffer?.width,compositor?.readBuffer?.height,exporting);
      const retry=retryPlan(c.quality,compositor?.readBuffer?.width,compositor?.readBuffer?.height,exporting);
      try{ if(!exporting) await effect._smbAsync?.prepare(frame,context,Object.assign({},c,{plan,retry})); }
      catch(error){context?.exportPolicy?.check?.();if(error?.name==="AbortError")return;if(!effect._smbAsyncWarned){effect._smbAsyncWarned=true;console.warn("ZSMB asynchronous analysis unavailable; using the exact synchronous path.",error);}}
    },
    resize() { effect._smbAsync?.invalidate();if (effect._smbLite) clearTargets(effect._smbLite); },
    unload() {
      effect._smbTooltips?.release();effect._smbTooltips=null;
      effect._smbAsync?.dispose();effect._smbAsync=null;
      effect._smbVideo?.dispose();effect._smbVideo=null;effect._smbDecodeMedia=null;
      const runtime = effect._smbLite;
      if (runtime) {
        clearTargets(runtime);
        ZoidiumPluginApis.gl.disposePass(runtime.reconstruct);
        ZoidiumPluginApis.gl.disposePass(runtime.analysisCopy);
      }
      ZoidiumPluginApis.gl.disposePass(effect._smbCopy);
      effect._smbEstimator = effect._smbHalfEstimator = effect._smbAnalysisPlan = effect._smbRetryAnalysisPlan = effect._smbAnalysisRetry = null;
      effect._smbLite = effect._smbCopy = effect.pass = null;
    },
  },
});

// Match the existing native frame samplers: media preparation needs sequence
// context even when CM3's layer.prepare() omits it. A deleted effect's
// parentProject getter throws, and an unloaded effect has nothing to prepare,
// so neither may reach the frame sampler.
const prepare = effect.prepare, load = effect.load, unload = effect.unload;
let unloaded = false;
effect.load = function () { unloaded = false; return load.apply(this, arguments); };
effect.unload = function () { unloaded = true; return unload.apply(this, arguments); };
effect.prepare = function (frame, context) {
  if (unloaded) return;
  if (context?.sequence) return prepare.call(this, frame, context);
  let project = null;
  try {
    project = typeof effect.tryGetParentOfType === "function" ? effect.tryGetParentOfType(PZ.project) : effect.parentProject;
  } catch (_error) { return; }
  if (!project?.sequence) return;
  return prepare.call(this, frame, Object.assign({}, context, { sequence: project.sequence }));
};
