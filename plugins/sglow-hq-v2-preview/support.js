"use strict";
// Scoped UI and compositor support for S_Glow. No serialized layer sizes change.
const key="__sglowSupport8";
// CM3 never unloads a project that another one replaces. Its effects stay in
// this set until they are collected, and the set must not keep them in memory.
function effectSet(){
  const refs=new Set(),list=new WeakMap(),collected=new FinalizationRegistry(ref=>refs.delete(ref));
  return {
    has:effect=>list.has(effect),
    add(effect){if(list.has(effect))return;const ref=new WeakRef(effect);list.set(effect,ref);refs.add(ref);collected.register(effect,ref,ref);},
    delete(effect){const ref=list.get(effect);if(!ref)return;list.delete(effect);refs.delete(ref);collected.unregister(ref);},
    get size(){return [...this].length;},
    *[Symbol.iterator](){for(const ref of refs){const effect=ref.deref();if(effect)yield effect;}},
  };
}
// The hooks can outlive the effect that installs them, so they are created in a
// scope of their own that holds no effect.
function sharedState(PZ,THREE){
  const proto=PZ.compositor.prototype;
  let state=proto[key];
  if(!state){
    state={effects:effectSet(),layer:proto.renderLayer};proto[key]=state;
    if(PZ.ui?.edit?.prototype?.generateListItem){
      const ui=PZ.ui.edit.prototype;state.ui=ui;state.row=ui.generateListItem;
      state.style=document.createElement("style");
      state.style.textContent=".sglow-checkbox { appearance: none; -webkit-appearance: none; flex: 0 0 auto; width: 15px; height: 15px; margin: 0; padding: 0; border: 1px solid var(--zui-border-filter); border-radius: 2px; background: var(--zui-bg-input); cursor: pointer; position: relative; }\n.sglow-checkbox:checked { background: var(--zui-accent); border-color: var(--zui-accent); }\n.sglow-checkbox:checked::after { content: \"\"; position: absolute; left: 4px; top: 1px; width: 4px; height: 8px; border: solid var(--zui-text-bright); border-width: 0 2px 2px 0; transform: rotate(45deg); }\n.sglow-checkbox:focus-visible { outline: 2px solid var(--zui-value); outline-offset: 1px; }\n.sglow-checkbox:disabled { opacity: .5; cursor: default; }";
      document.head.appendChild(state.style);
      state.rowHook=function(list,object,index){
        const row=state.row.apply(this,arguments);
        if(object instanceof PZ.property && state.effects.has(object.parentObject)){
          const tip=object.definition.description;
          if(tip){row.title=tip;const label=row.firstElementChild?.querySelector("span");if(label)label.title=tip;}
          if(object===object.parentObject.properties.expandBorders){
            const select=row.querySelector("select"),box=row.querySelector(".editbox");
            if(select&&box){
              const input=document.createElement("input");input.type="checkbox";input.className="sglow-checkbox";
              input.setAttribute("aria-label","Expand Borders");input.title=tip;
              input.onchange=function(){
                PZ.ui.controls.editStart.call(this,object);
                try{object.set(input.checked?1:0,box.pz_frame);}
                finally{PZ.ui.controls.editFinish.call(this,object);}
              };
              select.hidden=true;box.appendChild(input);
              box.pz_update=frame=>{input.checked=Number(object.get(frame))===1;input.disabled=!!(object.animated&&object.expression);};
              input.checked=Number(object.get())===1;
            }
          }
        }
        if(state.effects.has(object)&&!this.options.hideAllListItemButtons){
          const reset=this.generateButton("reset"),history=this.editor.history,address=object.getAddress();
          reset.title="Reset all S_Glow settings";
          reset.setAttribute("aria-label",reset.title);
          const restore=data=>{
            const target=this.editor.project.addressLookup(address);
            const previous=JSON.parse(JSON.stringify(target.properties));
            target.applySettingsSnapshot(data);
            history.pushCommand(restore,previous);
          };
          reset.onclick=event=>{
            event.stopPropagation();history.startOperation();
            try{restore(undefined);history.finishOperation();}
            catch(error){history.discardOperation();throw error;}
          };
          row.children[1].classList.add("actions");
          row.children[1].appendChild(reset);
        }
        return row;
      };
      ui.generateListItem=state.rowHook;
    }
    state.layerHook=function(layer){
      const all=[];
      const collect=items=>{for(const item of items||[]){
        if(PZ.zoidium?.effectBypass?.bypassed(item))continue;
        if(item instanceof PZ.effect.group){if(item.enabled)collect(item.objects);}
        else if(item.pass?.enabled)all.push(item);
      }};
      collect(layer.effects);
      const expanding=all.filter(item=>state.effects.has(item)&&item.cached?.expandBorders===1);
      if(!expanding.length)return state.layer.apply(this,arguments);
      const owner=expanding[0],compositor=this,quad=layer.composite.quad;
      const savedScale=quad.scale.clone(),savedBefore=quad.onBeforeRender;
      const ownComposite=Object.getOwnPropertyDescriptor(this,"compositeScene");
      const composite=this.compositeScene,wrapped=[];
      let originalRead,originalWrite,active=false,composed=false;
      const frames=[];
      const begin=(renderer,read)=>{
        const native=layer.properties.resolution.get(),scale=owner.pass.uniforms.uvScale.value;
        const sw=Math.round(read.width*scale.x),sh=Math.round(read.height*scale.y);
        let nx=0,ny=0;
        // Clamp widths as the glow pass does: a negative or NaN value (an
        // expression can return either) adds no reach and never shrinks the pad.
        const span=(value,fallback)=>{const width=value??fallback;return width>0?width:0;};
        const reach=(cap,width)=>{width=Math.min(cap,width);return width>0?width:0;};
        for(const item of expanding){
          const p=item.cached,c=Math.max(span(p.widthRed,1),span(p.widthGreen,1.2),span(p.widthBlue,1.4)),glow=span(p.glowWidth,96);
          nx+=reach(3*Math.max(0,Math.floor(native[0]/2)-1),glow*span(p.widthX,1)*c);
          ny+=reach(3*Math.max(0,Math.floor(native[1]/2)-1),glow*span(p.widthY,1)*c);
        }
        const max=renderer.capabilities.maxTextureSize;
        const pad=(reach,size,layer)=>Math.min(Math.ceil((Math.ceil(reach)+4)*size/layer),Math.floor((max-size)/2));
        const px=pad(nx,sw,native[0]),py=pad(ny,sh,native[1]),w=sw+2*px,h=sh+2*py;
        let resources=owner.borderResources;
        if(!resources){
          const targets=[read.clone(),read.clone()];
          const mat=new THREE.ShaderMaterial({
            uniforms:{source:{value:null},scale:{value:new THREE.Vector2()},size:{value:new THREE.Vector2()},pad:{value:new THREE.Vector2()}},
            vertexShader:"varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}",
            fragmentShader:"precision highp float;varying vec2 vUv;uniform sampler2D source;uniform vec2 scale,size,pad;void main(){vec2 uv=(vUv-pad)/(vec2(1.)-2.*pad);if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))gl_FragColor=vec4(0.);else gl_FragColor=texture2D(source,uv*scale);}",
            depthTest:false,depthWrite:false,blending:THREE.NoBlending});
          const scene=new THREE.Scene(),mesh=new THREE.Mesh(new THREE.PlaneBufferGeometry(2,2),mat);
          scene.add(mesh);
          resources=owner.borderResources={targets,mat,scene,camera:new THREE.Camera(),dispose(){for(const t of targets)t.dispose();mat.dispose();mesh.geometry.dispose();}};
        }
        for(const t of resources.targets){if(t.width!==w||t.height!==h)t.setSize(w,h);t.viewport.set(0,0,w,h);}
        const u=resources.mat.uniforms;u.source.value=read.texture;u.scale.value.copy(scale);u.pad.value.set(px/w,py/h);
        renderer.render(resources.scene,resources.camera,resources.targets[0],true);
        originalRead=compositor.readBuffer;originalWrite=compositor.writeBuffer;
        compositor.readBuffer=resources.targets[0];compositor.writeBuffer=resources.targets[1];
        for(const item of all){if(state.effects.has(item)){
          frames.push([item,item.expandedFrame]);
          item.expandedFrame={sourceW:sw,sourceH:sh,padX:px,padY:py};
        }}
        quad.scale.x*=w/sw;quad.scale.y*=h/sh;
        quad.onBeforeRender=function(){
          savedBefore?.apply(this,arguments);this.material.uniforms?.uvScale?.value.set(1,1);
        };
        active=true;
      };
      const compositeHook=function(){
        if(active){this.readBuffer=originalRead;this.writeBuffer=originalWrite;composed=true;}
        return composite.apply(this,arguments);
      };
      this.compositeScene=compositeHook;
      try{
        for(const item of all){
          const pass=item.pass,render=pass.render;
          const hook=function(renderer,write,read,...rest){
            if(!active&&item===owner)begin(renderer,read);
            if(active){pass.uniforms.uvScale?.value.set(1,1);write=compositor.writeBuffer;read=compositor.readBuffer;}
            return render.call(this,renderer,write,read,...rest);
          };
          pass.render=hook;wrapped.push([pass,render,hook]);
        }
        return state.layer.apply(this,arguments);
      }finally{
        if(active&&!composed){this.readBuffer=originalRead;this.writeBuffer=originalWrite;}
        if(this.compositeScene===compositeHook){if(ownComposite)Object.defineProperty(this,"compositeScene",ownComposite);else delete this.compositeScene;}
        for(const [pass,render,hook] of wrapped)if(pass.render===hook)pass.render=render;
        for(const [item,frame] of frames)item.expandedFrame=frame;
        quad.scale.copy(savedScale);quad.onBeforeRender=savedBefore;
      }
    };
    proto.renderLayer=state.layerHook;
  }
  return state;
}
module.exports.install=function(effect,PZ,THREE){
  const proto=PZ.compositor.prototype,state=sharedState(PZ,THREE);
  state.effects.add(effect);
  // Release once. A second unload must not remove a newer effect from the set
  // or the hooks that a later install placed on the shared prototype.
  let released=false;
  return ()=>{
    if(released)return;
    released=true;
    state.effects.delete(effect);
    if(!state.effects.size&&proto[key]===state){
      if(proto.renderLayer===state.layerHook)proto.renderLayer=state.layer;
      if(state.ui&&state.ui.generateListItem===state.rowHook)state.ui.generateListItem=state.row;
      state.style?.remove();
      delete proto[key];
    }
  };
};

