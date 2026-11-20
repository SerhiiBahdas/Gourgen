import test from 'node:test';
import assert from 'node:assert/strict';
import {PAGE_PRESETS,presetPoints,panelLabels,gridOffsets} from '../src/layout.mjs';
import {fromPoints,svgLengthToPoints} from '../src/core.mjs';

test('journal presets preserve exact final physical widths',()=>{
  for(const width of [89,180,183]){
    const preset=PAGE_PRESETS.find(item=>item.profile==='journal'&&item.width===width);
    assert.ok(Math.abs(fromPoints(presetPoints(preset).width,'mm')-width)<1e-10);
  }
});
test('SVG lengths distinguish physical print units from CSS pixels',()=>{
  assert.equal(svgLengthToPoints('1in'),72);
  assert.equal(svgLengthToPoints('96px'),72);
  assert.equal(svgLengthToPoints('96'),72);
  assert.equal(svgLengthToPoints('72pt'),72);
  assert.ok(Math.abs(svgLengthToPoints('25.4mm')-72)<1e-10);
  assert.equal(svgLengthToPoints('100%',123),123);
});

test('panel letters continue through z and preserve case',()=>{
  assert.deepEqual(panelLabels('y',4),['y','z','aa','ab']);
  assert.deepEqual(panelLabels('B',3),['B','C','D']);
  assert.deepEqual(panelLabels('3',3),['3','4','5']);
  assert.throws(()=>panelLabels('a-1',3));
});

test('panel grid preserves object sizes and applies exact gaps',()=>{
  const boxes=[{x:20,y:30,width:80,height:60},{x:110,y:40,width:100,height:50},{x:20,y:150,width:70,height:90}];
  const offsets=gridOffsets(boxes,2,12,18);
  const moved=boxes.map((box,index)=>({...box,x:box.x+offsets[index].x,y:box.y+offsets[index].y}));
  assert.equal(moved[0].x,20);assert.equal(moved[1].x,132);assert.equal(moved[1].y,30);
  assert.equal(moved[2].x,20);assert.equal(moved[2].y,138);
  assert.deepEqual(moved.map(box=>[box.width,box.height]),boxes.map(box=>[box.width,box.height]));
  assert.throws(()=>gridOffsets(boxes,0,10,10));
  assert.throws(()=>gridOffsets(boxes,2,-1,10));
});
