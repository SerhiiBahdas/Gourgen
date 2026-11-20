// SPDX-License-Identifier: AGPL-3.0-only
import {parsePath,pathData,transformPath} from './path-points.mjs';
import {svgElement,XLINK} from './svg.mjs';
import {translate} from './core.mjs';

const geometryAttributes = new Set(['d','x','y','x1','y1','x2','y2','cx','cy','r','rx','ry','width','height','points','href']);
const length = (element,key) => element[key]?.baseVal?.value || 0;
const at = (type,x,y) => ({type,end:{x,y}});
const arc = (rx,ry,x,y) => ({...at('A',x,y),arc:[rx,ry,0,0,1]});

function geometry(element) {
  if(element.localName==='path')return parsePath(element.getAttribute('d')||'');
  if(element.localName==='line')return [at('M',length(element,'x1'),length(element,'y1')),at('L',length(element,'x2'),length(element,'y2'))];
  if(element.localName==='polyline'||element.localName==='polygon'){
    const segments=Array.from({length:element.points.numberOfItems},(_,i)=>{
      const {x,y}=element.points.getItem(i);
      return at(i===0?'M':'L',x,y);
    });
    if(element.localName==='polygon'&&segments.length)segments.push({type:'Z'});
    return segments;
  }
  if(element.localName==='rect'){
    const x=length(element,'x'),y=length(element,'y'),w=length(element,'width'),h=length(element,'height');
    const rx=Math.min(w/2,element.hasAttribute('rx')?length(element,'rx'):length(element,'ry'));
    const ry=Math.min(h/2,element.hasAttribute('ry')?length(element,'ry'):length(element,'rx'));
    if(rx>0&&ry>0)return [at('M',x+rx,y),at('L',x+w-rx,y),arc(rx,ry,x+w,y+ry),at('L',x+w,y+h-ry),
      arc(rx,ry,x+w-rx,y+h),at('L',x+rx,y+h),arc(rx,ry,x,y+h-ry),at('L',x,y+ry),arc(rx,ry,x+rx,y),{type:'Z'}];
    return [at('M',x,y),at('L',x+w,y),at('L',x+w,y+h),at('L',x,y+h),{type:'Z'}];
  }
  if(element.localName==='circle'||element.localName==='ellipse'){
    const x=length(element,'cx'),y=length(element,'cy');
    const rx=length(element,element.localName==='circle'?'r':'rx'),ry=length(element,element.localName==='circle'?'r':'ry');
    return [at('M',x+rx,y),arc(rx,ry,x,y+ry),arc(rx,ry,x-rx,y),arc(rx,ry,x,y-ry),arc(rx,ry,x+rx,y),{type:'Z'}];
  }
  return [];
}

function referencedShape(element,artwork) {
  if(element.localName!=='use')return null;
  const href=element.getAttribute('href')||element.getAttributeNS(XLINK,'href');
  if(!href?.startsWith('#'))return null;
  const source=artwork.querySelector(`[id="${CSS.escape(href.slice(1))}"]`);
  if(!source||source.hasAttribute('transform')||source.hasAttribute('clip-path')||source.hasAttribute('mask'))return null;
  return source;
}

export function editablePath(element,artwork) {
  try{
    const source=referencedShape(element,artwork),segments=geometry(source||element);
    if(segments.filter(segment=>segment.end).length<2)return null;
    return source?transformPath(segments,translate(length(element,'x'),length(element,'y'))):segments;
  }catch{return null;}
}

export function writePath(element,segments,artwork,{forcePath=false}={}) {
  if(!forcePath&&element.localName==='line'&&segments.length===2&&segments[1].type==='L'){
    const [start,end]=segments.map(segment=>segment.end);
    for(const [attribute,value] of Object.entries({x1:start.x,y1:start.y,x2:end.x,y2:end.y}))element.setAttribute(attribute,value);
    return element;
  }
  if(!forcePath&&['polyline','polygon'].includes(element.localName)&&segments.slice(1).every(segment=>segment.type==='L'||segment.type==='Z')){
    element.setAttribute('points',segments.filter(segment=>segment.end).map(({end})=>`${end.x},${end.y}`).join(' '));
    return element;
  }
  let path=element;
  if(element.localName!=='path'){
    path=svgElement('path');
    for(const attr of element.attributes)if(!geometryAttributes.has(attr.localName))path.setAttributeNS(attr.namespaceURI,attr.name,attr.value);
    const source=referencedShape(element,artwork);
    if(source){
      // The instance's position is in the path. Keep presentation from the borrowed shape.
      for(const attr of source.attributes)if(!geometryAttributes.has(attr.localName)&&!attr.name.startsWith('data-')&&!['id','opacity'].includes(attr.name)){
        path.setAttributeNS(attr.namespaceURI,attr.name,attr.value);
      }
      const opacity=Number(getComputedStyle(element).opacity)*Number(getComputedStyle(source).opacity);
      if(opacity<1)path.setAttribute('opacity',opacity);
    }
    element.replaceWith(path);
  }
  path.setAttribute('d',pathData(segments));
  if(path.hasAttribute('data-arrow-points')&&segments.at(-1).end){
    path.setAttribute('data-arrow-points',JSON.stringify([segments[0].end,segments.at(-1).end]));
  }
  return path;
}
