import test from 'node:test';
import assert from 'node:assert/strict';
import {styledRuns,plainRuns,flowText,flowAreaText,replaceRunText,formatRunRange,stylesInRange} from '../src/text-layout.mjs';
const measure=runs=>plainRuns(runs).length;
test('formatting only 50 in 450 leaves 4 on its original baseline',()=>{
  const runs=formatRunRange([{text:'450'}],1,3,{script:'super'});
  assert.deepEqual(runs,[{text:'4'},{text:'50',script:'super'}]);
  assert.deepEqual(formatRunRange(runs,1,3,{script:'sub'}),[{text:'4'},{text:'50',script:'sub'}]);
  assert.deepEqual(formatRunRange(runs,1,3,{script:null}),[{text:'4'},{text:'50',script:null}]);
});
test('character formatting preserves other styles and handles a surrogate pair',()=>{
  const before=[{text:'α 450',bold:true},{text:' 🧠μ',italic:true}];
  const next=formatRunRange(before,3,5,{script:'sub'});
  assert.equal(plainRuns(next),'α 450 🧠μ');
  assert.deepEqual(stylesInRange(next,3,5),[{bold:true,script:'sub'}]);
  const normal=formatRunRange([{text:'bold',bold:true}],1,3,{bold:false});
  assert.deepEqual(normal,[{text:'b',bold:true},{text:'ol',bold:false},{text:'d',bold:true}]);
  assert.deepEqual(formatRunRange([{text:'a🧠b'}],1,3,{italic:true}),[{text:'a'},{text:'🧠',italic:true},{text:'b'}]);
});
test('a format chosen at the caret applies to new typing only',()=>{
  assert.deepEqual(replaceRunText([{text:'H'}],'H','H2',{script:'sub'}),[{text:'H'},{text:'2',script:'sub'}]);
});
test('typed trailing spaces advance layout before the next letter is entered',()=>{
  for(let count=1;count<=5;count++){
    const text='Your text follows'+' '.repeat(count);
    const result=flowText([{text}],{measure,slot:()=>({x:0,y:12,width:100}),maxRows:10});
    assert.equal(plainRuns(result.lines[0].runs),text);
    assert.equal(result.lines[0].width,text.length);
    assert.equal(result.lines[0].end,text.length);
  }
});
test('literal indentation, whitespace-only text and blank final lines remain editable',()=>{
  const layout=text=>flowText([{text}],{measure,slot:row=>({x:2,y:10+row*12,width:100}),maxRows:10});
  assert.equal(plainRuns(layout('  alpha').lines[0].runs),'  alpha');
  assert.equal(layout('   ').lines[0].width,3);
  const result=layout('alpha  \n\n');
  assert.deepEqual(result.lines.map(line=>plainRuns(line.runs)),['alpha  ','','']);
  assert.deepEqual(result.lines.map(line=>[line.start,line.end,line.y]),[[0,7,10],[8,8,22],[9,9,34]]);
  assert.equal(flowText([{text:'alpha\n'}],{measure,slot:()=>({x:0,y:10,width:100}),maxRows:1}).overflow,1);
});
test('editing visible text preserves emphasis around the inserted text',()=>{
  const runs=styledRuns('The **bold label** uses μm');
  const edited=replaceRunText(runs,plainRuns(runs),'The strong label uses μm');
  assert.equal(plainRuns(edited),'The strong label uses μm');
  assert.ok(edited.some(run=>run.bold&&run.text==='strong label'));
});
test('insertion and deletion preserve Unicode and surrounding styles',()=>{
  const runs=[{text:'α '},{text:'βμ',italic:true},{text:' 🧠'}];
  const inserted=replaceRunText(runs,plainRuns(runs),'α βXμ 🧠');
  assert.equal(plainRuns(inserted),'α βXμ 🧠');assert.ok(inserted.some(run=>run.italic&&run.text==='βXμ'));
  assert.deepEqual(replaceRunText(inserted,plainRuns(inserted),''),[]);
});

test('emphasis stays attached to words across line wraps',()=>{
  const result=flowText(styledRuns('**alpha beta gamma**'),{measure,slot:row=>({x:0,y:row,width:6}),maxRows:10});
  assert.deepEqual(result.lines.map(line=>plainRuns(line.runs)),['alpha','beta','gamma']);
  assert.ok(result.lines.every(line=>line.runs.filter(run=>run.text.trim()).every(run=>run.bold)));
  assert.equal(result.overflow,0);
});
test('text follows changing shape widths and reports overset content',()=>{
  const result=flowText(styledRuns('alpha beta gamma delta'),{measure,slot:row=>({x:row,y:row,width:[3,8,5][row]||0}),maxRows:3});
  assert.deepEqual(result.lines.map(line=>plainRuns(line.runs)),['alp','ha beta','gamma']);
  assert.ok(result.overflow>0);
});
test('hard line breaks and long Unicode words remain editable',()=>{
  const result=flowText(styledRuns('αβγδ\n10^{2} μm'),{measure,slot:row=>({x:2,y:row,width:3}),maxRows:10});
  assert.equal(result.lines.map(line=>plainRuns(line.runs)).join('').replace(/ /g,''),'αβγδ102μm');
  assert.ok(result.lines.flatMap(line=>line.runs).some(run=>run.script==='super'));
});

const area = {top: 12, bottom: 92, slotAt: (top, size) =>
  top + size <= 92 ? {x: 2, y: top + .8 * size, top, size, width: 10} : null,
};
const layout = {measure, lineSize: () => 10, lineHeight: 1.2, centered: true};

test('vertical centering positions the full block and preserves horizontal alignment', () => {
  const runs = [{text: 'alpha\nbeta'}];
  const result = flowAreaText(runs, area, {...layout, align: 'end'});
  assert.deepEqual(result.lines.map(line => [line.x, line.y]), [[7, 49], [8, 61]]);
  assert.equal(result.overflow, 0);
});

test('vertical centering rewraps text where a shape widens', () => {
  const curved = {...area, slotAt: (top, size) => {
    const line = area.slotAt(top, size);
    return line && {...line, width: line.y >= 43 && line.y <= 67 ? 12 : 5};
  }};
  const result = flowAreaText([{text: 'alpha beta'}], curved, layout);
  assert.equal(result.overflow, 0);
  assert.deepEqual(result.lines.map(line => [plainRuns(line.runs), line.y]), [['alpha beta', 55]]);
});

test('centered blank text keeps a caret position and overflow stays indicated', () => {
  const empty = flowAreaText([], area, {...layout, align: 'middle'});
  assert.deepEqual(empty.lines, [{x: 7, y: 55, width: 0, runs: [], start: 0, end: 0}]);
  const runs = [{text: 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda'}];
  const top = flowAreaText(runs, area, {...layout, centered: false});
  const centered = flowAreaText(runs, area, layout);
  assert.ok(top.overflow > 0);
  assert.equal(centered.overflow, top.overflow);
  assert.deepEqual(centered.lines.map(line => plainRuns(line.runs)), top.lines.map(line => plainRuns(line.runs)));
});

test('a font and size change affects only the selected characters and survives typing', () => {
  const source = 'Title\nAuthors';
  const runs = formatRunRange([{text: source, bold: true}], 6, source.length, {fontFamily: 'Georgia', fontSize: 18});
  assert.deepEqual(runs, [
    {text: 'Title\n', bold: true},
    {text: 'Authors', bold: true, fontFamily: 'Georgia', fontSize: 18},
  ]);
  assert.deepEqual(replaceRunText(runs, source, source + '!').at(-1),
    {text: 'Authors!', bold: true, fontFamily: 'Georgia', fontSize: 18});
});

test('mixed type sizes reserve each line’s height and center the complete block', () => {
  const runs = [{text: 'Title\n', fontSize: 30}, {text: 'Authors', fontSize: 10}];
  const lineSize = parts => parts.reduce((largest, run) => Math.max(largest, run.fontSize || 10), 10);
  const result = flowAreaText(runs, area, {...layout, lineSize});
  assert.deepEqual(result.lines.map(line => [line.top, line.size]), [[29, 30], [65, 10]]);
  assert.equal(result.overflow, 0);
  const tooShort = {...area, bottom: 50, slotAt: (top, size) => top + size <= 50 ? area.slotAt(top, size) : null};
  const clipped = flowAreaText(runs, tooShort, {...layout, lineSize});
  assert.equal(clipped.overflow, 'Authors'.length);
});
