// SPDX-License-Identifier: AGPL-3.0-only
import {svgElement,uid,relativeMatrix} from './svg.mjs';
import {multiply,inverse,rotate,scale,matrixString} from './core.mjs';
export const HEADS=[['none','None'],['triangle','Filled triangle'],['open','Open arrow'],['bar','Bar'],['circle','Circle'],['diamond','Diamond']];
export function arrowPath(start,end,shape='straight'){
  const p=n=>Number(n.toFixed(4)),a=`${p(start.x)} ${p(start.y)}`,b=`${p(end.x)} ${p(end.y)}`;
  if(shape==='elbow'){
    const mid=p((start.x+end.x)/2);
    return `M${a} H${mid} V${p(end.y)} H${p(end.x)}`;
  }
  if(shape==='curve'){
    const dx=end.x-start.x,dy=end.y-start.y;
    return `M${a} C${p(start.x+dx/3-dy*.25)} ${p(start.y+dy/3+dx*.25)} ${p(start.x+dx*2/3-dy*.25)} ${p(start.y+dy*2/3+dx*.25)} ${b}`;
  }
  return `M${a} L${b}`;
}
export function markerGeometry(style){
  if(style==='open')return {tag:'path',d:'M-9 -4 0 0 -9 4',fill:'none'};
  if(style==='bar')return {tag:'path',d:'M0 -5V5',fill:'none'};
  if(style==='circle')return {tag:'circle',cx:-3.5,cy:0,r:3.5};
  if(style==='diamond')return {tag:'path',d:'M0 0-5 -4-10 0-5 4Z'};
  return {tag:'path',d:'M0 0-9 -4-9 4Z'};
}
export function lineHead(el,end){
  return el.getAttribute('data-arrow-'+end)||(el.getAttribute('marker-'+end)?'custom':'none');
}
export function updateArrowMarkers(el,root){
  const color=el.getAttribute('stroke')||getComputedStyle(el).stroke||'#34383d';
  const scale=Math.max(1,Math.min(16,+(el.getAttribute('data-arrow-scale')||5)));
  for(const end of ['start','end']){
    const style=el.getAttribute('data-arrow-'+end);if(!style)continue;
    let id=el.getAttribute('data-arrow-'+end+'-id');
    let marker=id&&[...root.querySelectorAll('marker')].find(m=>m.id===id);
    if(style==='none'){el.removeAttribute('marker-'+end);if(marker)marker.remove();continue;}
    if(!HEADS.some(([v])=>v===style))continue;
    if(!marker){
      id='gourgen_arrow_'+uid();marker=svgElement('marker',{id});
      let defs=root.querySelector(':scope > defs');if(!defs){defs=svgElement('defs');root.prepend(defs);}defs.append(marker);
      el.setAttribute('data-arrow-'+end+'-id',id);
    }
    for(const [key,value] of Object.entries({viewBox:'-11 -6 22 12',refX:0,refY:0,markerWidth:scale*2.2,markerHeight:scale*1.2,orient:'auto',markerUnits:'strokeWidth',overflow:'visible'}))marker.setAttribute(key,value);
    const geometry=markerGeometry(style),{tag,...attrs}=geometry;
    const shape=svgElement(tag,{...attrs,fill:attrs.fill||color,stroke:attrs.fill==='none'?color:'none','stroke-width':1.5,'stroke-linejoin':'miter','stroke-linecap':'butt',transform:end==='start'?'scale(-1 1)':'scale(1 1)'});
    marker.replaceChildren(shape);el.setAttribute('marker-'+end,`url(#${id})`);
  }
  compensateFixedMarkers(el,root);
}
export function compensateFixedMarkers(el,root,{targetRoot=root,localWidth=null}={}){
  if(!el.hasAttribute('data-fixed-stroke'))return;
  const width=+el.getAttribute('data-fixed-stroke'),local=localWidth??parseFloat(getComputedStyle(el).strokeWidth);if(!(local>0))return;
  const world=relativeMatrix(el,root);world[4]=world[5]=0;
  let length;try{length=el.getTotalLength();}catch{return;}if(!length)return;
  for(const end of ['start','end']){
    const id=el.getAttribute('data-arrow-'+end+'-id'),marker=id&&targetRoot.querySelector('[id="'+CSS.escape(id)+'"]');if(!marker?.firstElementChild)continue;
    const a=el.getPointAtLength(end==='start'?0:Math.max(0,length-.1)),b=el.getPointAtLength(end==='start'?Math.min(.1,length):length),dx=b.x-a.x,dy=b.y-a.y;
    const localAngle=Math.atan2(dy,dx)*180/Math.PI,worldAngle=Math.atan2(world[1]*dx+world[3]*dy,world[0]*dx+world[2]*dy)*180/Math.PI;
    try{const compensation=multiply(inverse(multiply(world,rotate(localAngle))),multiply(rotate(worldAngle),scale(width/local,width/local)));
      marker.firstElementChild.setAttribute('transform',matrixString(end==='start'?multiply(compensation,scale(-1,1)):compensation));
    }catch{}
  }
}
export function setArrowEndpoints(el,start,end,shape=el.getAttribute('data-arrow-shape')||'straight'){
  el.setAttribute('data-arrow-shape',shape);el.setAttribute('data-arrow-points',JSON.stringify([start,end]));
  el.setAttribute('d',arrowPath(start,end,shape));
}
