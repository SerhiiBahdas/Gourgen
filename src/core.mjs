// SPDX-License-Identifier: AGPL-3.0-only
export const identity = () => [1, 0, 0, 1, 0, 0];
export function multiply(a, b) {
  return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1],
    a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3],
    a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
}
export function inverse(m) {
  const d = m[0]*m[3]-m[1]*m[2];
  if (Math.abs(d) < 1e-12) throw new Error('The object has a singular transform.');
  return [m[3]/d, -m[1]/d, -m[2]/d, m[0]/d,
    (m[2]*m[5]-m[3]*m[4])/d, (m[1]*m[4]-m[0]*m[5])/d];
}
export const translate = (x, y) => [1,0,0,1,x,y];
export const scale = (x, y=x) => [x,0,0,y,0,0];
export function rotate(degrees) {
  const a = degrees*Math.PI/180; return [Math.cos(a),Math.sin(a),-Math.sin(a),Math.cos(a),0,0];
}
export const around = (x, y, matrix) => multiply(translate(x,y), multiply(matrix, translate(-x,-y)));
export const point = (m, p) => ({x:m[0]*p.x+m[2]*p.y+m[4], y:m[1]*p.x+m[3]*p.y+m[5]});
export const matrixArray = m => [m.a,m.b,m.c,m.d,m.e,m.f];
export const matrixString = m => `matrix(${m.map(n=>Number(n.toFixed(8))).join(' ')})`;
export function transformBox(box, m) {
  const corners = [point(m,{x:box.x,y:box.y}),point(m,{x:box.x+box.width,y:box.y}),
    point(m,{x:box.x+box.width,y:box.y+box.height}),point(m,{x:box.x,y:box.y+box.height})];
  const xs=corners.map(p=>p.x), ys=corners.map(p=>p.y);
  return {x:Math.min(...xs),y:Math.min(...ys),width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys)};
}
export function union(boxes) {
  if (!boxes.length) return null;
  const left=Math.min(...boxes.map(b=>b.x)), top=Math.min(...boxes.map(b=>b.y));
  return {x:left,y:top,width:Math.max(...boxes.map(b=>b.x+b.width))-left,height:Math.max(...boxes.map(b=>b.y+b.height))-top};
}
export const intersects = (a,b) => a.x<=b.x+b.width && b.x<=a.x+a.width && a.y<=b.y+b.height && b.y<=a.y+a.height;
export const contains = (a,b) => b.x>=a.x && b.y>=a.y && b.x+b.width<=a.x+a.width && b.y+b.height<=a.y+a.height;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo,v));
export const almost = (a,b,tolerance=.01) => Number.isFinite(+a) && Number.isFinite(+b) && Math.abs(+a-+b)<=tolerance;
export function fontDisplayName(name='') {
  const face=name.split(',')[0].replace(/["']/g,'').replace(/^[A-Z]{6}\+/,'');
  return /^Gourgen-.+-[0-9a-f]{16}$/i.test(face)?face.replace(/^(?:Gourgen-)+/,'').replace(/-[0-9a-f]{16}$/i,''):face;
}
export function fontFamily(name='') {
  return fontDisplayName(name)
    .replace(/[- ]?(BoldItalicMT|BoldItal|BoldItalic|Semibold|SemiBold|BoldMT|Bold|Regular|ItalicMT|Italic|Roman|It|MT)$/i,'').trim().toLowerCase().replace(/[\s_-]+/g,'').replace(/ps$/,'');
}
export function cssFontFamily(value='') {
  // A PDF subset prefix contains '+', which is invalid in an unquoted CSS family.
  // Quoting each named face also keeps spaces and PostScript punctuation intact.
  const generic=/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|emoji|math|fangsong|inherit|initial|unset)$/i;
  return String(value).split(',').map(part=>{
    const name=part.trim().replace(/^(["'])(.*)\1$/,'$2');
    return generic.test(name)?name:JSON.stringify(name);
  }).filter(part=>part!=='""').join(', ');
}
export function fontDescriptors(font) {
  return {style:['normal','italic','oblique'].includes(font.style)?font.style:/italic|ital(?:mt)?$|[-]it$/i.test(font.name)?'italic':'normal',
    weight:/^(normal|bold|[1-9]00)$/.test(String(font.weight))?String(font.weight):/semibold/i.test(font.name)?'600':/bold/i.test(font.name)?'700':'400'};
}
export function editableText(value='',alternatives={}) {
  const ligatures={'ﬀ':'ff','ﬁ':'fi','ﬂ':'fl','ﬃ':'ffi','ﬄ':'ffl','ﬅ':'st','ﬆ':'st'};
  let text=String(value).replace(/[\ufb00-\ufb06]/g,char=>ligatures[char]);
  for(const [glyph,replacement] of Object.entries(alternatives))if(glyph.length===1&&glyph.charCodeAt(0)>=0xe000&&glyph.charCodeAt(0)<=0xf8ff&&typeof replacement==='string'&&replacement.length<=16)text=text.replaceAll(glyph,replacement);
  return text;
}
// The file name a project is offered under when it is saved.
export const projectFileName = name => (name+'.gourgen').split('/').pop();
// A project keeps its own name unless its file was saved or renamed as something
// else. Then the document is named after the file, as the Finder shows it.
export function projectName(name, filename='') {
  if (!filename || filename===projectFileName(name)) return name;
  const stem=filename.replace(/\.(gourgen|json)$/i,'').replace(/[\u0000-\u001f]/g,'').replace(/\s+/g,' ').trim().slice(0,120);
  return stem || name;
}
export function colorKey(value='') {
  const v=value.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(v)) return '#'+[...v.slice(1)].map(c=>c+c).join('');
  const rgb=v.match(/^rgba?\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)/);
  return rgb ? '#'+rgb.slice(1,4).map(v=>(+v).toString(16).padStart(2,'0')).join('') : v;
}
export function readableTextColor(rgb){
  const linear=rgb.slice(0,3).map(value=>{const c=clamp(value,0,255)/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;});
  return linear[0]*.2126+linear[1]*.7152+linear[2]*.0722<.179?'#ffffff':'#000000';
}
export function matchesAppearance(a, filters) {
  return Object.entries(filters).every(([key,value])=>{
    if (value==='' || value==null) return true;
    if (key==='fontFamily') return a.type==='text' && fontFamily(a.fontFamily)===fontFamily(value);
    if (key==='fontSize') return a.type==='text' && almost(a.fontSize,value,.1);
    if (key==='strokeWidth') return a.stroke!=='none' && almost(a.strokeWidth,value,.02);
    if (key==='opacity') return almost(a.opacity,value,.005);
    if (key==='fill' || key==='stroke') return colorKey(a[key])===colorKey(value);
    if (key==='text') return (a.text||'').normalize('NFKC').toLowerCase().includes(String(value).normalize('NFKC').toLowerCase());
    return a[key]===value;
  });
}
export function alignmentOffsets(boxes, mode, reference=null) {
  const b=reference||union(boxes);
  if (!b) return [];
  return boxes.map(o=>({
    x:mode==='left'?b.x-o.x:mode==='center'?b.x+b.width/2-o.x-o.width/2:mode==='right'?b.x+b.width-o.x-o.width:0,
    y:mode==='top'?b.y-o.y:mode==='middle'?b.y+b.height/2-o.y-o.height/2:mode==='bottom'?b.y+b.height-o.y-o.height:0
  }));
}
export function spacingOffsets(boxes, axis, referenceIndex, gap) {
  const offsets = boxes.map(() => ({x:0,y:0}));
  if (!boxes[referenceIndex] || !Number.isFinite(gap) || gap<0) return offsets;
  const size = axis==='x'?'width':'height';
  const order = boxes.map((box,index) => ({box,index})).sort((a,b) =>
    (a.box[axis]+a.box[size]/2)-(b.box[axis]+b.box[size]/2));
  const anchor = order.findIndex(item => item.index===referenceIndex);
  let position = boxes[referenceIndex][axis];
  for (let i=anchor-1; i>=0; i--) {
    const {box,index}=order[i];
    position-=gap+box[size];
    offsets[index][axis]=position-box[axis];
  }
  position=boxes[referenceIndex][axis]+boxes[referenceIndex][size];
  for (let i=anchor+1; i<order.length; i++) {
    const {box,index}=order[i];
    position+=gap;
    offsets[index][axis]=position-box[axis];
    position+=box[size];
  }
  return offsets;
}
export function distributionOffsets(boxes,axis='x',{page=null,alignToPage=false}={}){
  const result=boxes.map(()=>({x:0,y:0}));
  if(boxes.length<3)return result;

  const size=axis==='x'?'width':'height';
  const crossAxis=axis==='x'?'y':'x',crossSize=axis==='x'?'height':'width';
  const bounds=union(boxes),reference=alignToPage&&page?page:bounds;
  const occupied=boxes.reduce((length,box)=>length+box[size],0);
  const stacked=bounds[size]<=occupied;
  const orderAxis=stacked?crossAxis:axis;
  const ordered=boxes.map((box,index)=>({box,index}))
    .sort((a,b)=>a.box[orderAxis]-b.box[orderAxis]||a.box[axis]-b.box[axis]);
  const available=reference[size]-occupied;
  const gaps=boxes.length-1;
  const fitsPage=page&&contains(page,bounds)&&occupied<=page[size];
  const defaultGap=Math.max(8,occupied/boxes.length*.1);
  const gap=available>0?available/gaps:fitsPage?Math.min(defaultGap,(page[size]-occupied)/gaps):defaultGap;
  const length=occupied+gap*(boxes.length-1);
  let cursor=reference[axis];
  if(stacked&&fitsPage){
    cursor=clamp(cursor,page[axis],page[axis]+page[size]-length);
  }
  const crossCenter=reference[crossAxis]+reference[crossSize]/2;
  for(const {box,index} of ordered){
    result[index][axis]=cursor-box[axis];
    if(stacked)result[index][crossAxis]=crossCenter-box[crossAxis]-box[crossSize]/2;
    cursor+=box[size]+gap;
  }
  return result;
}
export function simplifyPoints(points, tolerance=1) {
  if(points.length<=2) return points;
  const [first,last]=[points[0],points.at(-1)];let farthest=0,index=0;
  const vx=last.x-first.x,vy=last.y-first.y,l=vx*vx+vy*vy;
  for(let i=1;i<points.length-1;i++) {
    const p=points[i],t=l?clamp(((p.x-first.x)*vx+(p.y-first.y)*vy)/l,0,1):0;
    const d=Math.hypot(p.x-first.x-vx*t,p.y-first.y-vy*t);if(d>farthest){farthest=d;index=i;}
  }
  if(farthest<=tolerance) return [first,last];
  return [...simplifyPoints(points.slice(0,index+1),tolerance).slice(0,-1),...simplifyPoints(points.slice(index),tolerance)];
}
export function pathFromPoints(points, close=false) {
  return points.map((p,i)=>`${i?'L':'M'}${+p.x.toFixed(3)} ${+p.y.toFixed(3)}`).join(' ')+(close?' Z':'');
}
export class CommandHistory {
  constructor(limit=80){this.limit=limit;this.past=[];this.future=[];}
  push(command){this.past.push(command);this.future=[];if(this.past.length>this.limit)this.past.shift();}
  undo(){const c=this.past.pop();if(c){c.undo();this.future.push(c);}return c?.label;}
  redo(){const c=this.future.pop();if(c){c.redo();this.past.push(c);}return c?.label;}
  clear(){this.past=[];this.future=[];}
}
export const toPoints = (value,unit='pt') => value*({pt:1,in:72,mm:72/25.4,cm:72/2.54}[unit]||1);
export const fromPoints = (value,unit='pt') => value/toPoints(1,unit);
export function svgLengthToPoints(value,fallback=null){
  const match=String(value??'').trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(px|pt|pc|in|cm|mm)?$/i);
  if(!match)return fallback;
  const number=+match[1],unit=(match[2]||'px').toLowerCase();
  return Number.isFinite(number)&&number>0?number*({px:.75,pt:1,pc:12,in:72,cm:72/2.54,mm:72/25.4}[unit]):fallback;
}
export function rasterSize(width,height,dpi) {
  // Cairo's raster surface rounds half-pixel ties to the nearest even number.
  const pixels=points=>{
    const size=points*dpi/72, floor=Math.floor(size);
    return size-floor===.5 && floor%2===0 ? floor : Math.round(size);
  };
  const w=pixels(width),h=pixels(height);
  if(w<1||h<1) throw new Error('The export is smaller than one pixel. Increase the DPI.');
  if(!Number.isFinite(w)||!Number.isFinite(h)||w*h>160_000_000) throw new Error('This image exceeds 160 megapixels. Reduce the DPI or export as PDF.');
  return {width:w,height:h};
}
