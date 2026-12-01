// SPDX-License-Identifier: AGPL-3.0-only
import {CommandHistory, matrixArray, multiply, inverse, matrixString, transformBox, cssFontFamily, editableText,svgLengthToPoints} from './core.mjs';
export const NS='http://www.w3.org/2000/svg';
export const XLINK='http://www.w3.org/1999/xlink';
export const svgElement=(name,attrs={})=>{const el=document.createElementNS(NS,name);for(const [key,v] of Object.entries(attrs))el.setAttribute(key,String(v));return el;};
export function fixedStroke(el,width){
  if(!Number.isFinite(width)||width<0)return;
  el.setAttribute('data-fixed-stroke',width);el.setAttribute('vector-effect','non-scaling-stroke');
  el.setAttribute('stroke-width',width*4/3);el.style.strokeWidth=`calc(${width}px * var(--gourgen-zoom, 1))`;
}
const ALLOWED_TAGS=new Set(['svg','g','defs','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','textPath','image','use','clipPath','mask','linearGradient','radialGradient','stop','pattern','symbol','marker','title','desc','style']);
const STYLE_PROPS=new Set(['fill','fill-opacity','fill-rule','stroke','stroke-width','stroke-opacity','stroke-dasharray','stroke-dashoffset','stroke-linecap','stroke-linejoin','stroke-miterlimit','opacity','font-family','font-size','font-weight','font-style','white-space','text-anchor','letter-spacing','word-spacing','dominant-baseline','baseline-shift','clip-path','clip-rule','mask','mix-blend-mode','visibility','display','paint-order','marker-start','marker-mid','marker-end','color','stop-color','stop-opacity']);
let sequence=0;
export const uid=()=>`a${Date.now().toString(36)}_${(++sequence).toString(36)}`;
function safeValue(value){return !/javascript:|expression\s*\(|@import|@font-face/i.test(value)&&[...value.matchAll(/url\(\s*["']?([^)'"\s]+)/gi)].every(m=>m[1].startsWith('#'));}
export function embeddedSVGFonts(source){
  if(/<!\s*(DOCTYPE|ENTITY)/i.test(source))throw new Error('SVG entity declarations are not supported.');
  const parsed=new DOMParser().parseFromString(source,'image/svg+xml');
  if(parsed.querySelector('parsererror')||parsed.documentElement.localName!=='svg')throw new Error('This is not a valid SVG document.');
  const fonts=[];let total=0;
  for(const style of parsed.querySelectorAll('style')){
    try{
      const sheet=new CSSStyleSheet();sheet.replaceSync(style.textContent.replace(/@import[^;]+;/gi,''));
      for(const rule of sheet.cssRules){
        if(rule.type!==5)continue;
        const name=rule.style.getPropertyValue('font-family').trim().replace(/^(["'])(.*)\1$/,'$2');
        if(!name||name.length>180||/[\u0000-\u001f]/.test(name))continue;
        for(const match of rule.style.getPropertyValue('src').matchAll(/url\(\s*["']?(data:font\/(ttf|otf|woff2?);base64,([A-Za-z0-9+/=]+))["']?\s*\)/gi)){
          const data=match[3],format=match[2].toLowerCase(),faceStyle=rule.style.getPropertyValue('font-style')||'normal',weight=rule.style.getPropertyValue('font-weight')||'400';
          if(data.length>44_000_000)throw new Error('An embedded SVG font exceeds the 32 MB limit.');
          if(fonts.some(font=>font.name===name&&font.data===data&&font.style===faceStyle&&font.weight===weight))break;
          total+=data.length;if(total>170_000_000)throw new Error('The embedded SVG fonts exceed the document limit.');
          fonts.push({name,format,data,style:faceStyle,weight});break;
        }
      }
    }catch(error){if(/exceeds|exceed/.test(error.message))throw error;}
  }
  for(const metadata of parsed.querySelectorAll('metadata[data-gourgen-font-maps]')){
    if(metadata.textContent.length>1_000_000)continue;
    try{const maps=JSON.parse(metadata.textContent);
      for(const font of fonts){const map=maps[font.name];if(!map||typeof map!=='object')continue;
        font.textAlternatives=Object.fromEntries(Object.entries(map).filter(([key,value])=>key.length===1&&key.charCodeAt(0)>=0xe000&&key.charCodeAt(0)<=0xf8ff&&typeof value==='string'&&value.length>0&&value.length<=16));
      }
    }catch{}
  }
  return fonts;
}
export function sanitizeSVG(source){
  if(/<!\s*(DOCTYPE|ENTITY)/i.test(source))throw new Error('SVG entity declarations are not supported.');
  const parsed=new DOMParser().parseFromString(source,'image/svg+xml');
  if(parsed.querySelector('parsererror')||parsed.documentElement.localName!=='svg')throw new Error('This is not a valid SVG document.');
  const root=parsed.documentElement;
  for(const el of [root,...root.querySelectorAll('*')]){
    if(!ALLOWED_TAGS.has(el.localName)){el.remove();continue;}
    for(const attr of [...el.attributes]){
      const name=attr.localName,value=attr.value.trim();
      if(name.toLowerCase().startsWith('on')||!safeValue(value))el.removeAttributeNode(attr);
      else if(name==='href'&&!value.startsWith('#')&&!/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(value))el.removeAttributeNode(attr);
      else if(name==='style'){
        const styles=[...el.style].filter(p=>STYLE_PROPS.has(p)&&safeValue(el.style.getPropertyValue(p))).map(p=>[p,el.style.getPropertyValue(p)]);
        el.removeAttribute('style');for(const [p,v] of styles)el.setAttribute(p,v);
      }
    }
  }
  // Flatten safe CSS declarations into SVG presentation attributes. Styles never reach app chrome.
  for(const style of [...root.querySelectorAll('style')]){
    try{
      const sheet=new CSSStyleSheet();sheet.replaceSync(style.textContent.replace(/@import[^;]+;/gi,''));
      for(const rule of sheet.cssRules){if(rule.type!==1)continue;
        let targets=[];try{targets=[...(root.matches(rule.selectorText)?[root]:[]),...root.querySelectorAll(rule.selectorText)];}catch{}
        for(const property of rule.style){if(!STYLE_PROPS.has(property))continue;const value=rule.style.getPropertyValue(property);if(!safeValue(value))continue;
          for(const target of targets)if(!target.hasAttribute(property))target.setAttribute(property,value);
        }
      }
    }catch{}style.remove();
  }
  for(const el of [root,...root.querySelectorAll('[id]')]){
    if(el!==root&&['artwork','overlay','viewport','world','background'].includes(el.id))el.removeAttribute('id');
  }
  for(const el of root.querySelectorAll('[font-family]'))el.setAttribute('font-family',cssFontFamily(el.getAttribute('font-family')));
  if(root.hasAttribute('font-family'))root.setAttribute('font-family',cssFontFamily(root.getAttribute('font-family')));
  return document.importNode(root,true);
}
export function normalizeSVGPage(root){
  let box=(root.getAttribute('viewBox')||'').trim().split(/[ ,]+/).map(Number);
  const valid=box.length===4&&box.every(Number.isFinite)&&box[2]>0&&box[3]>0;
  const width=svgLengthToPoints(root.getAttribute('width'),valid?box[2]*.75:225);
  const height=svgLengthToPoints(root.getAttribute('height'),valid?box[3]*.75:112.5);
  if(width>14400||height>14400)throw new Error('SVG page dimensions exceed 200 inches.');
  if(!valid){box=[0,0,width/.75,height/.75];root.setAttribute('viewBox',box.join(' '));}
  if(box[0]===0&&box[1]===0&&Math.abs(width-box[2])<.000001&&Math.abs(height-box[3])<.000001){
    root.setAttribute('width',width);root.setAttribute('height',height);return root;
  }
  const outer=svgElement('svg',{width,height,viewBox:`0 0 ${width} ${height}`});
  root.setAttribute('x',0);root.setAttribute('y',0);root.setAttribute('width',width);root.setAttribute('height',height);root.setAttribute('overflow','visible');
  outer.append(root);return outer;
}
export function relativeMatrix(element,root){
  const r=root.getScreenCTM(),e=element.getScreenCTM();if(!r||!e)return [1,0,0,1,0,0];
  return multiply(inverse(matrixArray(r)),matrixArray(e));
}
export function objectBounds(element,root){
  try{const matrix=relativeMatrix(element,root),frameWidth=+element.getAttribute('data-figure-width'),frameHeight=+element.getAttribute('data-figure-height');
    const local=element.hasAttribute('data-placed-figure')&&frameWidth>0&&frameHeight>0?{x:0,y:0,width:frameWidth,height:frameHeight}:element.getBBox();
    const box=transformBox(local,matrix);
    if(box.width<.00001&&box.height<.00001){const style=getComputedStyle(element),weight=parseFloat(style.strokeWidth)||0;if(style.stroke!=='none'&&weight>0){const x=weight*Math.hypot(matrix[0],matrix[2])/2,y=weight*Math.hypot(matrix[1],matrix[3])/2;return {x:box.x-x,y:box.y-y,width:x*2,height:y*2};}}
    return box;
  }catch{return {x:0,y:0,width:0,height:0};}
}
export function applyWorldMatrix(element,world,root,original=null){
  const parent=element.parentElement===root?[1,0,0,1,0,0]:relativeMatrix(element.parentElement,root);
  const own=original||matrixArray(element.transform.baseVal.consolidate()?.matrix||new DOMMatrix());
  element.setAttribute('transform',matrixString(multiply(inverse(parent),multiply(world,multiply(parent,own)))));
}
export function setWorldMatrix(element,world,root){
  const parent=element.parentElement===root?[1,0,0,1,0,0]:relativeMatrix(element.parentElement,root);
  element.setAttribute('transform',matrixString(multiply(inverse(parent),world)));
}
// Imported artwork keeps each clipping region or mask on an unnamed wrapper
// group. A region is defined in its wrapper's coordinates, so it stays with the
// artwork only when the wrapper is what moves. Each element maps to the
// outermost such wrapper whose whole content is being transformed with it.
export function transformTargets(elements,root){
  const moving=new Set(elements),covered=new Map(),targets=new Set();
  const moves=(element,wrapper)=>{for(let node=element;node&&node!==wrapper;node=node.parentElement)if(moving.has(node))return true;return false;};
  const whole=wrapper=>{
    if(!covered.has(wrapper))covered.set(wrapper,[...wrapper.querySelectorAll('[data-object-id]')]
      .every(object=>object.closest('defs,clipPath,mask,marker,pattern,symbol')||moves(object,wrapper)));
    return covered.get(wrapper);
  };
  for(const element of elements){
    let target=element;
    for(let wrapper=element.parentElement;wrapper&&wrapper!==root&&wrapper.localName==='g'&&!wrapper.hasAttribute('data-object-id');wrapper=wrapper.parentElement){
      if(!whole(wrapper))break;
      if(wrapper.hasAttribute('clip-path')||wrapper.hasAttribute('mask'))target=wrapper;
    }
    targets.add(target);
  }
  return [...targets];
}
export function effectiveAppearance(el,root){
  const style=getComputedStyle(el),m=relativeMatrix(el,root);
  const sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[2],m[3]);
  let opacity=1;for(let n=el;n&&n!==root.parentNode;n=n.parentElement)opacity*=Number(getComputedStyle(n).opacity||1);
  return {type:el.localName==='g'?'group':el.localName==='use'?'path':el.localName,
    fontFamily:style.fontFamily,fontSize:parseFloat(style.fontSize)*sy,fontWeight:style.fontWeight,fontStyle:style.fontStyle,
    fill:style.fill,stroke:style.stroke,strokeWidth:el.hasAttribute('data-fixed-stroke')?+el.getAttribute('data-fixed-stroke'):parseFloat(style.strokeWidth)*(style.vectorEffect==='non-scaling-stroke'?1:Math.sqrt(sx*sy)),
    opacity:Number(style.opacity||1),effectiveOpacity:opacity,text:textForEditing(el),scaleX:sx,scaleY:sy};
}
export function textForEditing(el,content=el.textContent||''){
  let map={};try{map=JSON.parse(el.getAttribute('data-text-alternatives')||'{}');}catch{}
  return editableText(content,map);
}
export function restoreTextSemantics(el){
  const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node;
  while((node=walker.nextNode()))node.data=textForEditing(el,node.data);
  if(el.hasAttribute('data-source-text'))el.setAttribute('data-source-text',textForEditing(el,el.getAttribute('data-source-text')));
  el.removeAttribute('data-text-alternatives');el.removeAttribute('data-unencoded-text');
}
const OBJECTS='path,rect,circle,ellipse,line,polyline,polygon,text,image,use,g[data-user-group]';
export function indexObjects(root){
  for(const el of root.querySelectorAll(OBJECTS)){
    if(el.closest('defs,clipPath,mask,marker,pattern,symbol')||el.hasAttribute('data-page-background'))continue;
    if(!el.hasAttribute('data-object-id'))el.setAttribute('data-object-id',uid());
  }
}
export function objects(root,deep=false){
  return [...root.querySelectorAll('[data-object-id]')].filter(el=>{
    if(el.closest('defs,clipPath,mask,marker,pattern,symbol'))return false;
    if(!deep&&el.parentElement.closest('g[data-user-group]'))return false;
    return true;
  });
}
export function isEditable(el){return !el.closest('[data-locked="true"],[data-hidden="true"]');}
export function objectLabel(el){return el.getAttribute('data-name')||(el.localName==='text'?(textForEditing(el)||'Text').trim().slice(0,52):el.localName==='g'?'Group':el.localName[0].toUpperCase()+el.localName.slice(1));}
export function setPresentation(el,property,value){
  if(property==='font-family')value=cssFontFamily(value);
  el.style.removeProperty(property);el.setAttribute(property,String(value));
  // Imported runs often carry their own presentation attributes.
  for(const child of el.querySelectorAll('[data-object-id],tspan')){child.style.removeProperty(property);child.setAttribute(property,String(value));}
}
export function reflowText(el){
  for(const n of [el,...el.querySelectorAll('tspan')]){
    for(const key of ['x','y'])if(n.hasAttribute(key)){const v=n.getAttribute(key).trim().split(/[ ,]+/)[0];n.setAttribute(key,v);}
    n.removeAttribute('textLength');n.removeAttribute('lengthAdjust');
  }
  // A PDF can hold one line as runs in two subsets of a font. Each run keeps its
  // own start, so the later run follows the new width of the one before it.
  for(const run of el.querySelectorAll('tspan[data-continues-run]')){
    const before=run.previousElementSibling,start=parseFloat(before?.getAttribute('x'));
    if(before?.localName==='tspan'&&Number.isFinite(start))run.setAttribute('x',start+before.getComputedTextLength());
  }
}
export class DOMHistory extends CommandHistory{
  constructor(root,onChange){super(80);this.root=root;this.onChange=onChange;this.records=[];this.observer=new MutationObserver(records=>{if(this.pending)this.records.push(...records);});this.observe();}
  observe(){this.observer.observe(this.root,{subtree:true,childList:true,attributes:true,attributeOldValue:true,characterData:true,characterDataOldValue:true});}
  begin(label){if(this.pending)return;this.observer.takeRecords();this.records=[];this.pending=label;}
  commit(){
    const records=[...this.records,...this.observer.takeRecords()],label=this.pending;this.records=[];this.pending=null;if(!records.length||!label)return false;
    const attrs=new Map(),changes=[];
    for(const r of records){
      if(r.type==='attributes'){
        let map=attrs.get(r.target);if(!map){map=new Map();attrs.set(r.target,map);}
        if(!map.has(r.attributeName)){const c={type:'attr',target:r.target,name:r.attributeName,old:r.oldValue};map.set(r.attributeName,c);changes.push(c);}
      }else if(r.type==='characterData')changes.push({type:'text',target:r.target,old:r.oldValue,value:r.target.data});
      else changes.push({type:'children',target:r.target,added:[...r.addedNodes],removed:[...r.removedNodes],next:r.nextSibling});
    }
    for(const c of changes)if(c.type==='attr')c.value=c.target.getAttribute(c.name);
    const replay=back=>{
      this.observer.disconnect();
      for(const c of back?[...changes].reverse():changes){
        if(c.type==='attr'){const v=back?c.old:c.value;v===null?c.target.removeAttribute(c.name):c.target.setAttribute(c.name,v);}
        else if(c.type==='text')c.target.data=back?c.old:c.value;
        else{
          const remove=back?c.added:c.removed,add=back?c.removed:c.added;
          for(const n of remove)if(n.parentNode===c.target)c.target.removeChild(n);
          const next=c.next?.parentNode===c.target?c.next:null;for(const n of add)c.target.insertBefore(n,next);
        }
      }
      this.observe();this.onChange();
    };
    this.push({label,undo:()=>replay(true),redo:()=>replay(false)});this.onChange();return true;
  }
  run(label,fn){this.begin(label);try{fn();}finally{this.commit();}}
  rollback(){
    const records=[...this.records,...this.observer.takeRecords()];this.records=[];this.pending=null;this.observer.disconnect();
    for(const record of records.reverse()){
      if(record.type==='attributes'){if(record.oldValue===null)record.target.removeAttribute(record.attributeName);else record.target.setAttribute(record.attributeName,record.oldValue);}
      else if(record.type==='characterData')record.target.data=record.oldValue;
      else{
        for(const node of record.addedNodes)if(node.parentNode===record.target)node.remove();
        const next=record.nextSibling?.parentNode===record.target?record.nextSibling:null;
        for(const node of record.removedNodes)record.target.insertBefore(node,next);
      }
    }
    this.observe();
  }
  dispose(){this.observer.disconnect();}
}
