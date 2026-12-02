"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { host, fixture, editorFor } = require("./helpers/editor-identity-host.cjs");
function recordCacheTouches(t) {
  const touches = [];
  globalThis.ZoidiumFrameCache = { touch: reason => touches.push(reason) };
  t.after(() => { delete globalThis.ZoidiumFrameCache; });
  return touches;
}
function setup(pointerDrag) {
  const { PZ } = host();
  const { project, layer } = fixture({ PZ });
  const editor = editorFor(PZ, project);
  const property = layer.properties.position.objects[1];
  property.keyframes.push(new PZ.keyframe(20,40,24));
  const gel = { pz_object:property, pz_valueScale:1, _gid:1 };
  const elements = Array.from(property.keyframes, kf => ({pz_object:kf,parentElement:{parentElement:gel},
    classList:{contains:()=>true},pz_handles:{}}));
  elements[0].nextElementSibling=elements[1];elements[1].previousElementSibling=elements[0];
  let move, up;
  PZ.ui.graph = function () {};
  require("../plugins/graph-plus/interaction.js")({PZ,focusNoScroll(){},beginPointerDrag: pointerDrag || function(_el,_e,m,u){move=m;up=u;}});
  require("../plugins/graph-plus/operations.js")({PZ});
  const graph=Object.assign(new PZ.ui.graph(),{editor,propertyOps:new PZ.ui.properties(editor),
    svg:{getBoundingClientRect:()=>({left:0,top:0})},screenToGraph:(x,y)=>({x,y}),
    selectedKeys:()=>[elements[0]],updateHandles(){},refreshAdjacentCurves(){},updateStatus(){},updateViewBox(){}});
  const listeners={};const el={addEventListener:(type,fn)=>{listeners[type]=fn;}};
  graph.attachHandleHandlers(el,1,elements[0]);
  const event=extra=>({button:0,clientX:10,clientY:0,stopPropagation(){},preventDefault(){},...extra});
  return {PZ,graph,editor,project,property,elements,listeners,event,sequence(events, start={}){
    listeners.pointerdown(event(start));for(const change of events)move(event({clientX:20,clientY:-4,...change}));up(event(events.at(-1)));
  },drag(extra={}){
    listeners.pointerdown(event(extra));move(event({clientX:20,clientY:-4,...extra}));up(event(extra));
  }};
}
test("preset handle drag converts the segment in exactly one native history step",()=>{
  const s=setup(),before=JSON.stringify(s.project);
  s.drag();const after=JSON.stringify(s.project);
  assert.notEqual(after,before);assert.equal(s.property.keyframes[1].tween,257);
  assert.equal(s.editor.history.undoStack.length,1);
  s.editor.history.undo();assert.equal(JSON.stringify(s.project),before);
  s.editor.history.redo();assert.equal(JSON.stringify(s.project),after);
});
test("live Alt edges break and rejoin handles with one exact native undo step",()=>{
  for (const [initial, start, events, expected] of [
    [true, {}, [{}, {altKey:true}], false],
    [true, {altKey:true}, [{altKey:true}], false],
    [false, {}, [{}, {altKey:true}, {altKey:false}], true],
    [true, {}, [{altKey:true}, {altKey:false}, {altKey:true}], false]
  ]) {
    const s=setup();s.property.keyframes[0].continuousTangent=initial;
    const before=JSON.stringify(s.project);
    s.sequence(events,start);assert.equal(s.property.keyframes[0].continuousTangent,expected);
    const after=JSON.stringify(s.project);assert.equal(s.editor.history.undoStack.length,1);
    s.editor.history.undo();assert.equal(JSON.stringify(s.project),before);
    s.editor.history.redo();assert.equal(JSON.stringify(s.project),after);
  }
});
test("double-click handle reset uses one undo step",()=>{
 const s=setup();s.property.keyframes[0].controlPoints[1]=[20,5];const before=JSON.stringify(s.project);
 s.listeners.dblclick(s.event());assert.equal(s.editor.history.undoStack.length,1);
 assert.equal(JSON.stringify(s.property.keyframes[0].controlPoints),'[[-10,0],[10,0]]');
 s.editor.history.undo();assert.equal(JSON.stringify(s.project),before);
});
test("key value drags change only selected axes and share a delta across normalized axes", t => {
 const touches = recordCacheTouches(t);
 for(const grouped of [false,true]){
  const s=setup(),{graph,property,editor}=s;
  const props=Array.from(property.parent.parent.objects);
  const keys=props.map((p,i)=>{
   const gel={pz_object:p,pz_valueScale:i ? .01 : .001,_gid:i};
   return {pz_object:p.keyframes[0],parentElement:{parentElement:gel},classList:{contains:()=>true},
    addEventListener(){}};
  });
  const selected=grouped?keys:[keys[1]];let move,up;
  const PZ={ui:{graph:function(){},properties:{prototype:{setValue:graph.propertyOps.setValue}}}};
  require("../plugins/graph-plus/interaction.js")({PZ,focusNoScroll(){},beginPointerDrag: function(_el,_e,m,u){move=m;up=u;}});
  // Exercise the drag closure with the native property operations and history.
  graph.selectedKeys=()=>selected;graph.timeKeys=x=>x;graph.updateKeyframe=()=>{};
  graph.snapFrame=x=>Math.round(x);graph.updateLegend=()=>{};
  PZ.ui.graph.prototype.attachKeyframeHandlers.call(graph,keys[1]);
  const before=JSON.stringify(s.project),values=props.map(p=>p.keyframes[0].value);
  keys[1]._g2down(s.event());move(s.event({clientY:-10,ctrlKey:true}));
  assert.deepEqual(touches.splice(0), ["graph-plus-keyframe-drag"]);
  up(s.event());
  assert.deepEqual(props.map((p,i)=>p.keyframes[0].value-values[i]),grouped?[1000,1000]:[0,1000]);
  assert.equal(editor.history.undoStack.length,1);
  editor.history.undo();assert.equal(JSON.stringify(s.project),before);
 }
});

test("vertical value drag keeps a fractional key time through undo and redo", () => {
 const s=setup(), {graph,property,editor}=s;
 const key=property.keyframes[0]; key.frame=0.25;
 const gel={pz_object:property,pz_valueScale:1,_gid:1};
 const el={pz_object:key,parentElement:{parentElement:gel},classList:{contains:()=>true},addEventListener(){}};
 let move,up;
 const PZ={ui:{graph:function(){},properties:{prototype:{setValue:graph.propertyOps.setValue}}}};
 require("../plugins/graph-plus/interaction.js")({PZ,focusNoScroll(){},beginPointerDrag(_el,_e,m,u){move=m;up=u;}});
 Object.assign(graph,{selectedKeys:()=>[el],timeKeys:x=>x,updateKeyframe(){},snapFrame:Math.round,updateLegend(){}});
 PZ.ui.graph.prototype.attachKeyframeHandlers.call(graph,el);
 const before=JSON.stringify(s.project);
 el._g2down(s.event());move(s.event({clientY:-10}));up(s.event());
 assert.equal(key.frame,0.25);
 const after=JSON.stringify(s.project);assert.notEqual(after,before);
 editor.history.undo();assert.equal(JSON.stringify(s.project),before);
 editor.history.redo();assert.equal(JSON.stringify(s.project),after);
});

test("Pan tool bypasses key and handle edits",()=>{
 const s=setup();s.graph.tool="pan";const before=JSON.stringify(s.project);
 s.listeners.pointerdown(s.event());assert.equal(s.editor.history.undoStack.length,0);
 assert.equal(JSON.stringify(s.project),before);
});


for (const ending of ["blur", "dispose", "lostpointercapture"]) test(`native handle drag ends once through ${ending} and history stays usable`, t => {
  const touches = recordCacheTouches(t);
  const { beginPointerDrag, gpPointerDrags } = require("../plugins/graph-plus/pointer.js");
  const s = setup(beginPointerDrag), root = {}, owner = new EventTarget();
  const target = new EventTarget();
  Object.assign(target, { ownerDocument: { defaultView: owner }, closest: () => root,
    setPointerCapture() {}, releasePointerCapture() {} });
  s.graph.attachHandleHandlers(target, 1, s.elements[0]);
  const event = (type, props = {}) => Object.assign(new Event(type), { pointerId: 7, clientX: 10, clientY: 0, button: 0, ...props });
  const before = JSON.stringify(s.project);
  target.dispatchEvent(event("pointerdown"));
  target.dispatchEvent(event("pointermove", { clientX: 30, clientY: -10 }));
  assert.deepEqual(touches, ["graph-plus-handle-drag"]);
  // A pointerup for a second finger cannot finish the first pointer's edit.
  target.dispatchEvent(event("pointerup", { pointerId: 8 }));
  assert.notEqual(s.editor.history.operation, null);
  let finishes = 0;
  const finish = s.editor.history.finishOperation;
  s.editor.history.finishOperation = function (...args) { finishes++; return finish.apply(this, args); };
  if (ending === "dispose") for (const end of Array.from(gpPointerDrags.get(root))) end(null);
  else if (ending === "blur") owner.dispatchEvent(new Event("blur"));
  else target.dispatchEvent(event(ending));
  owner.dispatchEvent(new Event("blur"));
  target.dispatchEvent(event("pointerup"));
  assert.equal(finishes, 1);
  assert.equal(gpPointerDrags.get(root).size, 0);
  assert.equal(s.editor.history.operation, null);
  const after = JSON.stringify(s.project);
  assert.notEqual(after, before);
  s.editor.history.undo(); assert.equal(JSON.stringify(s.project), before);
  s.editor.history.redo(); assert.equal(JSON.stringify(s.project), after);
});

test("a drag retired by a history reset cannot finish another operation", () => {
  const { beginPointerDrag, gpPointerDrags } = require("../plugins/graph-plus/pointer.js");
  const s = setup(beginPointerDrag), root = {}, owner = new EventTarget(), target = new EventTarget();
  Object.assign(target, { ownerDocument: { defaultView: owner }, closest: () => root });
  s.graph.attachHandleHandlers(target, 1, s.elements[0]);
  target._g2down(s.event());
  s.editor.history.finishOperation();
  owner.dispatchEvent(new Event("blur"));
  assert.equal(gpPointerDrags.get(root).size, 0);
  s.editor.history.startOperation();
  s.editor.history.finishOperation();
  assert.equal(s.editor.history.operation, null);
});
