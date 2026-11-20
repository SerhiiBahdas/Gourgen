import {test} from 'node:test';
import assert from 'node:assert/strict';
import {arrowPath,markerGeometry} from '../src/arrows.mjs';
test('straight, elbow, and curved arrows retain their exact endpoints',()=>{
  const start={x:10,y:20},end={x:110,y:70};
  assert.equal(arrowPath(start,end),'M10 20 L110 70');
  assert.equal(arrowPath(start,end,'elbow'),'M10 20 H60 V70 H110');
  assert.equal(arrowPath(start,end,'curve'),'M10 20 C30.8333 61.6667 64.1667 78.3333 110 70');
});
test('open and bar heads have no fill and use independent vector geometry',()=>{
  assert.equal(markerGeometry('open').fill,'none');
  assert.equal(markerGeometry('bar').fill,'none');
  assert.equal(markerGeometry('circle').tag,'circle');
  assert.notEqual(markerGeometry('diamond').d,markerGeometry('triangle').d);
});
