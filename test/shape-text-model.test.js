"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {PZ}=require("./shape-plus-host"),{createModel,clone}=require("../plugins/shape-plus/model");
const {holdValue}=require("../plugins/shape-plus/text-properties");
test("Source Text holds keys even when incoming keys have numeric tweens",()=>{
 const {Content}=createModel(PZ);const node=new Content("text");
 node.load({properties:{sourceText:{animated:true,keyframes:[{frame:0,value:"A",tween:1},{frame:30,value:"日本語",tween:1}]}}});
 assert.equal(node.properties.sourceText.get(15),"A");
 assert.equal(node.evaluate(15).properties.sourceText,"A");assert.equal(node.evaluate(30).properties.sourceText,"日本語");
 assert.equal(node.properties.name.get(),"日本語");
 assert.equal(holdValue({expression:{},get:frame=>"frame "+frame},12),"frame 12");
 const saved=clone(node),restored=new Content("text");restored.load(saved);assert.deepEqual(clone(restored),saved);
 assert.equal(restored.evaluate(15).properties.sourceText,"A");
});
test("text retains font references, paragraph properties and unknown axis channels",()=>{
 const {Content}=createModel(PZ);const node=new Content("text");
 const data={id:"text",properties:{font:"font-ref",fallbackFont:"jp-ref",textMode:"box",alignment:"justifyLeft",axis_wght:{animated:true,keyframes:[{frame:0,value:100,tween:1},{frame:30,value:900,tween:1}]}}};
 node.load(data);const saved=clone(node);assert.equal(saved.properties.font.keyframes[0].value,"font-ref");assert.equal(saved.properties.fallbackFont.keyframes[0].value,"jp-ref");
 assert.deepEqual(saved.properties.axis_wght,data.properties.axis_wght);
});
test("text controls include the owning clip's offset in local time",()=>{
 const {localFrame}=require("../plugins/shape-plus/text-properties");
 const property={tryGetParentOfType:()=>({start:20,offset:7})};
 assert.equal(localFrame(property,{playback:{currentFrame:30}},{clip:class{}}),17);
});

test("font, style and paragraph choices are native held dynamic channels",()=>{
 const {Content}=createModel(PZ);const node=new Content("text");
 node.load({properties:{font:{animated:true,keyframes:[{frame:0,value:"font-a",tween:1},{frame:30,value:"font-b",tween:1}]},textMode:{animated:true,keyframes:[{frame:0,value:"point",tween:1},{frame:30,value:"box",tween:1}]}}});
 assert.equal(node.evaluate(15).properties.font,"font-a");assert.equal(node.evaluate(30).properties.font,"font-b");
 assert.equal(node.evaluate(15).properties.textMode,"point");assert.equal(node.evaluate(30).properties.textMode,"box");
 for(const key of ["font","fallbackFont","fontStyle","caps","alignment","textMode"])assert.equal(node.properties[key].definition.dynamic,true);
});
test("inactive custom axis keys and expressions survive font switches and save/load",()=>{
 const {axes}=require("../plugins/shape-plus/text-properties");
 class PropertyList extends PZ.propertyList {
  add(key,definition){this[key]=new PZ.property(definition);this[key].parent=this;}
  remove(key){delete this[key];}
 }
 const host={...PZ,propertyList:PropertyList}, {Content}=createModel(host);
 const custom={animated:true,expression:"value + 2",keyframes:[{frame:0,value:3,tween:1},{frame:30,value:7,tween:1}]};
 const node=new Content("text");node.load({properties:{axis_custom:custom}});
 const withAxis={axes:{custom:{min:0,default:1,max:10}},style:"Regular",instances:[]}, without={axes:{},style:"Regular",instances:[]};
 axes(host,node,withAxis);assert.deepEqual(clone(node).properties.axis_custom,custom);
 axes(host,node,without);assert.equal(node.properties.axis_custom,undefined);
 const saved=clone(node);assert.deepEqual(saved.axisStore.axis_custom,custom);
 const restored=new Content("text");restored.load(saved);axes(host,restored,without);assert.deepEqual(clone(restored).axisStore.axis_custom,custom);
 axes(host,restored,withAxis);assert.deepEqual(clone(restored).properties.axis_custom,custom);assert.equal(clone(restored).axisStore,undefined);
});

test("named instances retain expression-driven axes and notify once",()=>{
 const {applyInstance}=require("../plugins/shape-plus/text-controls");
 const properties={axis_wght:{expression:"value*2"},axis_wdth:{}},writes=[],notices=[];
 applyInstance({wght:900,wdth:150},properties,(p,value)=>writes.push([p,value]),message=>notices.push(message));
 assert.deepEqual(writes,[[properties.axis_wdth,150]]);assert.equal(properties.axis_wght.expression,"value*2");assert.equal(notices.length,1);assert.match(notices[0],/wght/);
});
test("text choice setters use the clip-relative frame when native controls omit it",()=>{
 class Property extends PZ.property { set(value,frame){this.lastWrite=[value,frame];} }
 Property.type=PZ.property.type;
 class PropertyList extends PZ.propertyList {
  constructor(definitions,parent){super(definitions,parent);for(const key of Object.keys(this)){this[key]=new Property(definitions[key]);this[key].parent=this;this[key].tryGetParentOfType=()=>({start:20,offset:7});}}
 }
 const host={...PZ,property:Property,propertyList:PropertyList,clip:class{}};
 const old=global.window;global.window={CM:{playback:{currentFrame:30}}};
 try {
  const node=new (createModel(host).Content)("text");
  for(const key of ["font","fallbackFont","fontStyle","caps","alignment","textMode","sourceText"]){
   node.properties[key].set("value");assert.deepEqual(node.properties[key].lastWrite,["value",17]);
   node.properties[key].set("other",3);assert.deepEqual(node.properties[key].lastWrite,["other",3]);
  }
 } finally {if(old===undefined)delete global.window;else global.window=old;}
});

test("font axes that are not live properties yet move with the clip",()=>{
 const {Content}=createModel(PZ),axis=()=>({animated:true,keyframes:[{frame:0,value:100,tween:1},{frame:40,value:900,tween:1}]});
 for(const kind of ["text","textAnimator"]){
  const node=new Content(kind),frames=()=>{const saved=clone(node);return [saved.properties.axis_wght,saved.axisStore.axis_wdth].map(p=>p.keyframes.map(k=>k.frame));};
  node.load({properties:{axis_wght:axis(),name:"Axes"},axisStore:{axis_wdth:axis(),enabled_axis_wdth:1}});
  node.zoidiumMoveFrames(-20,1);assert.deepEqual(frames(),[[-20,20],[-20,20]]);
  node.zoidiumMoveFrames(20,1);assert.deepEqual(frames(),[[0,40],[0,40]]);
  node.zoidiumMoveFrames(0,2);assert.deepEqual(frames(),[[0,80],[0,80]]);
 }
});
