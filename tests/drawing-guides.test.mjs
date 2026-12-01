import test from 'node:test';
import assert from 'node:assert/strict';
import {angleFromVertical,angleDelta,guideIndex,snapDrawingPoint,moveWithGuides,resizeWithGuides,excludeGuideObjects,lineEndAt,lineEndCursor} from '../src/drawing-guides.mjs';
test('stretching a right edge snaps to another object without moving the opposite edge',()=>{
  const box={x:20,y:30,width:80,height:40},index=guideIndex([{id:'other',box:{x:200,y:60,width:30,height:40}}]);
  const result=resizeWithGuides(box,'e',{x:98,y:1},{index,tolerance:4});
  assert.deepEqual(result.bounds,{x:20,y:30,width:180,height:40});assert.equal(result.point.x,200);
  assert.deepEqual(result.guides.map(guide=>guide.axis),['x']);
});
test('corner resizing keeps proportions, snaps on the constrained ray and excludes the selected object',()=>{
  const box={x:0,y:0,width:100,height:50},index=guideIndex([{id:'selected',box},{id:'other',box:{x:200,y:80,width:30,height:40}}]);
  const filtered=excludeGuideObjects(index,['selected']);assert.ok(filtered.x.every(point=>point.id!=='selected'));
  const result=resizeWithGuides(box,'se',{x:97,y:48},{index:filtered,tolerance:5,lockAspect:true});
  assert.equal(result.bounds.width,200);assert.equal(result.bounds.height,100);
  const northwest=resizeWithGuides({x:100,y:50,width:100,height:50},'nw',{x:-98,y:-49},{lockAspect:true});
  assert.equal(northwest.bounds.x+northwest.bounds.width,200);assert.equal(northwest.bounds.y+northwest.bounds.height,100);
});
test('angles describe actual page geometry against vertical, independently of endpoint order',()=>{
  assert.equal(angleFromVertical({x:0,y:0},{x:0,y:10}),0);
  assert.equal(angleFromVertical({x:0,y:0},{x:10,y:0}),90);
  assert.equal(angleFromVertical({x:0,y:10},{x:10,y:0}),45);
  assert.equal(angleFromVertical({x:10,y:0},{x:0,y:10}),45);
  assert.equal(angleDelta(45,20),-25);
  assert.equal(angleDelta(-80,80),-20);
});
test('drawing endpoints snap to existing endpoints and aligned object edges',()=>{
  const index=guideIndex([{id:'line',points:[{x:100,y:100},{x:180,y:140}]},{id:'panel',box:{x:250,y:50,width:100,height:80}}]);
  const endpoint=snapDrawingPoint(index,{x:102,y:98},{tolerance:6});assert.deepEqual(endpoint.point,{x:100,y:100});assert.equal(endpoint.target,'endpoint');
  const edge=snapDrawingPoint(index,{x:247,y:200},{tolerance:6});assert.equal(edge.point.x,250);assert.equal(edge.point.y,200);
  const free=snapDrawingPoint(index,{x:210,y:210},{tolerance:6});assert.deepEqual(free.point,{x:210,y:210});assert.equal(free.guides.length,0);
});
test('smart snapping respects Shift angle constraints and uses zoom-adjusted tolerances',()=>{
  const index=guideIndex([{id:'target',points:[{x:103,y:105}]}]);
  const locked=snapDrawingPoint(index,{x:100,y:100},{start:{x:0,y:0},tolerance:6,constrain:true});
  assert.ok(Math.abs(locked.point.x-locked.point.y)<1e-9);
  assert.equal(snapDrawingPoint(index,{x:100,y:100},{tolerance:2}).guides.length,0);
  assert.equal(snapDrawingPoint(index,{x:100,y:100},{tolerance:6}).target,'endpoint');
});
test('moving a selection snaps its edges and centers along enabled axes',()=>{
  const box={x:14,y:25,width:50,height:10};
  const index=guideIndex([{id:'fixed',box:{x:81,y:40,width:57,height:23}},{id:'self',box}]);
  const moved=moveWithGuides(box,{x:14,y:13},{index:excludeGuideObjects(index,['self']),tolerance:4});
  assert.deepEqual(moved.offset,{x:17,y:15});
  assert.deepEqual(moved.guides.map(g=>g.axis),['x','y']);
  assert.deepEqual(moveWithGuides(box,{x:14,y:0},{index,tolerance:4,axes:['x']}).offset,{x:17,y:0});
});
test('a press near either end of a line takes that end, and the middle moves the line',()=>{
  const start={x:10,y:20},end={x:110,y:20};
  assert.equal(lineEndAt(start,end,{x:13,y:21}),0);
  assert.equal(lineEndAt(start,end,{x:105,y:19}),1);
  assert.equal(lineEndAt(start,end,{x:60,y:20}),null);
  assert.equal(lineEndAt(start,end,{x:19,y:20}),null);
  // A wide stroke is still taken by its end when the press is off the center line.
  assert.equal(lineEndAt(start,end,{x:108,y:32}),1);
  // The reach follows the zoom, and on a short line each end keeps a third.
  assert.equal(lineEndAt(start,end,{x:19,y:20},10),0);
  assert.equal(lineEndAt({x:0,y:0},{x:0,y:9},{x:0,y:4}),null);
  assert.equal(lineEndAt({x:0,y:0},{x:0,y:9},{x:0,y:2.5}),0);
  assert.equal(lineEndAt({x:0,y:0},{x:0,y:9},{x:0,y:7}),1);
  assert.equal(lineEndAt(start,start,start),null);
});
test('the cursor over a line end lies along the line',()=>{
  assert.equal(lineEndCursor({x:0,y:0},{x:50,y:2}),'ew-resize');
  assert.equal(lineEndCursor({x:50,y:2},{x:0,y:0}),'ew-resize');
  assert.equal(lineEndCursor({x:0,y:0},{x:1,y:-40}),'ns-resize');
  // Screen y grows downward: a line falling to the right runs from north-west to south-east.
  assert.equal(lineEndCursor({x:0,y:0},{x:30,y:30}),'nwse-resize');
  assert.equal(lineEndCursor({x:0,y:30},{x:30,y:0}),'nesw-resize');
});
