// SPDX-License-Identifier: AGPL-3.0-only
import {isEditable,svgElement} from './svg.mjs';

const geometry=['d','x','y','width','height','rx','ry','cx','cy','r','x1','y1','x2','y2','points'];
const attributes=[...geometry,'transform','clip-path','display','visibility','hidden','overflow','viewBox','preserveAspectRatio'];
const shapes=new Set(['path','rect','circle','ellipse','line','polyline','polygon']);

function copyAttribute(source,copy,name){
  const value=source.getAttribute(name);
  if(value===null)copy.removeAttribute(name);
  else copy.setAttribute(name,value);
}

export function vectorContour(source){
  if(!shapes.has(source.localName))return null;
  const contour=svgElement(source.localName);
  for(const name of geometry)if(source.hasAttribute(name))copyAttribute(source,contour,name);
  return contour;
}

// Let the browser hit-test a slightly wider stroke in a separate SVG layer.
// It sits behind the artwork so a direct hit always takes precedence.
export class OutlineTargets{
  constructor(layer){this.layer=layer;}

  attach(art){
    this.observer?.disconnect();
    this.copies=new WeakMap();
    this.sources=new WeakMap();
    this.layer.replaceChildren(this.copy(art));
    this.observer=new MutationObserver(records=>this.update(records));
    this.observer.observe(art,{subtree:true,childList:true,attributes:true,attributeFilter:attributes});
  }

  copy(source){
    if(source.nodeType!==Node.ELEMENT_NODE)return null;
    const container=source.localName==='g'||source.localName==='svg';
    if(!container&&(!shapes.has(source.localName)||source.hasAttribute('data-page-background')))return null;
    this.copies.get(source)?.remove();
    const copy=svgElement(source.localName);
    this.copies.set(source,copy);
    for(const name of attributes)if(source.hasAttribute(name))copyAttribute(source,copy,name);
    if(container){
      for(const child of source.children){
        const target=this.copy(child);
        if(target)copy.append(target);
      }
    }else{
      copy.setAttribute('class','outline-target');
      this.sources.set(copy,source);
    }
    return copy;
  }

  update(records){
    for(const record of records){
      const source=record.target,parent=this.copies.get(source);
      if(!parent)continue;
      if(record.type==='attributes'){
        copyAttribute(source,parent,record.attributeName);
        continue;
      }
      for(const node of record.removedNodes){
        const target=this.copies.get(node);
        if(target?.parentNode===parent)target.remove();
      }
      for(const node of record.addedNodes){
        if(node.parentNode!==source)continue;
        const target=this.copy(node);
        if(!target)continue;
        let next=node.nextElementSibling;
        while(next&&this.copies.get(next)?.parentNode!==parent)next=next.nextElementSibling;
        parent.insertBefore(target,next?this.copies.get(next):null);
      }
    }
  }

  atPoint(x,y){
    if(!this.sources)return null;
    for(const target of document.elementsFromPoint(x,y)){
      const source=this.sources.get(target);
      if(!source?.hasAttribute('data-object-id')||!source.isConnected||!isEditable(source))continue;
      const style=getComputedStyle(source);
      const hasStroke=style.stroke!=='none'&&parseFloat(style.strokeWidth)>0;
      const hasFill=source.localName!=='line'&&style.fill!=='none';
      if(style.visibility==='visible'&&style.display!=='none'&&style.pointerEvents!=='none'&&(hasStroke||hasFill))return source;
    }
    return null;
  }
}
