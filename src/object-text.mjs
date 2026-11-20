// SPDX-License-Identifier: AGPL-3.0-only
import * as C from './core.mjs';
import * as S from './svg.mjs';
export const SHAPES=new Set(['rect','circle','ellipse','polygon','polyline','path','line']);
export function attachedText(el){
  if(el?.localName==='text')return el;
  const group=SHAPES.has(el?.localName)?el.parentElement:el;
  return group?.matches('g[data-shape-text]')?group.querySelector(':scope > text[data-object-text]'):null;
}
export function textShape(text,root){const id=(text.getAttribute('data-text-shape')||'').replace(/^#/,'');return id?root.querySelector('[id="'+CSS.escape(id)+'"]'):null;}
export function closedShape(shape){return ['rect','circle','ellipse','polygon'].includes(shape.localName)||shape.localName==='path'&&/z\s*$/i.test(shape.getAttribute('d')||'');}
export function selectedShape(el){if(SHAPES.has(el?.localName))return el;if(el?.matches('g[data-shape-text]'))return [...el.children].find(child=>SHAPES.has(child.localName));return null;}
export function createShapeText(shape,root,size,mode=null){
  let group=shape.parentElement.matches('g[data-shape-text]')?shape.parentElement:null;
  if(group)return {group,text:attachedText(group),created:false};
  group=S.svgElement('g',{'data-object-id':S.uid(),'data-user-group':'true','data-name':S.objectLabel(shape)+' with text'});
  if(shape.hasAttribute('transform')){group.setAttribute('transform',shape.getAttribute('transform'));shape.removeAttribute('transform');}
  shape.parentElement.insertBefore(group,shape);group.append(shape);
  shape.id||='shape_'+S.uid();
  const color=C.colorKey(getComputedStyle(shape).fill),fill=closedShape(shape)&&/^#[0-9a-f]{6}$/i.test(color)?C.readableTextColor([1,3,5].map(index=>parseInt(color.slice(index,index+2),16))):'#202631';
  const text=S.svgElement('text',{id:'text_'+S.uid(),'data-object-id':S.uid(),'data-object-text':mode||(closedShape(shape)?'area':'path'),'data-text-shape':'#'+shape.id,'data-source-text':'Your text','data-auto-text-color':'true','data-text-padding':size*.5,'data-line-height':1.25,'font-family':'Arial','font-size':size,fill,'xml:space':'preserve'});
  group.append(text);group.setAttribute('data-shape-text','#'+text.id);
  const m=S.relativeMatrix(group,root),sx=Math.hypot(m[0],m[1])||1,sy=Math.hypot(m[2],m[3])||1;
  S.setWorldMatrix(text,[m[0]/sx,m[1]/sx,m[2]/sy,m[3]/sy,m[4],m[5]],root);
  if(text.getAttribute('data-object-text')==='path')text.setAttribute('text-anchor','middle');
  return {group,text,created:true};
}
export function refreshTextColor(text,root){
  if(!text.hasAttribute('data-auto-text-color'))return;
  const shape=textShape(text,root);if(!shape)return;
  const color=C.colorKey(getComputedStyle(shape).fill);
  const fill=text.getAttribute('data-object-text')==='area'&&/^#[0-9a-f]{6}$/i.test(color)?C.readableTextColor([1,3,5].map(index=>parseInt(color.slice(index,index+2),16))):'#202631';
  text.setAttribute('fill',fill);
}
function shapeInText(text,shape,root){return C.multiply(C.inverse(S.relativeMatrix(text,root)),S.relativeMatrix(shape,root));}
function inside(shape,p){
  if(typeof shape.isPointInFill==='function')return shape.isPointInFill(new DOMPoint(p.x,p.y));
  const box=shape.getBBox();return C.contains(box,{x:p.x,y:p.y,width:0,height:0});
}
export function areaTextSlots(text,root){
  const shape=textShape(text,root);if(!shape)return null;
  const matrix=shapeInText(text,shape,root),inverse=C.inverse(matrix),box=C.transformBox(shape.getBBox(),matrix),padding=Math.max(0,+text.getAttribute('data-text-padding')||0);
  const top=box.y+padding,bottom=box.y+box.height-padding;
  return {top,bottom,slotAt:(lineTop,size)=>{
    if(lineTop+size>bottom+.00001)return null;
    const y=lineTop+size*.8;
    const contains=x=>inside(shape,C.point(inverse,{x,y:lineTop}))&&inside(shape,C.point(inverse,{x,y:lineTop+size}));
    let best=null,start=null;
    for(let i=0;i<=256;i++){
      const x=box.x+box.width*i/256,valid=contains(x);
      if(valid&&start===null)start=i;
      if(start!==null&&(!valid||i===256)){const end=valid?i:i-1;if(!best||end-start>best[1]-best[0])best=[start,end];start=null;}
    }
    if(!best)return {x:box.x+padding,y,width:0,top:lineTop,size};
    const left=box.x+box.width*best[0]/256+padding,right=box.x+box.width*best[1]/256-padding;
    return {x:left,y,width:Math.max(0,right-left),top:lineTop,size};
  }};
}
function baselinePoints(shape,matrix){
  const box=shape.getBBox(),points=[];
  if(shape.localName==='line')return [{x:+shape.getAttribute('x1'),y:+shape.getAttribute('y1')},{x:+shape.getAttribute('x2'),y:+shape.getAttribute('y2')}].map(point=>C.point(matrix,point));
  if(shape.localName==='rect'&&!(+shape.getAttribute('rx')||+shape.getAttribute('ry')))return [{x:box.x,y:box.y},{x:box.x+box.width,y:box.y},{x:box.x+box.width,y:box.y+box.height},{x:box.x,y:box.y+box.height},{x:box.x,y:box.y}].map(point=>C.point(matrix,point));
  if(['polyline','polygon'].includes(shape.localName)){
    const values=(shape.getAttribute('points')||'').match(/[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi)?.map(Number)||[];
    for(let i=0;i+1<values.length;i+=2)points.push(C.point(matrix,{x:values[i],y:values[i+1]}));
    if(shape.localName==='polygon'&&points.length)points.push(points[0]);return points;
  }
  if(['circle','ellipse'].includes(shape.localName)){
    const cx=+shape.getAttribute('cx'),cy=+shape.getAttribute('cy'),rx=+(shape.getAttribute('rx')||shape.getAttribute('r')),ry=+(shape.getAttribute('ry')||shape.getAttribute('r'));
    for(let i=0;i<=512;i++){const angle=Math.PI+i*Math.PI*2/512;points.push(C.point(matrix,{x:cx+rx*Math.cos(angle),y:cy+ry*Math.sin(angle)}));}
    return points;
  }
  const length=shape.getTotalLength(),scale=Math.max(Math.hypot(matrix[0],matrix[1]),Math.hypot(matrix[2],matrix[3])),count=Math.min(2048,Math.max(64,Math.ceil(length*scale/2)));
  for(let i=0;i<=count;i++)points.push(C.point(matrix,shape.getPointAtLength(length*i/count)));return points;
}
export function pathTextContainer(text,root){
  const shape=textShape(text,root);if(!shape)return null;
  let id=(text.getAttribute('data-text-path')||'').replace(/^#/,''),path=id&&root.querySelector('[id="'+CSS.escape(id)+'"]');
  if(!path){
    id='text_path_'+S.uid();path=S.svgElement('path',{id});let defs=text.parentElement.querySelector(':scope > defs');if(!defs){defs=S.svgElement('defs');text.parentElement.prepend(defs);}defs.append(path);text.setAttribute('data-text-path','#'+id);
  }
  const points=baselinePoints(shape,shapeInText(text,shape,root));path.setAttribute('d',C.pathFromPoints(points));
  if(!text.hasAttribute('data-path-start')){
    const box=shape.getBBox(),offset=['circle','ellipse'].includes(shape.localName)?25:shape.localName==='rect'?box.width/(2*(box.width+box.height))*50:50;
    text.setAttribute('data-path-start',offset);
  }
  const start=C.clamp(+text.getAttribute('data-path-start')||0,0,100),node=S.svgElement('textPath',{href:'#'+id,startOffset:start+'%'});node.setAttributeNS(S.XLINK,'xlink:href','#'+id);
  text.removeAttribute('x');text.removeAttribute('y');text.setAttribute('dy',+text.getAttribute('data-path-baseline')||0);text.setAttribute('font-variant-ligatures','none');
  text.replaceChildren(node);return {node,length:path.getTotalLength(),start};
}
export function positionedPathText(text){
  // SVG supplies the actual shaped positions. Preserve these positions for
  // backends which outline text but do not lay out SVG textPath themselves.
  const group=S.svgElement('g');
  for(const attr of [...text.attributes])if(!['x','y','dx','dy','rotate','textLength','lengthAdjust','text-anchor','baseline-shift'].includes(attr.name)){
    if(attr.namespaceURI)group.setAttributeNS(attr.namespaceURI,attr.name,attr.value);else group.setAttribute(attr.name,attr.value);
  }
  group.style.removeProperty('text-anchor');group.style.removeProperty('baseline-shift');
  const count=text.getNumberOfChars(),utf16=count===text.textContent.length;
  let index=0;
  const visit=node=>{
    if(node.nodeType===Node.TEXT_NODE){
      const style=getComputedStyle(node.parentElement);
      for(const char of node.textContent){
        const current=index;index+=utf16?char.length:1;
        if(current>=count||/\s/.test(char))continue;
        const point=text.getStartPositionOfChar(current),extent=text.getExtentOfChar(current),rotation=text.getRotationOfChar(current);
        // Characters beyond the path have an empty extent and are not drawn.
        if(!extent.width&&!extent.height)continue;
        const glyph=S.svgElement('text',{x:point.x,y:point.y,'text-anchor':'start','baseline-shift':'baseline'});
        for(const property of ['font-family','font-size','font-weight','font-style','font-stretch','font-variant','fill','stroke','stroke-width','fill-opacity','stroke-opacity'])glyph.setAttribute(property,style.getPropertyValue(property));
        glyph.setAttribute('font-variant-ligatures','none');
        if(rotation)glyph.setAttribute('transform','rotate('+rotation+' '+point.x+' '+point.y+')');
        glyph.textContent=char;group.append(glyph);
      }
    }else for(const child of node.childNodes)visit(child);
  };
  visit(text);
  return group;
}
