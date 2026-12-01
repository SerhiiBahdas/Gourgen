import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../src/core.mjs';
test('nested transforms round-trip through inverse',()=>{
  const m=c.multiply(c.translate(14,-35),c.multiply(c.rotate(37),c.scale(2,3)));
  const original={x:240,y:11};const result=c.point(c.inverse(m),c.point(m,original));
  assert.ok(c.almost(original.x,result.x,1e-8));assert.ok(c.almost(original.y,result.y,1e-8));
});
test('singular transforms fail explicitly',()=>assert.throws(()=>c.inverse(c.scale(0)),/singular/));
test('transformed bounds include all corners',()=>assert.deepEqual(c.transformBox({x:0,y:0,width:10,height:20},c.translate(10,5)),{x:10,y:5,width:10,height:20}));
test('font matching ignores PDF subset prefixes and style suffixes',()=>{
  assert.equal(c.fontFamily('AJUDEO+SourceSans3-Regular'),c.fontFamily('SourceSans3-Bold'));
  assert.equal(c.fontFamily('"Arial-BoldMT"'),c.fontFamily('Arial'));
  assert.equal(c.fontFamily('HelveticaNeue-Bold'),c.fontFamily('Helvetica Neue'));
  assert.equal(c.fontFamily('QUWOMR+Gourgen-SourceSans3-Bold-0aa1e00f724433ce'),c.fontFamily('SourceSans3-Regular'));
  assert.equal(c.fontDisplayName('QUWOMR+Gourgen-SourceSans3-Bold-0aa1e00f724433ce'),'SourceSans3-Bold');
});
test('PDF subset font families are valid quoted CSS names',()=>{
  assert.equal(c.cssFontFamily('PYDKGK+SourceSansVariable-Roman'),'"PYDKGK+SourceSansVariable-Roman"');
  assert.equal(c.cssFontFamily('"PYDKGK+SourceSansVariable-Roman"'),'"PYDKGK+SourceSansVariable-Roman"');
  assert.equal(c.cssFontFamily('Helvetica Neue, sans-serif'),'"Helvetica Neue", sans-serif');
});
test('font replacement expands ligatures without changing scientific notation',()=>{
  assert.equal(c.editableText('eﬀect, shi\ue033, x₂ ± α',{'\ue033':'ft'}),'effect, shift, x₂ ± α');
  assert.equal(c.editableText('a',{'a':'untrusted replacement'}),'a');
});
test('combined filters match font and size without selecting images',()=>{
  const f={fontFamily:'Arial',fontSize:24};
  assert.ok(c.matchesAppearance({type:'text',fontFamily:'ABCDEF+ArialMT',fontSize:24.01},f));
  assert.ok(!c.matchesAppearance({type:'image',fontFamily:'Arial',fontSize:24},f));
  assert.ok(!c.matchesAppearance({type:'text',fontFamily:'Arial',fontSize:32},f));
});
test('line width matching requires an actual stroke',()=>{
  assert.ok(c.matchesAppearance({stroke:'#000',strokeWidth:1.5},{strokeWidth:1.5}));
  assert.ok(!c.matchesAppearance({stroke:'none',strokeWidth:1.5},{strokeWidth:1.5}));
});
test('colors from CSS and SVG normalize consistently',()=>assert.ok(c.matchesAppearance({fill:'rgb(255, 0, 0)'},{fill:'#f00'})));
test('text search matches ligatures in imported PDF text',()=>assert.ok(c.matchesAppearance({text:'eﬀect'},{text:'effect'})));
test('distribution creates equal edge gaps and preserves endpoints',()=>{
  const b=[{x:0,y:0,width:10,height:10},{x:19,y:3,width:20,height:10},{x:90,y:5,width:10,height:10}];
  assert.deepEqual(c.distributionOffsets(b),[{x:0,y:0},{x:21,y:0},{x:0,y:0}]);
});
test('horizontal distribution lays out a vertical stack with positive gaps',()=>{
  const boxes=[
    {x:160,y:20,width:100,height:40},
    {x:184,y:72,width:40,height:25},
    {x:145,y:108,width:120,height:60},
  ];
  const page={x:0,y:0,width:300,height:200};
  const offsets=c.distributionOffsets(boxes,'x',{page});
  const row=boxes.map((box,index)=>({...box,x:box.x+offsets[index].x,y:box.y+offsets[index].y}));
  const firstGap=row[1].x-(row[0].x+row[0].width);
  const secondGap=row[2].x-(row[1].x+row[1].width);
  assert.ok(firstGap>0);
  assert.ok(c.almost(firstGap,secondGap));
  assert.ok(row.every(box=>box.y+box.height/2===94));
  assert.ok(row[0].x>=0&&c.almost(row[2].x+row[2].width,page.width));
});
test('vertical distribution separates coincident axes of horizontal lines',()=>{
  const boxes=[{x:0,y:20,width:10,height:0},{x:20,y:20,width:20,height:0},{x:50,y:20,width:30,height:0}];
  const offsets=c.distributionOffsets(boxes,'y');
  assert.ok(offsets[1].y>offsets[0].y);
  assert.equal(offsets[2].y-offsets[1].y,offsets[1].y-offsets[0].y);
  assert.ok(boxes.every((box,index)=>box.x+offsets[index].x+box.width/2===40));
});
test('align can use page bounds',()=>assert.deepEqual(c.alignmentOffsets([{x:20,y:30,width:10,height:20}],'right',{x:0,y:0,width:100,height:100}),[{x:70,y:0}]));
test('history preserves redo and truncates it after an edit',()=>{
  const h=new c.CommandHistory();let v=0;v=2;h.push({label:'set',undo:()=>v=0,redo:()=>v=2});
  assert.equal(h.undo(),'set');assert.equal(v,0);h.redo();assert.equal(v,2);h.undo();h.push({undo(){},redo(){}});assert.equal(h.future.length,0);
});
test('poster dimensions and raster limits use print points',()=>{
  assert.equal(c.toPoints(42,'in'),3024);assert.deepEqual(c.rasterSize(72,144,300),{width:300,height:600});
  assert.deepEqual(c.rasterSize(20.5,21.5,72),{width:20,height:22});
  assert.throws(()=>c.rasterSize(4532,3024,600),/megapixels/);
});
test('path simplification preserves meaningful corners',()=>assert.deepEqual(c.simplifyPoints([{x:0,y:0},{x:1,y:0},{x:2,y:0},{x:2,y:5}],.1),[{x:0,y:0},{x:2,y:0},{x:2,y:5}]));
test('exact spacing leaves the reference and cross-axis positions fixed',()=>{
  const boxes=[{x:0,y:2,width:12,height:5},{x:30,y:3,width:20,height:6},{x:70,y:5,width:8,height:5}];
  assert.deepEqual(c.spacingOffsets(boxes,'x',1,4),[{x:14,y:0},{x:0,y:0},{x:-16,y:0}]);
  assert.deepEqual(c.spacingOffsets(boxes.slice(1),'x',0,3),[{x:0,y:0},{x:-17,y:0}]);
});
test('a project is named after its file once that file has another name',()=>{
  assert.equal(c.projectFileName('Joint angles'),'Joint angles.gourgen');
  // Saved under the offered name, the document keeps its own name.
  assert.equal(c.projectName('Joint angles','Joint angles.gourgen'),'Joint angles');
  // A name with a slash is offered as its last part, and still belongs to the document.
  assert.equal(c.projectName('Rate/time','time.gourgen'),'Rate/time');
  // Saved under a new name or renamed in the Finder, it takes the name of the file.
  assert.equal(c.projectName('Joint angles - notebook default','Joint angles - cleaned.gourgen'),'Joint angles - cleaned');
  assert.equal(c.projectName('Untitled poster','Figure 2.JSON'),'Figure 2');
  assert.equal(c.projectName('Untitled poster','.gourgen'),'Untitled poster');
  assert.equal(c.projectName('Untitled poster'),'Untitled poster');
});
