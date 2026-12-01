import test from 'node:test';
import assert from 'node:assert/strict';
import {transformTargets,reflowText} from '../src/svg.mjs';

// The few element features that transformTargets reads.
class Element{
  constructor(localName,attributes={},children=[]){
    Object.assign(this,{localName,attributes,children,parentElement:null});
    for(const child of children)child.parentElement=this;
  }
  hasAttribute(name){return name in this.attributes;}
  descendants(){return this.children.flatMap(child=>[child,...child.descendants()]);}
  querySelectorAll(selector){
    assert.equal(selector,'[data-object-id]');
    return this.descendants().filter(node=>node.hasAttribute('data-object-id'));
  }
  closest(selector){
    for(let node=this;node;node=node.parentElement)if(selector.split(',').includes(node.localName))return node;
    return null;
  }
}
const object=(name='path',children=[])=>new Element(name,{'data-object-id':name},children);
const clip=(...children)=>new Element('g',{'clip-path':'url(#clip)'},children);

test('a clipped curve moves with the wrapper that holds its clipping region',()=>{
  const curve=object(),label=object('text'),wrapper=clip(curve),root=new Element('svg',{},[wrapper,label]);
  assert.deepEqual(transformTargets([curve,label],root),[wrapper,label]);
  assert.deepEqual(transformTargets([label],root),[label]);
});
test('a shared clipping region moves only when all of its artwork moves',()=>{
  const first=object(),second=object(),wrapper=clip(first,second),root=new Element('svg',{},[wrapper]);
  assert.deepEqual(transformTargets([first],root),[first]);
  // Both curves resolve to the same wrapper, which is transformed once.
  assert.deepEqual(transformTargets([first,second],root),[wrapper]);
});
test('nested wrappers resolve to the outermost region that is wholly selected',()=>{
  const curve=object(),other=object(),inner=clip(curve),plain=new Element('g',{},[inner]),outer=clip(plain);
  const page=clip(outer,other),root=new Element('svg',{},[page]);
  assert.deepEqual(transformTargets([curve],root),[outer]);
  assert.deepEqual(transformTargets([curve,other],root),[page]);
});
test('groups, unclipped wrappers and clip definitions leave the object as the target',()=>{
  const member=object(),group=object('g',[member]),wrapper=clip(group);
  const loose=object(),plain=new Element('g',{},[loose]);
  const source=object('rect'),definitions=new Element('defs',{},[new Element('clipPath',{},[source])]);
  const masked=object('image'),mask=new Element('g',{mask:'url(#mask)'},[definitions,masked]);
  const root=new Element('svg',{},[wrapper,plain,mask]);
  // A selected group carries its members, so its wrapper is wholly selected.
  assert.deepEqual(transformTargets([group],root),[wrapper]);
  assert.deepEqual(transformTargets([loose],root),[loose]);
  // Shapes that only define a region are not artwork to wait for.
  assert.deepEqual(transformTargets([masked],root),[mask]);
});

// A text run with the attribute and measuring features that reflowText reads.
class Run extends Element{
  constructor(attributes,length){super('tspan',attributes);this.length=length;}
  getAttribute(name){return this.attributes[name]??null;}
  setAttribute(name,value){this.attributes[name]=String(value);}
  removeAttribute(name){delete this.attributes[name];}
  getComputedTextLength(){return this.length;}
  get previousElementSibling(){const runs=this.parentElement.children;return runs[runs.indexOf(this)-1]??null;}
}
test('a run that continues a line follows the new width of the run before it',()=>{
  // "−" and "0.4" of one label in two subsets of a font, then a second line.
  const minus=new Run({x:'30.86',y:'271'},8.2),digits=new Run({x:'36.7 42.26 45.04',y:'271','data-continues-run':'true'},19.5);
  const exponent=new Run({x:'56.2',y:'271','data-continues-run':'true'},4),line=new Run({x:'30.86 36',y:'283'},12);
  const text=new Run({},0);text.children=[minus,digits,exponent,line];for(const run of text.children)run.parentElement=text;
  text.querySelectorAll=selector=>text.children.filter(run=>selector==='tspan'||'data-continues-run' in run.attributes);
  reflowText(text);
  // After a size change the minus sign is 8.2 wide: the digits start where it ends, and so on along the line.
  assert.equal(minus.getAttribute('x'),'30.86');
  assert.ok(Math.abs(digits.getAttribute('x')-39.06)<1e-9);
  assert.ok(Math.abs(exponent.getAttribute('x')-58.56)<1e-9);
  // A run that starts its own line keeps its start.
  assert.equal(line.getAttribute('x'),'30.86');
});
