"use strict";
const test=require('node:test'),assert=require('node:assert/strict');
const {createAPI}=require('../plugins/expressions-plus/api');
class Sequence{} class Clip{} class Layer{} class PropertyList{}
const PZ={sequence:Sequence,clip:Clip,layer:Layer,propertyList:PropertyList};
const p=(name,value)=>({definition:{name},get:()=>value});
function graph(){
 const sequence=Object.assign(new Sequence(),{properties:{rate:p('Frame rate',30)},videoTracks:[]});
 const clip=Object.assign(new Clip(),{parent:sequence,start:10,length:100,properties:{time:p('Time',1)}});
 const layer=Object.assign(new Layer(),{parent:clip,properties:{name:p('Name','Scene'),position:p('Position',[1,2,3])},effects:[],objects:[]});clip.object=layer;
 const track={clips:[clip],getCurrentClip:()=>clip};sequence.videoTracks.push(track);
 const effect={parent:layer,properties:{name:p('Name','Glow'),radius:p('Radius',20)}};layer.effects.push(effect);
 const property=p('Opacity',.5);property.parent=layer;
 const control=p('Amount',7);control.properties={name:p('Name','Amount')};control.parent=sequence;control.definition.zoidiumControlId='c1';
 const reads=[];
 const api=createAPI({PZ,owner:layer,property,frame:20,time:1,base:.5,read:(p,f)=>{reads.push(f);return p.get(f);},baseAt:(p,f)=>f/30,controls:()=>[control],methods:{random:n=>Math.sin(n),linear:(a,b,t)=>a+(b-a)*t,clamp:(v,a,b)=>v.map(n=>Math.max(a,Math.min(b,n)))}});
 return {...api,sequence,clip,layer,property,control,reads};
}
test('API crosses layers/effects/parents and paths using copied values',()=>{
 const {api,reads}=graph();
 assert.equal(api.thisObject.name,'Scene');assert.equal(api.layer('Scene').effect('Glow')('Radius'),20);
 assert.equal(api.thisComp.layer(1).effect('Glow').param('Radius'),20);
 assert.equal(api.prop('/Scene/Glow/Radius'),20);
 assert.equal(api.thisLayer.property('Position').value[1],2);
 assert.equal(api.thisObject.parent.name,'');assert.equal(api.thisObject.parent(2),api.thisSequence);
 assert.equal(api.control('Old name','c1'),7);assert.throws(()=>api.control('Amount','missing'),/not found/);assert.equal(api.controls.Amount,7);assert.equal(api.control('Amount'),7);assert.ok(reads.every(Number.isFinite));
 const value=api.thisLayer.property('Position').value;value[0]=900;assert.equal(api.thisLayer.property('Position').value[0],1);
 assert.equal(Object.getPrototypeOf(api),null);assert.equal(Object.getPrototypeOf(api.thisObject),null);
 assert.equal(api.thisObject.parentObject,undefined);assert.equal(api.thisObject.threeObj,undefined);
});
test('checkbox controls return numeric values for saved string keys',()=>{
 const {api,control}=graph();
 control.definition.zoidiumControlKind='Checkbox';
 for(const value of ['0','1']){
  control.get=()=>value;
  assert.equal(api.control('Amount'),Number(value));
  assert.equal(api.control('Amount','c1'),Number(value));
  assert.equal(api.controls.Amount,Number(value));
  assert.equal(control.get(),value);
 }
});
test('property timing, derivatives and key records use seconds and one-based indices',()=>{
 const {property,layer,sequence}=graph();property.keyframes=[{frame:0,value:0},{frame:30,value:10}];
 const {api}=createAPI({PZ,owner:layer,property,sequence,frame:15,time:.5,base:5,read:(_p,f)=>f/3,baseAt:(_p,f)=>f/3,methods:{random:()=>0,clamp(){}}});
 assert.equal(api.thisProperty.numKeys,2);assert.equal(api.thisProperty.key(2).time,1);
 assert.equal(api.thisProperty.nearestKey(.7).index,2);assert.equal(api.thisProperty.valueAtTime(.5),5);
 assert.ok(Math.abs(api.thisProperty.velocity-10)<1e-10);assert.ok(Math.abs(api.thisProperty.speed-10)<1e-10);
 assert.throws(()=>api.thisProperty.key(0),/out of range/);
});
test('seeded streams reset while existing function identities remain intact',()=>{
 const a=graph(),b=graph();a.api.seedRandom(42,true);b.api.seedRandom(42,true);
 assert.deepEqual([a.overrides.get(a.methods.random)(),a.overrides.get(a.methods.random)()],[b.overrides.get(b.methods.random)(),b.overrides.get(b.methods.random)()]);
 assert.equal(a.methods.linear.length,3);assert.equal(a.overrides.get(a.methods.linear)(.5,0,1,10,20),15);
 assert.equal(a.overrides.get(a.methods.linear)(10,20,.25),12.5);
 assert.equal(a.overrides.get(a.methods.linear)(5,5,5,10,20),20);
 assert.equal(a.overrides.get(a.methods.linear)(4,5,5,10,20),10);
});

test('grouped handles sample no key values until a key is selected',()=>{
 const {layer,sequence}=graph();let baseCalls=0,metadataReads=0;
 const frames=Array.from({length:1000},(_,frame)=>({frame}));
 const axis=keys=>({get keyframes(){metadataReads++;return keys;}});
 const property={definition:{name:'Position'},objects:[axis(frames),axis(frames.slice().reverse()),axis(frames.filter(k=>k.frame%2===0))]};
 const nativeValue=[0,0,0];
 const {api}=createAPI({PZ,owner:layer,sequence,property,frame:15,time:.5,base:[1,2,3],read:()=>[1,2,3],baseAt:(_p,f)=>{baseCalls++;nativeValue.splice(0,3,f,f*2,f*3);return nativeValue;},methods:{random:()=>0,clamp(){}}});
 const handle=api.thisProperty;
 assert.deepEqual(handle.value,[1,2,3]);assert.equal(baseCalls,0);assert.equal(metadataReads,0);
 assert.equal(handle.numKeys,1000);assert.equal(baseCalls,0);assert.equal(metadataReads,3);
 const last=handle.key(1000);assert.deepEqual(last.value,[999,1998,2997]);assert.equal(last.time,999/30);assert.equal(baseCalls,1);
 last.value[0]=-1;
 assert.deepEqual(handle.key(1000).value,[999,1998,2997]);assert.equal(baseCalls,1);
 assert.deepEqual(handle.nearestKey(1.01),Object.assign(Object.create(null),{index:31,time:1,value:[30,60,90]}));
 assert.equal(baseCalls,2);assert.deepEqual(handle.key(1000).value,[999,1998,2997]);
 assert.equal(handle.nearestKey(.5/30).index,1); // Equidistant keys choose the earlier frame.
 assert.throws(()=>handle.key(1001),/out of range/);
});

test('scalar key records retain native order and copied values',()=>{
 const {layer,property}=graph();let baseCalls=0;
 property.keyframes=[{frame:30,value:[3,4]},{frame:0,value:[1,2]}];
 const {api}=createAPI({PZ,owner:layer,property,frame:0,time:0,base:[1,2],read:()=>0,baseAt:()=>{baseCalls++;return 0;},methods:{random:()=>0,clamp(){}}});
 assert.equal(api.thisProperty.numKeys,2);assert.equal(api.thisProperty.key(1).time,1);
 api.thisProperty.key(1).value[0]=100;
 assert.deepEqual(api.thisProperty.nearestKey(1).value,[3,4]);assert.equal(baseCalls,0);
});
