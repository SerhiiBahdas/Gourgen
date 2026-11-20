// SPDX-License-Identifier: AGPL-3.0-only
import * as S from './svg.mjs';
import * as C from './core.mjs';
import * as O from './object-text.mjs';

function emptyOrigin(text,root,size){
  if(text.getAttribute('data-object-text')==='area'){
    const area=O.areaTextSlots(text,root),spacing=+text.getAttribute('data-line-height')||1.25;
    if(area)for(let row=0;row<5000;row++){
      const slot=area.slotAt(area.top+row*size*spacing,size);
      if(!slot)break;
      if(slot.width>0)return {point:{x:slot.x,y:slot.y},angle:0};
    }
  }
  const reference=text.querySelector('textPath')?.getAttribute('href')||text.getAttribute('data-text-path');
  if(reference?.startsWith('#')){
    const path=root.querySelector('[id="'+CSS.escape(reference.slice(1))+'"]');
    if(path?.getTotalLength){const length=path.getTotalLength(),offset=(+text.getAttribute('data-path-start')||parseFloat(text.querySelector('textPath')?.getAttribute('startOffset'))||0)/100*length,p=path.getPointAtLength(offset),q=path.getPointAtLength(Math.min(length,offset+.1));return {point:{x:p.x,y:p.y},angle:Math.atan2(q.y-p.y,q.x-p.x)};}
  }
  let origin;try{origin=JSON.parse(text.getAttribute('data-text-origin')||'null');}catch{}
  const first=text.querySelector('tspan');return {point:origin||{x:parseFloat(first?.getAttribute('x')||text.getAttribute('x')||0),y:parseFloat(first?.getAttribute('y')||text.getAttribute('y')||0)},angle:0};
}
export function textGeometry(text,plain,root){
  const size=parseFloat(getComputedStyle(text).fontSize)||12,count=text.getNumberOfChars(),entries=[],boundaries=new Map();
  let rendered=text.textContent,source=0,svgIndex=0;
  if(count!==rendered.length&&count!==[...rendered].length)rendered=rendered.replace(/\s+/g,' ').trim();
  const utf16=count===rendered.length;
  const characterSizes=[];
  if(count===rendered.length||count===[...rendered].length){
    const walker=document.createTreeWalker(text,NodeFilter.SHOW_TEXT);let node;
    while((node=walker.nextNode())){const fontSize=parseFloat(getComputedStyle(node.parentElement).fontSize)||size;for(const char of node.data)for(let index=0;index<(utf16?char.length:1);index++)characterSizes.push(fontSize);}
  }
  const valid=new Set([0,plain.length]);
  if(typeof Intl.Segmenter==='function')for(const part of new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(plain))valid.add(part.index);
  else{let offset=0;for(const char of plain){valid.add(offset);offset+=char.length;}}
  for(const char of rendered){
    if(svgIndex>=count)break;
    const index=svgIndex;svgIndex+=utf16?char.length:1;
    const semantic=S.textForEditing(text,char),found=plain.indexOf(semantic,source);
    if(found<0)continue;
    const startIndex=found,endIndex=found+semantic.length;source=endIndex;
    try{
      const a=text.getStartPositionOfChar(index),b=text.getEndPositionOfChar(index),box=text.getExtentOfChar(index),angle=text.getRotationOfChar(index)*Math.PI/180;
      if(!box.width&&!box.height&&!/\s/.test(char))continue;
      const fontSize=characterSizes[index]||size;
      const entry={svgIndex:index,startIndex,endIndex,start:{x:a.x,y:a.y},end:{x:b.x,y:b.y},box:{x:box.x,y:box.y,width:box.width,height:box.height},angle,size:fontSize};entries.push(entry);
      for(let offset=0;offset<=semantic.length;offset++)if(valid.has(startIndex+offset))boundaries.set(startIndex+offset,{index:startIndex+offset,point:{x:a.x+(b.x-a.x)*offset/semantic.length,y:a.y+(b.y-a.y)*offset/semantic.length},angle,size:fontSize});
    }catch{}
  }
  // Empty lines have no SVG glyph to measure, but still have a caret position.
  try{for(const line of JSON.parse(text.getAttribute('data-text-lines')||'[]')){
    if(line.start===line.end&&valid.has(line.start)&&Number.isFinite(line.x)&&Number.isFinite(line.y))boundaries.set(line.start,{index:line.start,point:{x:line.x,y:line.y},angle:0,size});
  }}catch{}
  if(!boundaries.size)boundaries.set(0,{index:0,...emptyOrigin(text,root,size),size});
  return {entries,boundaries:[...boundaries.values()].sort((a,b)=>a.index-b.index),size};
}
export function caretAt(geometry,index){
  let result=geometry.boundaries[0];for(const boundary of geometry.boundaries){if(boundary.index>index)break;result=boundary;}return result;
}
function caretEnds(caret){const {point:p,angle,size}=caret,s=Math.sin(angle),c=Math.cos(angle);return {x1:p.x+s*size*.83,y1:p.y-c*size*.83,x2:p.x-s*size*.2,y2:p.y+c*size*.2};}
export function indexAtPoint(geometry,point){
  let nearest=geometry.boundaries[0],best=Infinity;
  for(const boundary of geometry.boundaries){
    const line=caretEnds(boundary),dx=line.x2-line.x1,dy=line.y2-line.y1,t=C.clamp(((point.x-line.x1)*dx+(point.y-line.y1)*dy)/(dx*dx+dy*dy||1),0,1);
    const distance=(point.x-line.x1-t*dx)**2+(point.y-line.y1-t*dy)**2;
    if(distance<best){best=distance;nearest=boundary;}
  }
  return nearest.index;
}
export function indexAtClient(text,geometry,x,y){
  const inverse=text.getScreenCTM()?.inverse();if(!inverse)return 0;
  const point=new DOMPoint(x,y).matrixTransform(inverse);return indexAtPoint(geometry,point);
}
export function renderCursor(layer,text,geometry,input,root){
  layer.replaceChildren();layer.setAttribute('transform',C.matrixString(S.relativeMatrix(text,root)));
  const start=input.selectionStart,end=input.selectionEnd;
  if(start!==end)for(const entry of geometry.entries)if(entry.endIndex>start&&entry.startIndex<end)layer.append(S.svgElement('rect',{...entry.box,class:'text-range-highlight'}));
  const caret=caretAt(geometry,input.selectionDirection==='backward'?start:end);
  if(start===end)layer.append(S.svgElement('line',{...caretEnds(caret),class:'text-insertion-caret','vector-effect':'non-scaling-stroke'}));
  const matrix=text.getScreenCTM();if(matrix){
    const line=caretEnds(caret),point=new DOMPoint(line.x1,line.y1).matrixTransform(matrix);
    input.style.left=C.clamp(point.x,0,window.innerWidth-2)+'px';input.style.top=C.clamp(point.y,0,window.innerHeight-2)+'px';
    input.style.fontSize=Math.max(10,geometry.size*Math.hypot(matrix.c,matrix.d))+'px';
  }
}
