// SPDX-License-Identifier: AGPL-3.0-only
import * as C from './core.mjs';
import * as S from './svg.mjs';
import {selectionArtwork,selectionExport} from './svg-export.mjs';
import * as A from './arrows.mjs';
import {PALETTES,paletteById} from './palettes.mjs';
import {PAGE_PRESETS,presetPoints,editingDefaults,panelLabels,gridOffsets} from './layout.mjs';
import {styledRuns,plainRuns,flowText,flowAreaText,replaceRunText,formatRunRange,stylesInRange,runStyle} from './text-layout.mjs';
import {positionedFrame,positionedText} from './pdf-text.mjs';
import * as O from './object-text.mjs';
import * as T from './text-cursor.mjs';
import {RecoveryScheduler} from './recovery.mjs';
import {angleFromVertical,angleDelta,guideIndex,snapDrawingPoint,moveWithGuides,resizeWithGuides,excludeGuideObjects,lineEndAt,lineEndCursor} from './drawing-guides.mjs';
import {OutlineTargets,vectorContour} from './outline-targets.mjs';
import {editablePath,writePath} from './path-editor.mjs';
import {joinPaths,movePathPoint,openPath,removePathPoint,transformPath} from './path-points.mjs';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const verticalAlignmentAttribute='data-text-vertical-align';
const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const esc=escapeHTML, round=n=>Number((+n||0).toFixed(2));
let art=$('#artwork'), history, config, clipboard='', toastTimer, shownObjects=100, deep=false;
let selection=[], all=[], fonts=[], importedInfo=null, dirty=false, currentTool='select';
let camera={x:0,y:0,zoom:1}, gesture=null, spaceDown=false, polyline=null;
let pageResize=null;
let grid=false,snap=false, guides={x:[],y:[]};
let paletteTarget='fill',defaultPaint={fill:'#d8dfe8',stroke:'#34383d'},sampleCache=null;
let loadedFaces=[],fontLoadFailures=[];
const fontCoverage=new Map();
let hovered=null;
let activePoint=null;
let brushWidth=null;
let textEdit=null;
let lastTextPointerHit=null;
let smartGuides=true,drawingGuideIndex=null;
$('#palette-source').innerHTML=PALETTES.map(p=>`<option value="${p.id}">${p.name}</option>`).join('')+'<option value="document">Document colors</option>';
const host=$('#canvas-host'), viewport=$('#viewport'), overlay=$('#overlay');
const pageResizeLayer=S.svgElement('g',{id:'page-resize-overlay','aria-hidden':'true'});
$('#world').append(pageResizeLayer);
const outlineLayer=S.svgElement('g',{id:'outline-targets','aria-hidden':'true'});
art.before(outlineLayer);
const outlineTargets=new OutlineTargets(outlineLayer);
const alignReference=$('#align-reference'),distributionButtons=$$('[data-distribute]');
const fixedReference=$('#fixed-reference'),spacingField=$('#fixed-gap');
let multipleObjectReference=alignReference.value;
let keyObject=null,exactGap=C.toPoints(3,'mm');
alignReference.onchange=()=>{multipleObjectReference=alignReference.value;renderSelection();};
fixedReference.onchange=()=>{keyObject=selection[Number(fixedReference.value)];renderSelection();};
spacingField.onchange=()=>{
  if(spacingField.value!==''&&spacingField.validity.valid)exactGap=C.toPoints(+spacingField.value,readDocument().unit);
};
const TOOLS=[
  ['select','Select / move','V','<path d="m5 3 13 10-6 1-3 6Z"/>'],
  ['points','Edit Points','N','<path d="M5 18c5 0 8-12 14-12M12 12l-4-4m4 4 4 4"/><rect x="3.5" y="16.5" width="3" height="3"/><rect x="17.5" y="4.5" width="3" height="3"/><circle cx="8" cy="8" r="1"/><circle cx="16" cy="16" r="1"/>'],
  ['hand','Pan','H','<path d="M7 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v6c0 5-3 7-6 7H11c-3 0-4-2-6-5l-2-3c-1-2 2-3 4-1Z"/>'],
  ['text','Text','T','<path d="M4 5h16M12 5v15M8 20h8M4 5v3m16-3v3"/>'],
  ['rect','Rectangle','R','<rect x="4" y="5" width="16" height="14" rx="1"/>'],
  ['ellipse','Ellipse','E','<ellipse cx="12" cy="12" rx="8" ry="7"/>'],
  ['line','Line','L','<path d="m4 20 16-16"/><circle cx="4" cy="20" r="1"/><circle cx="20" cy="4" r="1"/>'],
  ['arrow','Arrow','A','<path d="m4 20 16-16m-8 0h8v8"/>'],
  ['polyline','Polyline / polygon','P','<path d="m4 18 5-11 7 8 4-11"/><circle cx="9" cy="7" r="1.5"/><circle cx="16" cy="15" r="1.5"/>'],
  ['pencil','Brush / freehand','B','<path d="M3 17c4-12 5-12 6-6s3 7 5 0 3-4 3 0 2 3 4 0"/>']
];
const EYEDROPPER_ICON='<path d="m13 8-9 9v3h3l9-9"/><path d="m11 6 7 7"/><path d="m13 6 3-3a3.54 3.54 0 0 1 5 5l-3 3Z" fill="currentColor" fill-opacity=".18"/>';
TOOLS.push(['eyedropper','Eyedropper','I',EYEDROPPER_ICON]);
const eyedropperCursor='url("data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24"><g fill="white" stroke="#202631" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+EYEDROPPER_ICON+'</g></svg>')+'") 4 23, crosshair';
function toolCursor(id=currentTool){return pageResize?'default':textEdit?'text':['select','points'].includes(id)?'default':id==='hand'?'grab':id==='text'?'text':id==='eyedropper'?eyedropperCursor:'crosshair';}
$('#tools').innerHTML=TOOLS.map(([id,label,key,icon])=>`${id==='text'?'<hr>':''}<button class="tool-button ${id==='select'?'active':''}" data-tool="${id}" aria-label="${label}" aria-pressed="${id==='select'}" title="${label} (${key})"><svg viewBox="0 0 24 24">${icon}</svg><span class="key">${key}</span></button>`).join('')+'<hr><button class="tool-button" data-command="place" aria-label="Place a figure" title="Place a figure"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 17 6-6 4 4 3-3 5 5"/><circle cx="16" cy="8" r="1"/></svg></button>';
$('#tools').insertAdjacentHTML('beforeend','<hr><div class="paint-controls" aria-label="Fill and stroke swatches"><button id="swap-paints" class="swap-paints" data-command="swap-paints" aria-label="Swap fill and stroke" title="Swap fill and stroke (Shift-X)"><svg viewBox="0 0 20 20"><path d="M4 5h5a6 6 0 0 1 6 6v4M4 5l3-3M4 5l3 3m8 7-3-3m3 3 3-3"/></svg></button><button id="tool-stroke-swatch" class="tool-paint-swatch stroke-swatch" aria-label="Activate stroke" title="Activate stroke (X); double-click for a custom color"><span></span></button><button id="tool-fill-swatch" class="tool-paint-swatch fill-swatch" aria-label="Activate fill" title="Activate fill (X); double-click for a custom color"></button></div>');
$('#arrow-options').insertAdjacentHTML('afterend','<div id="brush-options" class="brush-options" hidden><label>Stroke<input id="brush-color" type="color" value="#34383d" aria-label="Brush stroke color"></label><label>Width<input id="brush-width" type="number" min=".1" max="1000" step=".5" value="5.67" aria-label="Brush width in points"><span>pt</span></label></div>');
$('#brush-color').onchange=event=>{paletteTarget='stroke';applyColor(event.target.value);};
$('#brush-width').onchange=event=>{const value=+event.target.value;if(Number.isFinite(value)&&value>0&&value<=1000)brushWidth=value;};
function status(message){$('#status-message').textContent=message;}
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,5200);status(message);}
function setBusy(value,title='Working locally…'){restHover();$('#busy').hidden=!value;$('#busy-title').textContent=title;}
const nextPaint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
async function busy(title,fn){setBusy(true,title);await nextPaint();try{return await fn();}catch(error){toast(error.message);console.error(error);return null;}finally{setBusy(false);}}
async function api(path,body,type='application/json',extra={}){
  const response=await fetch(path,{method:'POST',headers:{'Content-Type':type,'X-Gourgen-Token':config.token,...extra},body:type==='application/json'?JSON.stringify(body):body});
  const result=await response.json();if(!response.ok)throw new Error(result.error||'The local operation failed.');return result;
}
async function showDialog(title,html,confirm='Continue',setup=null){
  const dialog=$('#dialog');$('#dialog-title').textContent=title;$('#dialog-content').innerHTML=html;$('#dialog-submit').textContent=confirm;
  if(setup)setup($('#dialog-content'));dialog.returnValue='';restHover();dialog.showModal();
  const field=$('#dialog-content').querySelector('input:not([type="color"]):not([type="checkbox"]),textarea,select');
  if(field){field.focus({preventScroll:true});if(field.localName==='input'&&['text','number'].includes(field.type))field.select();}
  return new Promise(resolve=>dialog.addEventListener('close',()=>{restHover();resolve(dialog.returnValue==='confirm'?Object.fromEntries(new FormData(dialog.querySelector('form'))):null);},{once:true}));
}
for(const button of $$('[data-dialog-cancel]'))button.onclick=()=>$('#dialog').close('cancel');
function tool(id){
  if(textEdit&&id!=='text')finishTextEditing(true);
  clearHover();
  if(polyline)finishPolyline();currentTool=id;if(id!=='points')activePoint=null;
  for(const button of $$('[data-tool]')){button.classList.toggle('active',button.dataset.tool===id);button.setAttribute('aria-pressed',String(button.dataset.tool===id));}
  host.style.cursor=toolCursor(id);
  $('#arrow-options').hidden=id!=='arrow';
  $('#brush-options').hidden=id!=='pencil';
  if(['line','arrow','polyline','pencil'].includes(id)){paletteTarget='stroke';if(id==='pencil'&&defaultPaint.stroke==='none')defaultPaint.stroke='#34383d';renderPalette();}
  $('#tool-hint').textContent=({select:'Click to select. Shift-click to add. Drag empty space to select a region, or the end of a line to move that end.',points:'Select a path to edit its points. Shift-click to add a second path.',hand:'Drag to pan. Hold Space to pan from any tool.',text:'Click a shape to write inside it, or a line to write along it. Drag empty space for a text box.',arrow:'Drag to draw an arrow.',pencil:'Drag to paint with the stroke color. Click for a dot.',polyline:'Click to add points. Enter or double-click to finish. Shift-Enter closes the shape.',eyedropper:'Eyedropper · Click a color in the poster to apply it to the active Fill or Stroke.'})[id]||'Drag to draw. Hold Shift to constrain proportions.';
}
function activateTool(id){
  if(pageResize)finishPageResize(false);
  tool(id);renderSelection();
  if(id==='text'&&selection.length===1){const text=O.attachedText(selection[0]);if(text){setSelection([text]);editText();}else if(O.selectedShape(selection[0]))startObjectText();}
}
function startObjectText(mode=null,shape=null){
  if(textEdit)finishTextEditing(true);
  const existing=shape?O.attachedText(shape.parentElement):selection.length===1&&O.attachedText(selection[0]);
  if(existing?.hasAttribute('data-object-text')){
    setSelection([existing]);if(mode)history.run('Change object text layout',()=>{existing.setAttribute('data-object-text',mode);if(mode==='path')existing.setAttribute('text-anchor','middle');});editText();return;
  }
  shape=shape||(selection.length===1&&O.selectedShape(selection[0]));
  if(!shape||!S.isEditable(shape)){toast('Select a rectangle, circle, line, or path to add text.');return;}
  const box=S.objectBounds(shape,art),size=readDocument().profile==='journal'?7:Math.min(36,O.closedShape(shape)?Math.max(4,box.height*.3):36);let created;
  history.run('Add text to object',()=>{created=O.createShapeText(shape,art,size,mode);setTextContent(created.text,'Your text',0,1.25);});
  tool('text');setSelection([created.text]);editText();
}
function paintObject(el){return el?.matches('g[data-shape-text]')?O.selectedShape(el)||el:el;}
function switchTab(name){for(const b of $$('[data-tab]')){b.classList.toggle('active',b.dataset.tab===name);b.setAttribute('aria-selected',String(b.dataset.tab===name));}$('#objects-panel').hidden=name!=='objects';$('#match-panel').hidden=name!=='match';}
function readDocument(){
  const box=art.viewBox.baseVal;return {width:box.width||1200,height:box.height||800,name:art.getAttribute('data-name')||'Untitled poster',
    unit:['pt','mm','in'].includes(art.getAttribute('data-unit'))?art.getAttribute('data-unit'):'pt',profile:art.getAttribute('data-profile')==='journal'?'journal':'poster'};
}
function defaultStrokeWidth(document=readDocument()){return editingDefaults(document).strokeWidth;}
function nativeMethod(name){return typeof window.pywebview?.api?.[name]==='function';}
let nativeDirtyValue=null;
function syncNativeDirty(){if(nativeMethod('set_dirty')&&nativeDirtyValue!==dirty){const value=dirty;nativeDirtyValue=value;window.pywebview.api.set_dirty(value).catch(()=>{if(nativeDirtyValue===value)nativeDirtyValue=null;});}}
function updateDocumentUI(){const d=readDocument();if(document.activeElement!==$('#document-title'))$('#document-title').value=d.name;$('#document-title').size=Math.min(45,Math.max(12,d.name.length+1));document.title=d.name+' — Gourgen';const unit=d.unit==='pt'?'in':d.unit;$('#page-size').textContent=`${round(C.fromPoints(d.width,unit))} × ${round(C.fromPoints(d.height,unit))} ${unit}`;$('#page-label').textContent=d.name.slice(0,55);$('#canvas-unit-label').textContent='Units: '+({pt:'points',mm:'millimeters',in:'inches'}[d.unit]);$('#geometry-units').value=d.unit;$('#dirty-dot').hidden=!dirty;syncNativeDirty();}
$('#geometry-units').onchange=event=>history.run('Change measurement units',()=>art.setAttribute('data-unit',event.target.value));
let renameOriginal='';
$('#document-title').onfocus=event=>{renameOriginal=readDocument().name;event.target.select();};
$('#document-title').oninput=event=>event.target.size=Math.min(45,Math.max(12,event.target.value.length+1));
$('#document-title').onblur=event=>{
  const name=event.target.value.replace(/[\u0000-\u001f]/g,'').replace(/\s+/g,' ').trim().slice(0,120)||renameOriginal||'Untitled poster';
  event.target.value=name;if(name!==readDocument().name)history.run('Rename document',()=>art.setAttribute('data-name',name));
};
$('#document-title').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();event.target.blur();host.focus();}else if(event.key==='Escape'){event.preventDefault();event.target.value=renameOriginal;event.target.blur();host.focus();}};
window.addEventListener('pywebviewready',syncNativeDirty);
function readGuides(root){
  let saved;
  try{saved=JSON.parse(root.getAttribute('data-guides'));}catch{}
  const positions=axis=>Array.isArray(saved?.[axis])?saved[axis].filter(Number.isFinite):[];
  return {x:positions('x'),y:positions('y')};
}
function changed(){dirty=true;sampleCache=null;drawingGuideIndex=null;restHover();refreshObjectTexts();selection=selection.filter(el=>art.contains(el));guides=readGuides(art);reindex();updateDocumentUI();renderSelection();renderList();renderGuides();renderPalette();scheduleRecovery();}
function reindex(){S.indexObjects(art);all=S.objects(art,deep);}
function setSelection(elements){
  if(pageResize&&elements.length)return;
  if(textEdit&&(elements.length!==1||elements[0]!==textEdit.preview))finishTextEditing(true);
  clearHover();
  const unique=[...new Set(elements)].filter(el=>art.contains(el)&&S.isEditable(el));
  selection=unique.filter(el=>!unique.some(other=>other!==el&&other.contains(el)));renderSelection();renderList();renderPalette();
}
const selectionBox=()=>C.union(selection.map(el=>S.objectBounds(el,art)));
// What a transform is written to: the object, or the clipping wrapper that moves with it.
const moveTargets=(elements=selection)=>S.transformTargets(elements,art);
const moveTarget=element=>moveTargets([element])[0];
function objectContour(el,className){
  const clone=vectorContour(el);
  if(clone){
    clone.setAttribute('transform',C.matrixString(S.relativeMatrix(el,art)));clone.setAttribute('class',className);clone.setAttribute('fill','none');clone.setAttribute('vector-effect','non-scaling-stroke');clone.style.filter=`drop-shadow(0 0 ${(className==='hover-contour'?2:1.5)/camera.zoom}px ${className==='hover-contour'?'#cf328b99':'#ef35965c'})`;return clone;
  }
  return S.svgElement('rect',{...S.objectBounds(el,art),class:className,fill:'none','vector-effect':'non-scaling-stroke'});
}
function pickObject(event,insideGroups=false){
  if(event.target.closest('[data-handle]'))return null;
  let el=event.target.closest('[data-object-id]');
  if(!el||!art.contains(el))el=outlineTargets.atPoint(event.clientX,event.clientY);
  if(!el)return null;
  if(!deep&&!insideGroups){let parent=el.parentElement;while(parent&&parent!==art){if(parent.hasAttribute('data-user-group'))el=parent;parent=parent.parentElement;}}
  return S.isEditable(el)?el:null;
}
function textAtPointer(event){
  const direct=event.target.closest('text[data-object-id]');if(direct)return direct;
  // A small label's selection handles can cover its glyphs on the second
  // click. Look through those handles, while retaining normal single-drag resize.
  if(event.target.closest('[data-handle]')&&selection.length===1&&selection[0].localName==='text'){
    const text=selection[0],box=text.getBoundingClientRect();
    if(event.clientX>=box.left-1&&event.clientX<=box.right+1&&event.clientY>=box.top-1&&event.clientY<=box.bottom+1)return text;
  }
  return null;
}
function clearHover(){const layer=$('#hover-overlay');if(hovered||layer.firstChild){hovered=null;layer.replaceChildren();}}
// The hover outline answers pointer movement only. An edit, a dialog or a
// native sheet changes what lies under a pointer that is at rest, and the
// browser then reports that pointer again where it lies. The outline waits
// until the pointer has moved away from that spot.
let hoverWaits=false,hoverRest=null;
function restHover(){clearHover();hoverWaits=true;hoverRest=null;}
// The straight line that a press on this object would reshape, with its ends on the page.
function lineEndUnderPointer(event,hit){
  if(currentTool!=='select'||spaceDown||event.shiftKey||!hit||selection.length>1&&selection.includes(hit))return null;
  const element=hit.matches('g[data-shape-text]')?O.selectedShape(hit):hit;
  const segments=['line','path','polyline'].includes(element?.localName)?editablePath(element,art):null;
  if(segments?.length!==2||segments[1].type!=='L')return null;
  const matrix=S.relativeMatrix(element,art),ends=segments.map(segment=>C.point(matrix,segment.end));
  const index=lineEndAt(ends[0],ends[1],canvasPoint(event),8/camera.zoom);
  return index===null?null:{element,segments,matrix,ends,index};
}
let lineEndHover=false;
function updateHover(event){
  if(hoverWaits){
    hoverRest??={x:event.clientX,y:event.clientY};
    if(Math.hypot(event.clientX-hoverRest.x,event.clientY-hoverRest.y)<3)return;
    hoverWaits=false;
  }
  const el=currentTool==='select'&&!spaceDown?pickObject(event):null;
  const end=lineEndUnderPointer(event,el);
  if(end){lineEndHover=true;host.style.cursor=lineEndCursor(...end.ends);}
  else if(lineEndHover){lineEndHover=false;if(!spaceDown)host.style.cursor=toolCursor();}
  if(el===hovered)return;clearHover();
  if(el&&!selection.includes(el)){hovered=el;$('#hover-overlay').append(objectContour(el,'hover-contour'));}
}
function renderTextOverflow(){
  const layer=$('#text-overflow-overlay');
  const markers=[];
  const scale=1/camera.zoom;
  for(const text of art.querySelectorAll('text[data-object-text][data-text-overflow]')){
    if(text.closest('[data-hidden="true"],defs,clipPath,mask,marker,pattern,symbol'))continue;
    const shape=O.textShape(text,art);
    if(!shape||shape.closest('[data-hidden="true"]')||getComputedStyle(shape).visibility!=='visible')continue;
    const bounds=S.objectBounds(shape,art);
    let anchor={x:bounds.x+bounds.width,y:bounds.y+bounds.height};
    if(text.getAttribute('data-object-text')==='path'&&!O.closedShape(shape)){
      const endpoint=localLineEndpoints(shape)?.at(-1);
      if(endpoint)anchor=C.point(S.relativeMatrix(shape,art),endpoint);
    }
    const marker=S.svgElement('g',{
      class:'text-overflow-marker',
      role:'img',
      'aria-label':'Text overflows '+S.objectLabel(shape),
      transform:`translate(${anchor.x+10*scale} ${anchor.y+10*scale}) scale(${scale})`,
    });
    marker.append(S.svgElement('circle',{r:6.5}),S.svgElement('path',{d:'M0 -3V.8 M0 3h.01'}));
    markers.push(marker);
  }
  if(markers.length||layer.firstChild)layer.replaceChildren(...markers);

  const text=selection.length===1?O.attachedText(selection[0]):null;
  const notice=$('#object-text-status');
  notice.hidden=!text?.hasAttribute('data-text-overflow');
  if(!notice.hidden){
    const message=text.getAttribute('data-object-text')==='path'
      ?'Text overflows. Lengthen the path or shorten the text.'
      :'Text overflows. Enlarge the shape or shorten the text.';
    if(notice.textContent!==message)notice.textContent=message;
  }
}
function renderObjectTextAlignment(){
  const selected=selection.length===1?selection[0]:null;
  const text=O.attachedText(selected);
  const area=text?.getAttribute('data-object-text')==='area';
  const hasAttachedText=!!text&&selected!==text;
  $('#shape-text-properties').hidden=!(area||hasAttachedText);
  $('#edit-attached-text').hidden=!hasAttachedText;
  $('#text-vertical-align-field').hidden=!area;
  $('#text-vertical-align').value=text?.getAttribute(verticalAlignmentAttribute)==='center'?'center':'top';
}
function renderAlignmentControls(count){
  alignReference.value=count===1?'page':multipleObjectReference;
  alignReference.disabled=count<2;
  const fixed=count>=2&&alignReference.value==='fixed';
  $('#fixed-spacing').hidden=!fixed;
  if(fixed){
    if(!selection.includes(keyObject))keyObject=selection[0];
    fixedReference.replaceChildren(...selection.map((element,index)=>new Option(S.objectLabel(element),String(index))));
    fixedReference.value=String(selection.indexOf(keyObject));
    const {unit}=readDocument();
    $('#fixed-gap-unit').textContent='Gap · '+unit;
    spacingField.value=Number(C.fromPoints(exactGap,unit).toFixed(unit==='in'?5:4));
  }
  for(const button of distributionButtons){
    button.disabled=count<(fixed?2:3);
    button.title=(fixed?'Set exact gap ':'Distribute ')+(button.dataset.distribute==='x'?'horizontally':'vertically');
    button.setAttribute('aria-label',button.title);
  }
}
function pointTargets(){
  if(currentTool!=='points'||textEdit||selection.length>2)return [];
  return selection.flatMap(item=>{
    const element=item.matches('g[data-shape-text]')?O.selectedShape(item):item;
    const segments=element&&editablePath(element,art);
    return segments?[{element,segments}]:[];
  });
}
function renderPathPoints(){
  const targets=pointTargets();
  $('#join-paths').hidden=targets.length!==2||!targets.every(({element,segments})=>
    openPath(segments)&&!element.parentElement.hasAttribute('data-shape-text'));
  if(!targets.some(({element})=>element===activePoint?.element))activePoint=null;
  targets.forEach(({element,segments},objectIndex)=>{
    const matrix=S.relativeMatrix(element,art),radius=3.5/camera.zoom;
    const handle=(position,index,key)=>{
      const {x,y}=C.point(matrix,position);
      if(x<camera.x-radius||x>camera.x+host.clientWidth/camera.zoom+radius||
        y<camera.y-radius||y>camera.y+host.clientHeight/camera.zoom+radius)return;
      const active=activePoint?.element===element&&activePoint.index===index&&activePoint.key===key;
      const shape=key==='end'?{x:x-radius,y:y-radius,width:radius*2,height:radius*2}:{cx:x,cy:y,r:radius*.78};
      overlay.append(S.svgElement(key==='end'?'rect':'circle',{
        ...shape,class:'point-handle'+(active?' active':''),
        'data-point-object':objectIndex,'data-point-index':index,'data-point-key':key,
      }));
    };
    const control=(position,anchor,index,key)=>{
      if(!position||!anchor)return;
      const a=C.point(matrix,anchor),b=C.point(matrix,position);
      overlay.append(S.svgElement('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,class:'curve-handle-guide'}));
      handle(position,index,key);
    };
    const selected=activePoint?.element===element?activePoint:null;
    const focus=selected?.key==='c1'&&segments[selected.index]?.type==='C'?selected.index-1:selected?.index;
    let previous=null,start=null;
    segments.forEach((segment,index)=>{
      const {type,end,c1,c2}=segment;
      if(type==='M')start=end;
      if(c1&&(segments.length<=5||focus===index-1||type==='Q'&&focus===index))control(c1,previous,index,'c1');
      if(c2&&(segments.length<=5||focus===index))control(c2,end,index,'c2');
      previous=type==='Z'?start:end;
    });
    segments.forEach(({end},index)=>{if(end)handle(end,index,'end');});
  });
}
function renderSelection(live=false){
  overlay.replaceChildren();const count=selection.length,bounds=selectionBox();
  renderTextCursor();
  renderTextOverflow();
  if(!live)renderAlignmentControls(count);
  $('#selection-status').textContent=count?`${count.toLocaleString()} ${count===1?'element':'elements'} selected`:'Nothing selected';
  $('#selection-badge').textContent=count?count===1?S.effectiveAppearance(selection[0],art).type:`${count} elements`:'Poster';
  $('#empty-inspector').hidden=!!count;$('#selection-inspector').hidden=!count;
  $('#opacity-panel').hidden=!count;
  $('#join-paths').hidden=true;
  if(!bounds)return;
  if(count<=40&&!textEdit)for(const el of selection)overlay.append(objectContour(el,'selected-contour'));
  if(count>1&&count<160)for(const el of selection){const b=S.objectBounds(el,art);overlay.append(S.svgElement('rect',{...b,class:'individual-outline'}));}
  if(count>1&&alignReference.value==='fixed'&&selection.includes(keyObject)){
    overlay.append(S.svgElement('rect',{...S.objectBounds(keyObject,art),class:'fixed-object-outline'}));
  }
  if(!textEdit&&currentTool!=='points')overlay.append(S.svgElement('rect',{...bounds,class:'selection-outline'}));
  const size=7/camera.zoom;
  if(currentTool==='select'&&!textEdit){
    const handles=[['nw',0,0],['n',.5,0],['ne',1,0],['e',1,.5],['se',1,1],['s',.5,1],['sw',0,1],['w',0,.5]];
    for(const [id,rx,ry] of handles)overlay.append(S.svgElement('rect',{x:bounds.x+bounds.width*rx-size/2,y:bounds.y+bounds.height*ry-size/2,width:size,height:size,class:'handle','data-handle':id,cursor:id+'-resize'}));
    const cx=bounds.x+bounds.width/2,cy=bounds.y-24/camera.zoom;
    overlay.append(S.svgElement('line',{x1:cx,y1:bounds.y,x2:cx,y2:cy,class:'selection-outline'}));
    overlay.append(S.svgElement('circle',{cx,cy,r:size*.6,class:'handle','data-handle':'rotate',cursor:'crosshair'}));
  }
  if(currentTool==='points')renderPathPoints();
  for(const input of $$('[data-geometry]'))input.value=round(C.fromPoints(bounds[input.dataset.geometry],readDocument().unit));
  const angles=selection.map(objectAngle);$('#rotate-value').value=angles.every(angle=>Math.abs(angle-angles[0])<.05)?round(angles[0]):'';
  if(live)return;
  $('#object-name').value=count===1?S.objectLabel(selection[0]):'';
  const appearances=selection.map(el=>{const appearance=S.effectiveAppearance(el,art),target=paintObject(el);if(target!==el){const paint=S.effectiveAppearance(target,art);return {...appearance,fill:paint.fill,stroke:paint.stroke,strokeWidth:paint.strokeWidth};}return appearance;});
  const uniform=key=>appearances.every(a=>String(a[key])===String(appearances[0][key]))?appearances[0][key]:'';
  const allText=appearances.every(a=>a.type==='text');$('#text-properties').hidden=!allText;
  $('#edit-text-live').hidden=count!==1||!!textEdit;
  $('#reflow-text').hidden=!!textEdit||!allText||selection.some(el=>el.hasAttribute('data-object-text')||el.querySelector('textPath'))||
    (count===1&&!positionedText(selection[0]));
  renderObjectTextAlignment();
  const objectText=count===1&&selection[0].hasAttribute('data-object-text');$('#object-text-options').hidden=!objectText;
  if(objectText){
    const text=selection[0],mode=text.getAttribute('data-object-text'),shape=O.textShape(text,art),scale=S.effectiveAppearance(text,art).scaleY||1;
    $('#object-text-mode').value=mode;$('#object-text-mode').querySelector('[value="area"]').disabled=!shape||!O.closedShape(shape);
    $('#text-padding-field').hidden=mode!=='area';$('#path-text-fields').hidden=mode!=='path';
    $('#text-padding').value=round((+text.getAttribute('data-text-padding')||0)*scale);$('#path-text-start').value=round(text.getAttribute('data-path-start')||0);$('#path-text-baseline').value=round((+text.getAttribute('data-path-baseline')||0)*scale);
  }
  const props={'font-family':'fontFamily','font-size':'fontSize','fill':'fill','stroke':'stroke','stroke-width':'strokeWidth','opacity':'opacity'};
  for(const input of $$('[data-prop]')){
    const key=input.dataset.prop;let value=props[key]?uniform(props[key]):getComputedStyle(selection[0]).getPropertyValue(key);
    if(textEdit&&['font-family','font-size'].includes(key))continue;
    if(key==='opacity'&&value!=='')value=round(value*100);
    if(['font-size','stroke-width'].includes(key)&&value!=='')value=round(value);
    if(key==='fill'||key==='stroke')value=C.colorKey(value);
    if(key==='font-family')value=C.fontDisplayName(String(value));
    input.value=value??'';
  }
  $('#opacity-slider').value=uniform('opacity')===''?100:round(uniform('opacity')*100);
  const fill=C.colorKey(uniform('fill')),stroke=C.colorKey(uniform('stroke'));
  if(/^#[0-9a-f]{6}$/.test(fill))$('#fill-color').value=fill;
  if(/^#[0-9a-f]{6}$/.test(stroke))$('#stroke-color').value=stroke;
  const image=count===1&&imageTarget(selection[0]);$('#image-properties').hidden=!image;
  if(image){const resolution=imageResolution(selection[0]);$('#image-resolution').textContent=`${resolution.width} × ${resolution.height} source pixels · approximately ${Math.round(resolution.dpi)} DPI at this size`;}
  const figure=count===1&&selection[0].hasAttribute('data-placed-figure');$('#figure-properties').hidden=!figure;
  if(figure)$('#figure-source').textContent=selection[0].getAttribute('data-figure-source')||S.objectLabel(selection[0]);
  renderArrowControls();
}
for(const id of ['arrow-start','arrow-end'])$('#'+id).innerHTML='<option value="custom" disabled>Imported style</option>'+A.HEADS.map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
function renderArrowControls(){
  const supported=selection.length&&selection.every(el=>['line','path','polyline'].includes(el.localName));
  $('#arrow-properties').hidden=!supported;if(!supported)return;
  const first=selection[0],preview=$('#arrow-preview');preview.replaceChildren();
  const line=S.svgElement('line',{x1:22,y1:17,x2:178,y2:17,stroke:getComputedStyle(first).stroke==='none'?'#596d84':getComputedStyle(first).stroke,'stroke-width':2,fill:'none','data-arrow-scale':5});preview.append(line);
  for(const end of ['start','end']){
    const value=A.lineHead(first,end);$('#arrow-'+end).value=selection.every(el=>A.lineHead(el,end)===value)?value:'';
    line.setAttribute('data-arrow-'+end,value);
  }
  A.updateArrowMarkers(line,preview);
  $('#arrow-scale').value=first.getAttribute('data-arrow-scale')||5;
  const canChange=selection.every(el=>el.hasAttribute('data-arrow-points')||el.localName==='line');$('#arrow-shape-field').hidden=!canChange;
  if(canChange)$('#arrow-shape').value=first.getAttribute('data-arrow-shape')||'straight';
}
for(const end of ['start','end'])$('#arrow-'+end).onchange=event=>history.run('Change '+end+' arrowhead',()=>{
  for(const el of selection){el.setAttribute('data-arrow-'+end,event.target.value);if(getComputedStyle(el).stroke==='none')el.setAttribute('stroke',defaultPaint.stroke==='none'?'#34383d':defaultPaint.stroke);A.updateArrowMarkers(el,art);}
});
$('#arrow-scale').onchange=event=>{const scale=+event.target.value;if(!Number.isFinite(scale)||scale<1||scale>16)return;history.run('Change arrowhead size',()=>selection.forEach(el=>{el.setAttribute('data-arrow-scale',scale);A.updateArrowMarkers(el,art);}));};
$('#arrow-shape').onchange=event=>{
  const next=[];history.run('Change arrow shape',()=>{for(let el of selection){
    let points;if(el.localName==='line'){
      points=[{x:+el.getAttribute('x1'),y:+el.getAttribute('y1')},{x:+el.getAttribute('x2'),y:+el.getAttribute('y2')}];
      const path=S.svgElement('path');for(const a of [...el.attributes])if(!['x1','y1','x2','y2'].includes(a.name))path.setAttribute(a.name,a.value);el.replaceWith(path);el=path;
    }else points=JSON.parse(el.getAttribute('data-arrow-points'));
    A.setArrowEndpoints(el,...points,event.target.value);next.push(el);
  }});setSelection(next);
};
function renderPalette(){
  let colors=paletteById($('#palette-source').value).colors;
  if($('#palette-source').value==='document'){
    const count=new Map();for(const el of S.objects(art,true)){const style=getComputedStyle(el);for(const v of [style.fill,style.stroke]){const color=C.colorKey(v);if(/^#[0-9a-f]{6}$/i.test(color))count.set(color,(count.get(color)||0)+1);}}
    colors=[...count].sort((a,b)=>b[1]-a[1]).slice(0,26).map(([c])=>c);if(!colors.length)colors=['#ffffff','#34383d'];
  }
  const current=selection.length?C.colorKey(getComputedStyle(paintObject(selection[0])).getPropertyValue(paletteTarget)):defaultPaint[paletteTarget];
  const frag=document.createDocumentFragment();for(const color of [...colors,'none']){
    const b=document.createElement('button');b.type='button';b.className='color-swatch'+(color==='none'?' no-color':'')+(color===current?' active':'');if(color!=='none')b.style.backgroundColor=color;b.title=color==='none'?'None':color.toUpperCase();b.setAttribute('aria-label',`Set ${paletteTarget} to ${color}`);b.onclick=()=>applyColor(color);frag.append(b);
  }
  $('#color-swatches').replaceChildren(frag);$('#palette-fill').classList.toggle('active',paletteTarget==='fill');$('#palette-stroke').classList.toggle('active',paletteTarget==='stroke');$('#palette-value').textContent=current==='none'?'None':(current||'Mixed').toUpperCase();if(/^#[0-9a-f]{6}$/i.test(current))$('#palette-custom').value=current;renderPaintControls();
}
function renderPaintControls(){
  for(const target of ['fill','stroke']){
    const value=selection.length?C.colorKey(getComputedStyle(paintObject(selection[0])).getPropertyValue(target)):defaultPaint[target];
    const button=$('#tool-'+target+'-swatch'),plain=/^#[0-9a-f]{6}$/i.test(value);
    button.classList.toggle('no-paint',value==='none');button.classList.toggle('active',paletteTarget===target);
    if(target==='fill')button.style.backgroundColor=plain?value:'#fff';else button.style.setProperty('--stroke-paint',plain?value:'#6d7785');
    button.setAttribute('aria-pressed',String(paletteTarget===target));
    button.title=`${target==='fill'?'Fill':'Stroke'}: ${value==='none'?'None':value} · Click to activate; Shift-X swaps`;
  }
  if(/^#[0-9a-f]{6}$/i.test(defaultPaint.stroke))$('#brush-color').value=defaultPaint.stroke;
  $('#brush-width').value=brushWidth??round(defaultStrokeWidth());
}
for(const target of ['fill','stroke']){
  const button=$('#tool-'+target+'-swatch');button.onclick=()=>{paletteTarget=target;renderPalette();};button.ondblclick=()=>{paletteTarget=target;renderPalette();$('#palette-custom').click();};
}
function swapPaints(){
  [defaultPaint.fill,defaultPaint.stroke]=[defaultPaint.stroke,defaultPaint.fill];
  if(selection.length){
    const leaves=[...new Set(selection.flatMap(el=>el.matches('g[data-shape-text]')?[paintObject(el)]:el.localName==='g'?S.objects(el,true).filter(child=>child.localName!=='g'):[el]))];
    const values=leaves.map(el=>{const style=getComputedStyle(el);return {el,fill:style.fill,stroke:style.stroke};});
    history.run('Swap fill and stroke',()=>{for(const {el,fill,stroke} of values){S.setPresentation(el,'fill',stroke);S.setPresentation(el,'stroke',fill);A.updateArrowMarkers(el,art);if(el.getAttribute('data-arrow-id')){const marker=art.querySelector('[id="'+CSS.escape(el.getAttribute('data-arrow-id'))+'"] path');if(marker)marker.setAttribute('fill',fill);}}});
  }
  renderPalette();status('Fill and stroke swapped.');
}
function applyColor(color){defaultPaint[paletteTarget]=color;if(selection.length)applyProperty(paletteTarget,color);renderPalette();status(`${paletteTarget==='fill'?'Fill':'Stroke'}: ${color}`);}
$('#palette-fill').onclick=()=>{paletteTarget='fill';renderPalette();};$('#palette-stroke').onclick=()=>{paletteTarget='stroke';renderPalette();};$('#palette-source').onchange=renderPalette;$('#palette-custom').onchange=e=>applyColor(e.target.value);$('#eyedropper-button').onclick=()=>{tool('eyedropper');renderSelection();};
$('#palette-library').onclick=()=>showDialog('Color palettes',`<p>Choose a palette, then click a swatch to set Fill or Stroke.</p><div class="palette-library">${PALETTES.map(p=>`<button type="button" class="palette-card ${$('#palette-source').value===p.id?'selected':''}" data-palette="${p.id}" aria-label="Choose ${p.name}"><strong>${p.name}</strong><span class="palette-strip">${p.colors.map(color=>`<span style="background:${color}"></span>`).join('')}</span><small>${p.description}</small></button>`).join('')}</div>`,'Done',content=>content.querySelectorAll('[data-palette]').forEach(button=>button.onclick=()=>{$('#palette-source').value=button.dataset.palette;renderPalette();$('#dialog').close('chosen');toast(paletteById(button.dataset.palette).name+' palette selected.');}));
async function sampleColor(event){
  const p=canvasPoint(event),d=readDocument();if(p.x<0||p.y<0||p.x>d.width||p.y>d.height){toast('Choose a color inside the poster.');return;}
  status('Sampling poster color…');
  try{
    const hit=event.target.closest('[data-object-id]');let color=null;
    if(hit&&!imageTarget(hit)){const a=S.effectiveAppearance(hit,art);const fill=C.colorKey(a.fill);if(/^#[0-9a-f]{6}$/i.test(fill)&&a.effectiveOpacity===1&&getComputedStyle(hit).fillOpacity==='1')color=fill;}
    if(!color){
      if(!sampleCache){const root=S.sanitizeSVG(serialSVG({forExport:true}));const scale=Math.min(1,4096/Math.max(d.width,d.height));root.setAttribute('width',d.width*scale);root.setAttribute('height',d.height*scale);const source=new XMLSerializer().serializeToString(root);const url=URL.createObjectURL(new Blob([source],{type:'image/svg+xml'}));
        try{const image=await new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('Could not render the poster for pixel sampling.'));img.src=url;});const canvas=document.createElement('canvas');canvas.width=Math.ceil(d.width*scale);canvas.height=Math.ceil(d.height*scale);const context=canvas.getContext('2d',{willReadFrequently:true});context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);sampleCache={canvas,scale};}finally{URL.revokeObjectURL(url);}
      }
      const {canvas,scale}=sampleCache;const rgb=canvas.getContext('2d').getImageData(C.clamp(Math.floor(p.x*scale),0,canvas.width-1),C.clamp(Math.floor(p.y*scale),0,canvas.height-1),1,1).data;color='#'+[...rgb.slice(0,3)].map(c=>c.toString(16).padStart(2,'0')).join('');
    }
    applyColor(color);tool('select');renderSelection();toast(`Sampled ${color.toUpperCase()} for ${paletteTarget}.`);
  }catch(error){toast(error.message);}
}
function renderList(){
  const search=$('#object-search').value.toLowerCase();
  const filtered=all.filter(el=>!search||S.objectLabel(el).toLowerCase().includes(search)||el.getAttribute('data-name')?.toLowerCase().includes(search));
  $('#object-count').textContent=`${filtered.length.toLocaleString()} objects${deep?' · deep':''}`;
  const frag=document.createDocumentFragment();
  for(const el of [...filtered].reverse().slice(0,shownObjects)){
    const row=document.createElement('div');row.className='object-row'+(selection.includes(el)?' selected':'')+(el.closest('[data-hidden="true"]')?' hidden-object':'')+(el.closest('[data-locked="true"]')?' locked-object':'');row.setAttribute('role','listitem');
    row.dataset.objectId=el.getAttribute('data-object-id');
    const label=S.objectLabel(el),kind=el.localName==='text'?'T':imageTarget(el)?'▧':el.localName==='g'?'▱':'◇';
    const b=document.createElement('button');b.className='object-select';b.innerHTML=`<span class="object-symbol">${kind}</span><span>${esc(label)}</span>`;b.title=label;b.setAttribute('aria-label','Select '+label);
    b.onclick=e=>{if(S.isEditable(el))setSelection(e.shiftKey?[...selection,el]:[el]);else toast('Unlock or show this object before editing it.');};row.append(b);
    for(const [prop,icon] of [['hidden','◉'],['locked','⌑']]){
      const active=el.getAttribute('data-'+prop)==='true';const action=document.createElement('button');action.className='row-action'+(active?' on':'');action.textContent=icon;action.title=(active?'Remove ':'Set ')+prop;action.setAttribute('aria-label',(active?'Un'+(prop==='hidden'?'hide':'lock'):(prop==='hidden'?'Hide':'Lock'))+' '+label);
      action.onclick=()=>history.run('Toggle '+prop,()=>{el.setAttribute('data-'+prop,String(!active));if(prop==='hidden')el.setAttribute('visibility',active?'visible':'hidden');});row.append(action);
    }
    frag.append(row);
  }
  if(filtered.length>shownObjects){const button=document.createElement('button');button.className='more-objects';button.textContent=`Show more (${filtered.length-shownObjects} remaining)`;button.onclick=()=>{shownObjects+=150;renderList();};frag.append(button);}
  $('#object-list').replaceChildren(frag);
}
function updateCamera(){
  viewport.style.setProperty('--gourgen-zoom',camera.zoom);
  for(const el of art.querySelectorAll('[data-fixed-stroke][data-arrow-points]'))A.compensateFixedMarkers(el,art);
  viewport.setAttribute('viewBox',`${camera.x} ${camera.y} ${host.clientWidth/camera.zoom} ${host.clientHeight/camera.zoom}`);$('#zoom-label').textContent=Math.round(camera.zoom*100)+'%';renderSelection(true);renderGuides();renderPageResize();
}
function fit(bounds=null){const d=readDocument();const b=bounds||{x:0,y:0,width:d.width,height:d.height};camera.zoom=C.clamp(Math.min((host.clientWidth-65)/Math.max(1,b.width),(host.clientHeight-65)/Math.max(1,b.height)),.01,12);camera.x=b.x+b.width/2-host.clientWidth/camera.zoom/2;camera.y=b.y+b.height/2-host.clientHeight/camera.zoom/2;updateCamera();}
function zoom(factor,screenPoint=null){const rect=host.getBoundingClientRect(),p=screenPoint||{x:rect.width/2,y:rect.height/2};const old=camera.zoom;camera.zoom=C.clamp(old*factor,.01,20);camera.x+=p.x/old-p.x/camera.zoom;camera.y+=p.y/old-p.y/camera.zoom;updateCamera();}
function canvasPoint(event,useSnap=false){const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(art.getScreenCTM().inverse());return useSnap&&snap?{x:Math.round(p.x/18)*18,y:Math.round(p.y/18)*18}:{x:p.x,y:p.y};}
function localLineEndpoints(el){
  if(el.localName==='line')return [{x:+el.getAttribute('x1'),y:+el.getAttribute('y1')},{x:+el.getAttribute('x2'),y:+el.getAttribute('y2')}];
  if(el.hasAttribute('data-arrow-points'))try{return JSON.parse(el.getAttribute('data-arrow-points'));}catch{}
  if(el.localName==='polyline'&&el.points.numberOfItems>1)return [el.points.getItem(0),el.points.getItem(el.points.numberOfItems-1)];
  if(el.localName==='path'&&!/[zZ]/.test(el.getAttribute('d')||''))try{const length=el.getTotalLength();if(length>0)return [el.getPointAtLength(0),el.getPointAtLength(length)];}catch{}
  return null;
}
function objectAngle(el){
  const matrix=S.relativeMatrix(el,art),points=localLineEndpoints(el);
  return points?.length>1?angleFromVertical(C.point(matrix,points[0]),C.point(matrix,points.at(-1))):angleFromVertical({x:0,y:0},{x:-matrix[2],y:-matrix[3]});
}
function prepareDrawingGuides(){
  if(drawingGuideIndex)return drawingGuideIndex;const matrix=art.getScreenCTM()?.inverse(),rootInverse=matrix&&C.matrixArray(matrix),items=[];
  for(const el of all){
    const style=getComputedStyle(el);
    if(el.closest('[data-hidden="true"]')||style.visibility!=='visible'||style.display==='none')continue;
    try{const world=C.multiply(rootInverse,C.matrixArray(el.getScreenCTM())),local=localLineEndpoints(el),box=C.transformBox(el.getBBox(),world);
      items.push({id:el.getAttribute('data-object-id'),box,...(local?{points:local.map(point=>C.point(world,point))}:{})});
    }catch{}
  }
  const d=readDocument();items.push({id:'page',box:{x:0,y:0,width:d.width,height:d.height}});
  return drawingGuideIndex=guideIndex(items);
}
function selectionGuideIndex(){
  const excluded=new Set();
  for(const selected of selection){
    for(let element=selected;element&&element!==art;element=element.parentElement)excluded.add(element.getAttribute('data-object-id'));
    for(const child of selected.querySelectorAll('[data-object-id]'))excluded.add(child.getAttribute('data-object-id'));
  }
  return excludeGuideObjects(prepareDrawingGuides(),excluded);
}
function clearDrawingGuides(){$('#smart-guide-overlay').replaceChildren();$('#drawing-measurement').replaceChildren();}
function drawingPoint(event,point,start=null){
  if(!smartGuides||event.altKey){$('#smart-guide-overlay').replaceChildren();return point;}
  const result=snapDrawingPoint(prepareDrawingGuides(),point,{start,tolerance:6/camera.zoom,constrain:!!event.shiftKey&&!!start});
  renderAlignmentGuides(result,start);
  return result.point;
}
function renderAlignmentGuides(result,start=null,resizing=false){
  const layer=$('#smart-guide-overlay');layer.replaceChildren();const className=resizing?'smart-guide resize-guide':'smart-guide';
  for(const guide of result.guides){const p=guide.reference,pad=12/camera.zoom,reference=resizing&&p.box?p.box:{x:p.x,y:p.y,width:0,height:0},moving=resizing&&result.bounds?result.bounds:{x:result.point.x,y:result.point.y,width:0,height:0};
    layer.append(S.svgElement('line',guide.axis==='x'?{x1:result.point.x,x2:result.point.x,y1:Math.min(reference.y,moving.y,start?.y??p.y)-pad,y2:Math.max(reference.y+reference.height,moving.y+moving.height,start?.y??p.y)+pad,class:className}:{y1:result.point.y,y2:result.point.y,x1:Math.min(reference.x,moving.x,start?.x??p.x)-pad,x2:Math.max(reference.x+reference.width,moving.x+moving.width,start?.x??p.x)+pad,class:className}));}
  if(result.guides.length){layer.append(S.svgElement('circle',{cx:result.point.x,cy:result.point.y,r:(resizing?2.5:4)/camera.zoom,class:resizing?'smart-guide-target resize-guide':'smart-guide-target'}));if(result.target&&!resizing){const label=S.svgElement('text',{x:result.point.x+9/camera.zoom,y:result.point.y-9/camera.zoom,class:'smart-guide-label','font-size':10/camera.zoom});label.textContent=result.target;layer.append(label);}}
}
function drawingMeasurement(start,end){
  const layer=$('#drawing-measurement'),size=11/camera.zoom,unit=readDocument().unit;
  if(Math.hypot(end.x-start.x,end.y-start.y)<1e-6){layer.replaceChildren();return;}
  const label=round(angleFromVertical(start,end))+'° from vertical · '+round(C.fromPoints(Math.hypot(end.x-start.x,end.y-start.y),unit))+' '+unit;
  layer.replaceChildren();const x=end.x+13/camera.zoom,y=end.y+23/camera.zoom;
  layer.append(S.svgElement('rect',{x:x-5/camera.zoom,y:y-size,width:(label.length*6.2+10)/camera.zoom,height:17/camera.zoom,rx:3/camera.zoom,fill:'#fff',stroke:'#d6dbe2','stroke-width':1/camera.zoom}));
  const text=S.svgElement('text',{x,y:y+1/camera.zoom,'font-size':size,fill:'#59616e','font-family':'Helvetica Neue, Arial, sans-serif'});text.textContent=label;layer.append(text);
}
function renderGuides(){const d=readDocument();const target=$('#guide-overlay');target.replaceChildren();for(const x of guides.x)target.append(S.svgElement('line',{x1:x,y1:0,x2:x,y2:d.height,stroke:'#7baebc','stroke-width':.7,'stroke-dasharray':'5 4','vector-effect':'non-scaling-stroke'}));for(const y of guides.y)target.append(S.svgElement('line',{x1:0,y1:y,x2:d.width,y2:y,stroke:'#7baebc','stroke-width':.7,'stroke-dasharray':'5 4','vector-effect':'non-scaling-stroke'}));$('#grid-overlay').setAttribute('width',d.width);$('#grid-overlay').setAttribute('height',d.height);$('#grid-overlay').hidden=!grid;}
async function loadFonts(assets){
  const older=assets.filter(f=>(f.unicodeMapped||f.subset)&&f.codepoints===undefined&&['ttf','otf'].includes(f.format));
  if(older.length){
    try{
      const prepared=await api('/api/prepare/pdf-fonts',{fonts:older});
      older.forEach((asset,index)=>Object.assign(asset,prepared.fonts[index]));
    }catch(error){console.warn('Could not prepare older PDF fonts:',error.message);}
  }
  const supported=assets.filter(f=>['ttf','otf','woff','woff2'].includes(f.format));
  // FontFace takes the family name itself. CSS quoting here registers a family
  // whose name contains literal quotes, so SVG text silently uses a fallback.
  const loaded=await Promise.allSettled(supported.map(async f=>{
    const bytes=Uint8Array.from(atob(f.data),character=>character.charCodeAt(0));
    const face=new FontFace(f.name,bytes,C.fontDescriptors(f));
    await face.load();document.fonts.add(face);loadedFaces.push(face);
    if(Array.isArray(f.codepoints))fontCoverage.set(f.name,new Set(f.codepoints));
    return face;
  }));
  loaded.forEach((result,index)=>{if(result.status==='rejected'){fontLoadFailures.push(supported[index].name);console.warn('Embedded font unavailable:',supported[index].name,result.reason?.message||String(result.reason));}});
  return loaded.filter(r=>r.status==='rejected').length;
}
function updateFonts(){
  const names=new Set(['Arial','Arial Bold','Arial Italic','Helvetica Neue','Times New Roman','Georgia','Courier New','Menlo','sans-serif','serif']);
  for(const f of fonts)names.add(C.fontDisplayName(f.name));
  for(const el of all.filter(el=>el.localName==='text'))names.add(C.fontDisplayName(el.getAttribute('font-family')||''));
  $('#font-list').innerHTML=[...names].filter(Boolean).sort().map(n=>`<option value="${esc(n)}"></option>`).join('');
}
async function adopt(root,{name='Untitled poster',assets=[],info=null,modified=false}={}){
  drawingGuideIndex=null;clearDrawingGuides();
  root.style.removeProperty('--gourgen-zoom');
  for(const el of root.querySelectorAll('[data-fixed-stroke]'))S.fixedStroke(el,+el.getAttribute('data-fixed-stroke'));
  clearHover();
  for(const face of loadedFaces)document.fonts.delete(face);loadedFaces=[];fontLoadFailures=[];fontCoverage.clear();
  if(history)history.dispose();root.id='artwork';root.setAttribute('data-name',name);root.removeAttribute('style');root.setAttribute('overflow','visible');
  let box=(root.getAttribute('viewBox')||'').trim().split(/[ ,]+/).map(Number);
  if(box.length!==4||!box.every(Number.isFinite)||box[2]<=0||box[3]<=0)box=[0,0,parseFloat(root.getAttribute('width'))||1200,parseFloat(root.getAttribute('height'))||800];
  // Imported nonzero viewBox coordinates are normalized with an explicit wrapper.
  if(box[0]||box[1]){const group=S.svgElement('g',{transform:`translate(${-box[0]} ${-box[1]})`});for(const child of [...root.children])if(child.localName!=='defs')group.append(child);root.append(group);}
  root.setAttribute('viewBox',`0 0 ${box[2]} ${box[3]}`);root.setAttribute('width',box[2]);root.setAttribute('height',box[3]);
  if(!root.hasAttribute('data-profile'))root.setAttribute('data-profile',box[2]<=600&&box[3]<=900?'journal':'poster');
  if(!root.hasAttribute('data-unit'))root.setAttribute('data-unit',root.getAttribute('data-profile')==='journal'?'mm':'pt');
  if(!root.querySelector('[data-page-background]'))root.prepend(S.svgElement('rect',{x:0,y:0,width:box[2],height:box[3],fill:'#fff','data-page-background':'true'}));
  art.replaceWith(root);art=root;selection=[];fonts=assets;importedInfo=info;dirty=modified;projectOnDisk=false;guides=readGuides(root);
  outlineTargets.attach(art);
  sampleCache=null;brushWidth=null;reindex();await loadFonts(fonts);refreshObjectTexts();history=new S.DOMHistory(art,changed);updateFonts();updateDocumentUI();renderList();renderPalette();fit();$('#match-result').textContent='Hidden and locked elements are excluded. Combine filters to narrow the selection.';status('Ready · '+all.length.toLocaleString()+' editable objects'+(fontLoadFailures.length?' · '+fontLoadFailures.length+' embedded fonts unavailable':''));
  if(modified)scheduleRecovery();
}
function serialSVG({forExport=false,positionPaths=false,selected=null,raster=false}={}){
  let clone=art.cloneNode(true);clone.setAttribute('xmlns',S.NS);clone.setAttribute('xmlns:xlink',S.XLINK);
  clone.removeAttribute('id');
  if(positionPaths)for(const text of art.querySelectorAll('text'))if(text.querySelector('textPath')){
    const id=text.getAttribute('data-object-id'),copy=id&&clone.querySelector('[data-object-id="'+CSS.escape(id)+'"]');
    if(copy)copy.replaceWith(O.positionedPathText(text));
  }
  if(forExport){
    clone.style.removeProperty('--gourgen-zoom');
    for(const el of clone.querySelectorAll('[data-fixed-stroke]')){el.style.removeProperty('stroke-width');el.setAttribute('stroke-width',+el.getAttribute('data-fixed-stroke')*4/3);}
    for(const el of art.querySelectorAll('[data-fixed-stroke][data-arrow-points]'))A.compensateFixedMarkers(el,art,{targetRoot:clone,localWidth:+el.getAttribute('data-fixed-stroke')*4/3});
    clone.setAttribute('overflow','hidden');
    for(const el of clone.querySelectorAll('[data-hidden="true"]'))el.remove();
    if(selected){
      if(!raster)for(const el of clone.querySelectorAll('[data-page-background]'))el.remove();
      clone=selectionArtwork(clone,selected);
    }else{
      const document=readDocument(),page={x:0,y:0,width:document.width,height:document.height},outside=new Set();
      // Keep edge-crossing geometry and clip it at the page edge.
      for(const el of S.objects(art,true)){
        if(el.localName==='g'||el.closest('[data-hidden="true"]'))continue;
        const bounds=S.objectBounds(el,art),appearance=S.effectiveAppearance(el,art);
        const pad=appearance.stroke==='none'?0:appearance.strokeWidth*(el.hasAttribute('marker-start')||el.hasAttribute('marker-end')?20:.5);
        if(!C.intersects({x:bounds.x-pad,y:bounds.y-pad,width:bounds.width+pad*2,height:bounds.height+pad*2},page))outside.add(el.getAttribute('data-object-id'));
      }
      for(const el of clone.querySelectorAll('[data-object-id]'))if(outside.has(el.getAttribute('data-object-id')))el.remove();
    }
    const exportData=new Set(['data-text-alternatives','data-fixed-stroke']);
    if(raster)exportData.add('data-page-background');
    for(const el of [clone,...clone.querySelectorAll('*')])for(const attr of [...el.attributes])if(attr.name.startsWith('data-')&&!exportData.has(attr.name))el.removeAttributeNode(attr);
    if(selected){
      const {x,y,width,height}=selected.frame;
      // The inner viewport keeps percentages and inherited drawing units tied to the artboard.
      clone.removeAttribute('x');clone.removeAttribute('y');
      const cropped=S.svgElement('svg',{xmlns:S.NS,width,height,viewBox:`${x} ${y} ${width} ${height}`,overflow:'hidden'});
      cropped.append(clone);clone=cropped;
    }
  }
  return new XMLSerializer().serializeToString(clone);
}
function project(){const d=readDocument();return {format:'gourgen',version:1,name:d.name,svg:serialSVG(),fonts,sourceInfo:importedInfo,savedAt:new Date().toISOString()};}
let recoveryDB;
async function openRecovery(){
  return new Promise((resolve,reject)=>{const request=indexedDB.open('gourgen-local',1);request.onupgradeneeded=()=>request.result.createObjectStore('documents');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
}
async function writeRecovery(copy){
  if(nativeMethod('save_recovery')){if(!await window.pywebview.api.save_recovery(JSON.stringify(copy)))throw new Error('Could not write the recovery copy.');return;}
  recoveryDB||=await openRecovery();await new Promise((resolve,reject)=>{const tx=recoveryDB.transaction('documents','readwrite');tx.objectStore('documents').put(copy,'recovery');tx.oncomplete=resolve;tx.onerror=reject;});
}
async function clearRecovery(){
  if(nativeMethod('clear_recovery')){await window.pywebview.api.clear_recovery();return;}
  recoveryDB||=await openRecovery();await new Promise((resolve,reject)=>{const tx=recoveryDB.transaction('documents','readwrite');tx.objectStore('documents').delete('recovery');tx.oncomplete=resolve;tx.onerror=reject;});
}
// Whether this document is a project file on disk. An opened PDF or SVG is not one until it is saved.
let projectOnDisk=false;
const recovery=new RecoveryScheduler({snapshot:project,write:writeRecovery,clear:clearRecovery,onStatus:state=>$('#autosave-status').textContent=({pending:'Recovery pending…',saved:'Recovery saved locally',error:'Recovery unavailable — save project',cleared:projectOnDisk?'Project saved':'Recovery ready'})[state]});
function scheduleRecovery(){if(dirty)recovery.changed();else recovery.clear().catch(()=>{});}
async function readRecovery(){try{if(window.pywebview?.api){const source=await window.pywebview.api.read_recovery();return source?JSON.parse(source):null;}recoveryDB||=await openRecovery();return await new Promise(resolve=>{const req=recoveryDB.transaction('documents').objectStore('documents').get('recovery');req.onsuccess=()=>resolve(req.result);req.onerror=()=>resolve(null);});}catch{return null;}}
function bytesToBase64(bytes){
  if(bytes.toBase64)return bytes.toBase64();
  let result='';for(let i=0;i<bytes.length;i+=32768)result+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(result);
}
function bytesFromBase64(encoded){
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(encoded);
  const binary=atob(encoded),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
}
function checkProjectSize(bytes){
  if(bytes>config.maxProjectBytes)throw new Error(`Gourgen projects can be up to ${config.maxProjectBytes/1024**2} MB.`);
}
async function download(name,data,mime='application/octet-stream',isBase64=false){
  const base64=isBase64?data:bytesToBase64(typeof data==='string'?new TextEncoder().encode(data):data);
  // The native Save dialog reports the name the file was given.
  if(window.pywebview?.api){const result=await window.pywebview.api.save_file(name,base64);if(result.saved)toast('Saved '+result.name);return result.saved?result.name:false;}
  const bytes=bytesFromBase64(base64);const url=URL.createObjectURL(new Blob([bytes],{type:mime}));const link=document.createElement('a');link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);toast('Downloaded '+name);return true;
}
let projectSave=null,closePending=false;
async function saveProject(){
  if(projectSave)return projectSave;
  if(textEdit)finishTextEditing(true);
  projectSave=(async()=>{
    const d=readDocument(),ok=await busy('Saving editable project…',async()=>{
      const data=new TextEncoder().encode(JSON.stringify(project()));
      checkProjectSize(data.length);
      await recovery.flush().catch(()=>{});
      return download(C.projectFileName(d.name),data,'application/json');
    });
    if(ok){
      // Saved under another name, the document takes that name, and with it the title and the export default.
      const name=typeof ok==='string'?C.projectName(d.name,ok):d.name;
      if(name!==d.name)art.setAttribute('data-name',name);
      dirty=false;projectOnDisk=true;updateDocumentUI();await recovery.clear();
    }
    return !!ok;
  })();
  try{return await projectSave;}finally{projectSave=null;}
}
async function requestClose(){
  if(closePending||!nativeMethod('complete_close'))return;closePending=true;let completed=false;
  try{
    if(dirty){
      const choice=await window.pywebview.api.confirm_close(readDocument().name);
      if(!['save','discard'].includes(choice))return;
      if(choice==='save'&&!await saveProject())return;
      if(choice==='discard')await recovery.clear();
    }
    await recovery.flush().catch(()=>{});await window.pywebview.api.complete_close();completed=true;
  }catch(error){toast('Could not close safely: '+error.message);}
  finally{if(!completed){await window.pywebview.api.cancel_close();if(textEdit)placeTextCursor();}closePending=false;}
}
window.addEventListener('gourgen:close-request',requestClose);
window.addEventListener('pagehide',()=>{if(dirty)recovery.flush().catch(()=>{});});
async function confirmReplace(){if(!dirty)return true;return !!await showDialog('Unsaved changes',`<p>Save a project file before replacing the current document if you want to keep these edits. Opening another document will replace the current recovery copy.</p>`,'Continue without saving');}
async function openFile(place=false){
  if(window.pywebview?.api){
    const files=await window.pywebview.api.open_files(place);
    for(const entry of files)await importFile(nativeFile(entry),place);
  }else $(place?'#place-input':'#open-input').click();
}
function nativeFile(entry){const bytes=bytesFromBase64(entry.data),ext=entry.name.split('.').at(-1).toLowerCase();return new File([bytes],entry.name,{type:{pdf:'application/pdf',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'}[ext]||''});}
async function replaceFigure(){
  if(selection.length!==1||!selection[0].hasAttribute('data-placed-figure')){toast('Select one placed figure to replace.');return;}
  const target=selection[0];
  if(nativeMethod('open_files')){const entries=await window.pywebview.api.open_files(false);if(entries[0])await importFile(nativeFile(entries[0]),true,target);}
  else $('#replace-figure-input').click();
}
function sameFontAsset(a,b){const aa=C.fontDescriptors(a),bb=C.fontDescriptors(b);return a.name===b.name&&a.data===b.data&&aa.style===bb.style&&aa.weight===bb.weight;}
async function addFontAssets(assets){const added=assets.filter(asset=>!fonts.some(existing=>sameFontAsset(asset,existing)));fonts.push(...added);await loadFonts(added);return added;}
async function namespaceFigureFonts(root,assets){
  const names=new Map();
  for(const name of new Set(assets.map(asset=>asset.name))){
    const family=assets.filter(asset=>asset.name===name);
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(family.map(asset=>JSON.stringify(C.fontDescriptors(asset))+asset.data).join('|')));
    const suffix=[...new Uint8Array(digest)].slice(0,8).map(value=>value.toString(16).padStart(2,'0')).join('');
    names.set(name,'Gourgen-'+C.fontDisplayName(name).replace(/[^A-Za-z0-9-]/g,'').slice(0,50)+'-'+suffix);
  }
  const renamedFamily=value=>C.cssFontFamily(value.split(',').map(part=>{
    const name=part.trim().replace(/^(["'])(.*)\1$/,'$2');
    return names.get(name)||name;
  }).join(','));
  for(const el of [root,...root.querySelectorAll('[font-family]')])if(el.hasAttribute('font-family'))el.setAttribute('font-family',renamedFamily(el.getAttribute('font-family')));
  for(const text of root.querySelectorAll('text[data-text-runs][data-source-text]')){
    const runs=contentRuns(text,text.getAttribute('data-source-text'));
    if(runs.some(run=>run.fontFamily))text.setAttribute('data-text-runs',JSON.stringify(runs.map(run=>run.fontFamily?{...run,fontFamily:renamedFamily(run.fontFamily)}:run)));
  }
  for(const asset of assets){const descriptor=C.fontDescriptors(asset);asset.name=names.get(asset.name);asset.style=descriptor.style;asset.weight=descriptor.weight;}
}
async function decodeImage(file){
  const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
  const image=await new Promise((resolve,reject)=>{const value=new Image();value.onload=()=>resolve(value);value.onerror=()=>reject(new Error('The image could not be decoded.'));value.src=data;});
  return {data,image};
}
async function importFile(file,place=false,replace=null){
  const pdf=/\.pdf$/i.test(file.name)||file.type==='application/pdf';
  const projectFile=/\.(gourgen|json)$/i.test(file.name);
  const svg=/\.svg$/i.test(file.name)||file.type==='image/svg+xml';
  if(projectFile&&place){toast('Use File → Open to open an Gourgen project.');return;}
  if(!place&&(pdf||projectFile||svg)&&!await confirmReplace())return;
  if(textEdit)finishTextEditing(true);
  await busy('Opening '+file.name+'…',async()=>{
    if(replace&&!art.contains(replace))throw new Error('The figure to replace is no longer in this document.');
    let root,assets=[],info=null;const name=file.name.replace(/\.[^.]+$/,'');
    if(pdf){
      const data=await file.arrayBuffer();
      let result=await api('/api/import/pdf',data,'application/pdf');
      if(!result.svg){
        setBusy(false);
        const choice=await showDialog('Choose PDF page',`<div class="dialog-fields"><label>Page of ${result.pages}<input name="page" type="number" min="1" max="${result.pages}" step="1" value="1" required></label></div>`,place?'Place page':'Open page');
        if(!choice)return;
        setBusy(true,'Opening PDF page '+choice.page+'…');
        result=await api('/api/import/pdf',data,'application/pdf',{'X-Gourgen-Page':String(+choice.page-1)});
      }
      root=S.sanitizeSVG(result.svg);assets=result.fonts;info={filename:file.name,stats:result.stats,warnings:result.warnings,pages:result.pages,page:result.page};
    }else if(projectFile){
      checkProjectSize(file.size);
      const data=JSON.parse(await file.text());if(data.format!=='gourgen'||data.version!==1)throw new Error('This is not a supported Gourgen project.');
      if(!Array.isArray(data.fonts)||data.fonts.some(f=>typeof f.name!=='string'||typeof f.data!=='string'))throw new Error('The project font data is invalid.');
      root=S.sanitizeSVG(data.svg);assets=data.fonts;info=data.sourceInfo;await adopt(root,{name:C.projectName(String(data.name||name),file.name),assets,info,modified:false});projectOnDisk=true;await recovery.clear();toast('Project opened.');return;
    }else if(svg){const source=await file.text();assets=S.embeddedSVGFonts(source);root=S.normalizeSVGPage(S.sanitizeSVG(source));}
    else if(/^image\/(png|jpeg|webp)$/.test(file.type)||/\.(png|jpe?g|webp)$/i.test(file.name)){
      const {data,image}=await decodeImage(file);root=S.svgElement('svg',{width:image.naturalWidth,height:image.naturalHeight,viewBox:`0 0 ${image.naturalWidth} ${image.naturalHeight}`});
      root.append(S.svgElement('image',{href:data,width:image.naturalWidth,height:image.naturalHeight,'data-natural-width':image.naturalWidth,'data-natural-height':image.naturalHeight,'data-name':file.name}));place=true;
    }
    else throw new Error('Open a PDF, SVG, or Gourgen project; place PNG, JPEG, or WebP figures.');
    if(place){
      await namespaceFigureFonts(root,assets);await addFontAssets(assets);
      const b=root.viewBox.baseVal,w=b.width||parseFloat(root.getAttribute('width'))||500,h=b.height||parseFloat(root.getAttribute('height'))||400;
      const d=readDocument(),factor=Math.min(d.width*.75/w,d.height*.75/h,1),id=S.uid();
      prefixIds(root,id);root.removeAttribute('id');root.setAttribute('data-figure-content','true');root.setAttribute('overflow','hidden');
      if(replace){
        let appearance=null;
        {
          const matrix=S.relativeMatrix(replace,art),sx=Math.hypot(matrix[0],matrix[1])||1,sy=Math.hypot(matrix[2],matrix[3])||1;
          const temporary=S.svgElement('g',{visibility:'hidden',transform:C.matrixString([matrix[0]/sx,matrix[1]/sx,matrix[2]/sy,matrix[3]/sy,0,0])});
          temporary.append(root);art.append(temporary);try{appearance=captureAppearance([root],replace.getAttribute('data-preserve-appearance')==='true');}finally{root.remove();temporary.remove();}
        }
        root.setAttribute('x',0);root.setAttribute('y',0);root.setAttribute('width',replace.getAttribute('data-figure-width'));root.setAttribute('height',replace.getAttribute('data-figure-height'));
        root.setAttribute('preserveAspectRatio','xMidYMid meet');
        history.run('Replace figure',()=>{const old=replace.querySelector(':scope > svg[data-figure-content]');if(old)old.replaceWith(root);else replace.prepend(root);replace.setAttribute('data-figure-source',file.name);if(appearance)restoreAppearance(appearance);});
        setSelection([replace]);toast('Figure replaced. Its frame and panel annotations are preserved.');
      }else{
        root.setAttribute('x',0);root.setAttribute('y',0);root.setAttribute('width',w);root.setAttribute('height',h);
        const group=S.svgElement('g',{'data-object-id':id,'data-user-group':'true','data-placed-figure':'true','data-figure-width':w,'data-figure-height':h,'data-figure-source':file.name,'data-name':name,transform:`translate(${d.width*.1} ${d.height*.15}) scale(${factor})`});
        group.append(root);history.run('Place figure',()=>art.append(group));setSelection([group]);toast('Figure placed. Use Inside groups to edit individual elements.');
      }
      updateFonts();
    }else{
      // Opening a file changes nothing in it. The first edit marks the document unsaved.
      await adopt(root,{name,assets,info,modified:false});scheduleRecovery();
      const substituted=Object.entries(info?.stats.substitutedFonts||{}).map(([font,substitute])=>`${font} is set in ${substitute}`);
      toast(!info?'SVG opened.':`PDF opened: ${info.stats.textSpans} text runs. `+(substituted.length?`The PDF does not carry every font as editable text: ${substituted.join(', ')}.`:'Verify font appearance before printing.'));
    }
  });
}
const hrefAttributes=new Set(['href','data-text-shape','data-text-path','data-shape-text']);
const referenceAttributes=new Set(['data-arrow-id','data-arrow-start-id','data-arrow-end-id','data-clip-id']);
const paintReferenceAttributes=new Set(['fill','stroke','clip-path','mask','marker-start','marker-mid','marker-end','style']);
function prefixIds(root,prefix){
  const elements=[root,...root.querySelectorAll('*')],ids=new Map();
  for(const element of elements)if(element.id){
    const next=prefix+'_'+element.id;
    ids.set(element.id,next);
    element.id=next;
  }
  for(const element of elements){
    for(const attr of element.attributes){
      const {value,localName}=attr;
      let renamed=value;
      if(hrefAttributes.has(localName)){
        const reference=value.startsWith('#')&&ids.get(value.slice(1));
        if(reference)renamed='#'+reference;
      }else if(referenceAttributes.has(localName))renamed=ids.get(value)??value;
      else if(paintReferenceAttributes.has(localName))renamed=value.replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/gi,
        (match,_quote,id)=>ids.has(id)?`url(#${ids.get(id)})`:match);
      if(renamed!==value)attr.value=renamed;
    }
    if(element.hasAttribute('data-object-id'))element.setAttribute('data-object-id',S.uid());
  }
}
async function placeImage(file,replace=null){
  const {data,image}=await decodeImage(file);
  const d=readDocument(),factor=Math.min(d.width*.4/image.naturalWidth,d.height*.4/image.naturalHeight,1);
  const el=S.svgElement('image',{href:data,x:d.width*.2,y:d.height*.2,width:image.naturalWidth,height:image.naturalHeight,'data-natural-width':image.naturalWidth,'data-natural-height':image.naturalHeight,'data-object-id':S.uid(),'data-name':file.name,transform:`translate(${d.width*.2*(1-factor)} ${d.height*.2*(1-factor)}) scale(${factor})`});
  if(replace){
    const box=replace.getBBox();for(const attr of [...replace.attributes])if(!['href','xlink:href','x','y','width','height','data-natural-width','data-natural-height'].includes(attr.name))el.setAttributeNS(attr.namespaceURI,attr.name,attr.value);
    el.setAttribute('x',box.x);el.setAttribute('y',box.y);el.setAttribute('width',box.width);el.setAttribute('height',box.height);el.setAttribute('preserveAspectRatio','xMidYMid meet');
    history.run('Replace image',()=>replace.replaceWith(el));
  }else history.run('Place image',()=>art.append(el));
  setSelection([el]);
}
function imageInstance(el){
  if(el.hasAttribute('data-placed-figure')){const content=el.querySelector(':scope > svg[data-figure-content]');if(!content)return null;const images=[...content.querySelectorAll('image,use')].filter(child=>!child.closest('defs,mask,clipPath,pattern')&&imageTarget(child));return images.length===1?images[0]:null;}
  return ['image','use'].includes(el.localName)&&imageTarget(el)?el:null;
}
function imageTarget(el){
  if(el.hasAttribute('data-placed-figure')){const instance=imageInstance(el);return instance?imageTarget(instance):null;}
  if(el.localName==='image')return el;
  if(el.localName==='use'){const id=(el.getAttribute('href')||el.getAttributeNS(S.XLINK,'href')||'').replace(/^#/,'');const target=art.querySelector('[id="'+CSS.escape(id)+'"]');return target?.localName==='image'?target:null;}
  return null;
}
function imageResolution(el){
  const instance=imageInstance(el),image=imageTarget(el),box=instance.getBBox(),matrix=S.relativeMatrix(instance,art);
  const width=+(image.getAttribute('data-natural-width')||image.getAttribute('width')),height=+(image.getAttribute('data-natural-height')||image.getAttribute('height'));
  return {width,height,dpi:Math.min(width/Math.max(.0001,box.width*Math.hypot(matrix[0],matrix[1])),height/Math.max(.0001,box.height*Math.hypot(matrix[2],matrix[3])))*72};
}
async function replaceSelectedImage(){
  if(selection.length!==1||!imageTarget(selection[0])){toast('Select one image to replace.');return;}
  if(selection[0].hasAttribute('data-placed-figure'))return replaceFigure();
  const target=selection[0];
  if(nativeMethod('open_files')){const files=await window.pywebview.api.open_files(false);if(files[0])await busy('Replacing image…',()=>placeImage(nativeFile(files[0]),target));}
  else $('#replace-input').click();
}
async function exportDocument(){
  const d=readDocument(),{rasterDpi}=editingDefaults(d),page={x:0,y:0,width:d.width,height:d.height};
  const picked=selectionExport(selection,art,page),isRaster=format=>format==='png'||format==='tiff';
  const result=await showDialog('Export',`<div class="dialog-fields">
    <label>Format<select name="format" id="export-format"><option value="pdf">PDF · editable text and vectors</option><option value="pdf-print">Print PDF · outlined text and vectors</option><option value="svg">SVG · editable text and vectors</option><option value="png">PNG</option><option value="tiff">TIFF · LZW compressed</option></select></label>
    <label>Area<select name="area"><option value="page">Artboard</option><option value="selection" ${picked?'':'disabled'}>Selected objects${picked?` (${selection.length})`:''}</option></select></label>
    <div class="field-row" data-raster-options hidden>
      <label>Background<select name="background"><option value="page">Page color</option><option value="white">White</option><option value="transparent">Transparent</option></select></label>
      <label>Resolution · DPI<input type="number" name="dpi" value="${rasterDpi}" min="36" max="600" step="1" required></label>
    </div>
    <label>Filename<input name="name" value="${esc(d.name)}" required></label>
    <div class="export-summary" role="status"></div>
  </div>`,'Export',content=>{
    const format=content.querySelector('[name="format"]'),area=content.querySelector('[name="area"]');
    const dpi=content.querySelector('[name="dpi"]'),background=content.querySelector('[name="background"]');
    const summary=content.querySelector('.export-summary');
    const update=()=>{
      const raster=isRaster(format.value),{width,height}=area.value==='selection'&&picked?picked.frame:page;
      content.querySelector('[data-raster-options]').hidden=!raster;
      dpi.disabled=background.disabled=!raster;
      dpi.setCustomValidity('');
      let dimensions=`${round(C.fromPoints(width,d.unit))} × ${round(C.fromPoints(height,d.unit))} ${d.unit}`;
      if(raster&&dpi.validity.valid){
        try{
          const pixels=C.rasterSize(width,height,+dpi.value);
          dimensions+=` · ${pixels.width.toLocaleString()} × ${pixels.height.toLocaleString()} px`;
        }catch(error){dpi.setCustomValidity(error.message);dimensions+=' · '+error.message;}
      }
      summary.textContent=dimensions;
    };
    format.onchange=area.onchange=dpi.oninput=update;update();
  });
  if(!result)return;
  const selected=result.area==='selection'?picked:null;
  const {width,height}=selected?.frame||page,raster=isRaster(result.format);
  await busy('Preparing '+result.format.toUpperCase()+'…',async()=>{
    if(raster)C.rasterSize(width,height,+result.dpi);
    const svg=serialSVG({forExport:true,positionPaths:result.format!=='svg',selected,raster});
    if(result.format==='svg'){
      const root=S.sanitizeSVG(svg);
      root.setAttribute('width',width+'pt');root.setAttribute('height',height+'pt');
      if(fonts.length){
        const style=S.svgElement('style');style.textContent=fonts.filter(f=>['ttf','otf','woff','woff2'].includes(f.format)).map(f=>{const face=C.fontDescriptors(f);return `@font-face{font-family:${C.cssFontFamily(f.name)};src:url(data:font/${f.format};base64,${f.data});font-style:${face.style};font-weight:${face.weight}}`;}).join('\n');root.prepend(style);
        const maps=Object.fromEntries(fonts.filter(font=>font.textAlternatives).map(font=>[font.name,font.textAlternatives]));
        if(Object.keys(maps).length){const metadata=S.svgElement('metadata',{'data-gourgen-font-maps':'1'});metadata.textContent=JSON.stringify(maps);root.prepend(metadata);}
      }
      await download(result.name+'.svg',new XMLSerializer().serializeToString(root),'image/svg+xml');return;
    }
    const output=await api('/api/export',{svg,fonts,width,height,name:d.name,format:result.format==='pdf-print'?'pdf':result.format,
      textMode:result.format==='pdf'?'editable':'outlined',...(raster?{dpi:+result.dpi,background:result.background}:{})});
    if(output.warnings.length){setBusy(false);const accept=await showDialog('Export warnings',`<p>${output.warnings.map(esc).join('<br><br>')}</p>`,'Save export');if(!accept)return;}
    await download(result.name+'.'+(result.format==='pdf-print'?'pdf':result.format),output.data,output.mime,true);
  });
}

function resolveFontFamily(value,current){
  const display=C.fontDisplayName(value);
  if(C.fontDisplayName(current)===display)return current;
  return fonts.find(font=>C.fontDisplayName(font.name)===display)?.name||value;
}
function applyProperty(property,value){
  if(!selection.length||value==='')return;
  if(['font-size','stroke-width','opacity'].includes(property)&&(!Number.isFinite(+value)||+value<0)){toast('Enter a valid positive number.');return;}
  if(textEdit?.preview===selection[0]&&selection.length===1){
    const text=textEdit.preview;
    if(property==='font-family'){
      const current=getComputedStyle(text).fontFamily;
      const fontFamily=C.cssFontFamily(resolveFontFamily(value,current));
      if(fontFamily)applyLiveTextStyle({fontFamily});
      return;
    }
    if(property==='font-size'){
      if(+value>0)applyLiveTextStyle({fontSize:+value/(S.effectiveAppearance(text,art).scaleY||1)});
      return;
    }
  }
  const update=()=>{
    for(const selected of selection){
      const typography=property.startsWith('font-')||['text-anchor','baseline-shift'].includes(property);
      const el=typography?O.attachedText(selected)||selected:['fill','stroke','stroke-width','stroke-dasharray','stroke-linecap','stroke-linejoin'].includes(property)?paintObject(selected):selected;
      const a=S.effectiveAppearance(el,art);let v=value;
      if(property==='fill'&&el.localName==='text'){
        el.removeAttribute('data-auto-text-color');
        if(el.hasAttribute('data-text-runs')){
          const runs=contentRuns(el,el.getAttribute('data-source-text')||'');
          el.setAttribute('data-text-runs',JSON.stringify(runs.map(({fill,...run})=>run)));
        }
      }
      if(property==='font-family')v=resolveFontFamily(value,a.fontFamily);
      if(property==='font-size'){
        if(a.type!=='text'||+value<=0)continue;
        const local=+value/(a.scaleY||1);const before=parseFloat(getComputedStyle(el).fontSize);
        const spans=[...el.querySelectorAll('tspan')].map(span=>[span,parseFloat(getComputedStyle(span).fontSize)/before]);
        el.setAttribute('font-size',local);for(const [span,ratio] of spans)if(span.hasAttribute('font-size'))span.setAttribute('font-size',local*ratio);
        if(el.hasAttribute('data-text-runs')){
          const runs=contentRuns(el,el.getAttribute('data-source-text')||'');
          el.setAttribute('data-text-runs',JSON.stringify(runs.map(run=>({
            ...run,fontSize:run.fontSize===undefined?undefined:run.fontSize*local/before,
            baseline:run.baseline===undefined?undefined:run.baseline*local/before,
          }))));
        }
        S.reflowText(el);continue;
      }
      if(property==='stroke-width'){
        const targets=el.localName==='g'?[...el.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon,text,use')].filter(child=>!child.closest('defs,clipPath,mask,marker,pattern,symbol')&&getComputedStyle(child).stroke!=='none'):[el];
        for(const target of targets){S.fixedStroke(target,+value);if(target.hasAttribute('data-arrow-points'))A.compensateFixedMarkers(target,art);}continue;
      }
      if(property==='opacity'){el.style.removeProperty('opacity');el.setAttribute('opacity',C.clamp(+value/100,0,1));continue;}
      if(property==='mix-blend-mode'){el.style.mixBlendMode=value;continue;}
      S.setPresentation(el,property,v);
      if(property==='stroke'){
        A.updateArrowMarkers(el,art);
        if(el.getAttribute('data-arrow-id')){const marker=art.querySelector('[id="'+CSS.escape(el.getAttribute('data-arrow-id'))+'"] path');if(marker)marker.setAttribute('fill',value);}
      }
      if(property==='font-family'){
        if(el.hasAttribute('data-text-runs')){
          const runs=contentRuns(el,el.getAttribute('data-source-text')||'');
          el.setAttribute('data-text-runs',JSON.stringify(runs.map(({fontFamily,...run})=>run)));
        }
        S.restoreTextSemantics(el);S.reflowText(el);
      }
    }
    if(property.startsWith('font-')||['text-anchor','baseline-shift'].includes(property))for(const selected of selection){const text=O.attachedText(selected);if(text?.hasAttribute('data-source-text'))setTextContent(text,text.getAttribute('data-source-text'),+text.getAttribute('data-wrap-width')||0,+text.getAttribute('data-line-height')||1.25);}
  };
  if(textEdit&&selection.length===1&&selection[0]===textEdit.preview){
    const before=textSnapshot();update();refreshTextPreview(false);recordTextChange(before);
  }
  else history.run('Change '+property,update);
}
function changeGeometry(key,value){
  const b=selectionBox();if(!b||!Number.isFinite(+value))return;
  const n=C.toPoints(+value,readDocument().unit);let matrix;
  if(key==='x'||key==='y')matrix=C.translate(key==='x'?n-b.x:0,key==='y'?n-b.y:0);
  else{
    if(n<=0)return;let sx=key==='width'?n/Math.max(.001,b.width):1,sy=key==='height'?n/Math.max(.001,b.height):1;
    if($('#aspect-lock').checked){if(key==='width')sy=sx;else sx=sy;}
    matrix=C.around(b.x,b.y,C.scale(sx,sy));
  }
  const appearance=['width','height'].includes(key)?captureAppearance(selection,!$('#scale-appearance').checked):null;
  history.run('Change '+key,()=>{moveTargets().forEach(el=>S.applyWorldMatrix(el,matrix,art));if(appearance){markAppearanceMode(selection,!$('#scale-appearance').checked);restoreAppearance(appearance,matrix);}});
}
function markAppearanceMode(elements,preserve){for(const el of new Set(elements.flatMap(el=>[el,...el.querySelectorAll('[data-placed-figure]')]))){if(el.hasAttribute('data-placed-figure'))el.setAttribute('data-preserve-appearance',String(preserve));}}
function captureAppearance(elements,preserveText=true){
  const nodes=[...new Set(elements.flatMap(el=>[el,...el.querySelectorAll('text,path,rect,circle,ellipse,line,polyline,polygon,use')]))]
    .filter(el=>!el.closest('defs,clipPath,mask,marker,pattern,symbol'));
  const text=[],strokes=[];
  for(const el of nodes){
    if(preserveText&&el.localName==='text'){const box=el.getBBox();text.push({el,matrix:S.relativeMatrix(el,art),anchor:{x:box.x,y:box.y}});}
    if(el.localName!=='g'&&getComputedStyle(el).stroke!=='none')strokes.push({el,width:S.effectiveAppearance(el,art).strokeWidth});
  }
  return {text,strokes};
}
function restoreAppearance(snapshot,world=null){
  for(const {el,matrix,anchor} of snapshot.text){
    const position=C.point(world?C.multiply(world,matrix):S.relativeMatrix(el,art),anchor);
    // Move the label anchor with its panel, retaining its physical glyph size
    // and shape. Positioned PDF glyphs keep their original spacing as well.
    S.setWorldMatrix(el,[...matrix.slice(0,4),position.x-matrix[0]*anchor.x-matrix[2]*anchor.y,
      position.y-matrix[1]*anchor.x-matrix[3]*anchor.y],art);
  }
  for(const {el,width} of snapshot.strokes){
    if(+el.getAttribute('data-fixed-stroke')===width&&el.hasAttribute('data-fixed-stroke'))continue;
    S.fixedStroke(el,width);
  }
  for(const {el}of snapshot.strokes)if(el.hasAttribute('data-arrow-points'))A.compensateFixedMarkers(el,art);
}
function align(mode){
  const boxes=selection.map(el=>S.objectBounds(el,art));
  const {width,height}=readDocument();
  const reference=alignReference.value==='page'?{x:0,y:0,width,height}:
    alignReference.value==='fixed'?boxes[selection.indexOf(keyObject)]:null;
  const offsets=C.alignmentOffsets(boxes,mode,reference);
  history.run('Align '+mode,()=>selection.forEach((el,i)=>{
    const {x,y}=offsets[i];
    if(Math.abs(x)>1e-6||Math.abs(y)>1e-6)S.applyWorldMatrix(moveTarget(el),C.translate(x,y),art);
  }));
}
function distribute(axis){
  const fixed=alignReference.value==='fixed'&&selection.includes(keyObject);
  if(selection.length<(fixed?2:3)){toast(fixed?'Select at least two objects to set a gap.':'Select at least three objects to distribute.');return;}
  if(fixed&&(spacingField.value===''||!spacingField.validity.valid)){spacingField.reportValidity();return;}
  const {width,height}=readDocument();
  const page={x:0,y:0,width,height};
  const boxes=selection.map(el=>S.objectBounds(el,art));
  const offsets=fixed?C.spacingOffsets(boxes,axis,selection.indexOf(keyObject),exactGap):
    C.distributionOffsets(boxes,axis,{page,alignToPage:alignReference.value==='page'});
  history.run(fixed?'Set exact spacing':'Distribute objects',()=>selection.forEach((el,i)=>{
    const {x,y}=offsets[i];
    if(Math.abs(x)>1e-6||Math.abs(y)>1e-6)S.applyWorldMatrix(moveTarget(el),C.translate(x,y),art);
  }));
  if(fixed)status(`Objects spaced ${spacingField.value} ${readDocument().unit} apart.`);
}
function orderedPanels(order='reading'){
  const panels=selection.map(el=>({el,box:S.objectBounds(el,art)}));
  if(order==='selection')return panels;
  const remaining=[...panels].sort((a,b)=>a.box.y-b.box.y||a.box.x-b.box.x),rows=[];
  for(const panel of remaining){
    const row=rows.find(row=>Math.abs(panel.box.y-row.y)<=Math.max(2,Math.min(row.height,panel.box.height)*.2));
    if(row){row.panels.push(panel);row.height=Math.min(row.height,panel.box.height);}
    else rows.push({y:panel.box.y,height:panel.box.height,panels:[panel]});
  }
  return rows.flatMap(row=>row.panels.sort((a,b)=>a.box.x-b.box.x));
}
async function panelLabelColor(panel,position){
  const instance=imageInstance(panel.el),image=imageTarget(panel.el);
  if(instance&&image){
    try{
      const source=image.getAttribute('href')||image.getAttributeNS(S.XLINK,'href'),bitmap=await new Promise((resolve,reject)=>{const value=new Image();value.onload=()=>resolve(value);value.onerror=reject;value.src=source;});
      const point=C.point(C.inverse(S.relativeMatrix(instance,art)),position),box=instance.getBBox();
      const x=(point.x-box.x)/box.width*bitmap.naturalWidth,y=(point.y-box.y)/box.height*bitmap.naturalHeight;
      if(x<0||y<0||x>=bitmap.naturalWidth||y>=bitmap.naturalHeight)return '#000000';
      const canvas=document.createElement('canvas');canvas.width=8;canvas.height=8;const context=canvas.getContext('2d',{willReadFrequently:true});context.fillStyle='white';context.fillRect(0,0,8,8);
      context.drawImage(bitmap,Math.max(0,x-8),Math.max(0,y-8),16,16,0,0,8,8);
      const pixels=context.getImageData(0,0,8,8).data,rgb=[0,0,0];for(let index=0;index<pixels.length;index+=4)for(let channel=0;channel<3;channel++)rgb[channel]+=pixels[index+channel]/64;
      return C.readableTextColor(rgb);
    }catch{return '#000000';}
  }
  const background=panel.el.localName==='g'?panel.el.querySelector('svg[data-figure-content] rect')||panel.el.querySelector('rect'):panel.el;
  const color=background?C.colorKey(getComputedStyle(background).fill):'#ffffff';
  return /^#[0-9a-f]{6}$/i.test(color)?C.readableTextColor([1,3,5].map(index=>parseInt(color.slice(index,index+2),16))):'#000000';
}
async function addPanelLetters(){
  if(!selection.length){toast('Select the panels you want to label. Place plots as figures, or group their elements first.');return;}
  if(selection.length>200){toast('Select panel groups rather than every individual plot element.');return;}
  const document=readDocument(),size=document.profile==='journal'?8:36;
  const result=await showDialog('Panel letters',`<div class="dialog-fields"><p>Add editable labels to ${selection.length} selected ${selection.length===1?'panel':'panels'}. Labels move with their panels.</p><div class="field-row"><label>Start with<input name="start" value="a" maxlength="5" required></label><label>Size · pt<input name="size" type="number" value="${size}" min="1" max="500" step="any" required></label></div><label>Order<select name="order"><option value="reading">Reading order · rows from left to right</option><option value="selection">Selection order</option></select></label><div class="field-row"><label>Placement<select name="placement"><option value="inside">Inside top-left</option><option value="above">Above top-left</option></select></label><label>Inset / gap · pt<input name="inset" type="number" value="${document.profile==='journal'?4:18}" min="0" max="1000" step="any"></label></div><label>Label color<select name="color"><option value="auto">Automatic · black or white</option><option value="dark">Black</option><option value="light">White</option></select></label><p class="small-print">Existing panel labels are updated. Double-click a label with Inside groups enabled to edit its text.</p></div>`,'Add labels');
  if(!result)return;
  const panels=orderedPanels(result.order),labels=panelLabels(result.start,panels.length),fontSize=+result.size,inset=+result.inset;
  if(![fontSize,inset].every(Number.isFinite)||fontSize<1||fontSize>500||inset<0)return;
  const colors=await Promise.all(panels.map(panel=>result.color==='light'?'#ffffff':result.color==='dark'||result.placement==='above'?'#000000':panelLabelColor(panel,{x:panel.box.x+inset+fontSize*.25,y:panel.box.y+inset+fontSize*.4})));
  const groups=[];
  history.run('Add panel letters',()=>{
    panels.forEach(({el,box},index)=>{
      let group=el;
      if(el.localName!=='g'||!el.hasAttribute('data-user-group')){
        group=S.svgElement('g',{'data-user-group':'true','data-object-id':S.uid(),'data-name':'Panel '+labels[index]});
        if(el.hasAttribute('transform')){group.setAttribute('transform',el.getAttribute('transform'));el.removeAttribute('transform');}
        el.parentElement.insertBefore(group,el);group.append(el);
      }
      const label=makeText(box.x+inset,result.placement==='above'?box.y-inset:box.y+inset+fontSize,labels[index],fontSize,0);
      label.setAttribute('font-weight','700');label.setAttribute('fill',colors[index]);label.setAttribute('data-panel-label','true');label.setAttribute('data-name','Panel '+labels[index]+' label');
      for(const old of group.querySelectorAll(':scope > text[data-panel-label]'))old.remove();
      group.append(label);label.setAttribute('transform',C.matrixString(C.inverse(S.relativeMatrix(group,art))));groups.push(group);
    });
  });
  setSelection(groups);toast('Panel labels added. They remain editable and move with each panel.');
}
async function arrangePanels(){
  if(selection.length<2){toast('Select at least two panels to arrange.');return;}
  const unit=readDocument().unit,gap=unit==='mm'?3:unit==='in'?.125:8;
  const result=await showDialog('Arrange panels',`<div class="dialog-fields"><p>Arrange ${selection.length} selected panels into equal cells. Each panel keeps its size.</p><div class="field-row"><label>Columns<input name="columns" type="number" min="1" max="${selection.length}" value="${Math.min(2,selection.length)}" step="1" required></label><label>Units<select name="unit">${[['mm','mm'],['pt','pt'],['in','in']].map(([value,label])=>`<option value="${value}" ${unit===value?'selected':''}>${label}</option>`).join('')}</select></label></div><div class="field-row"><label>Horizontal gap<input name="gapX" type="number" min="0" value="${gap}" step="any" required></label><label>Vertical gap<input name="gapY" type="number" min="0" value="${gap}" step="any" required></label></div><label>Order<select name="order"><option value="reading">Reading order · rows from left to right</option><option value="selection">Selection order</option></select></label><label>Align within cells<select name="alignment"><option value="left">Top-left</option><option value="center">Center</option></select></label></div>`,'Arrange');
  if(!result)return;
  const panels=orderedPanels(result.order),offsets=gridOffsets(panels.map(panel=>panel.box),+result.columns,C.toPoints(+result.gapX,result.unit),C.toPoints(+result.gapY,result.unit),result.alignment==='center');
  history.run('Arrange panel grid',()=>panels.forEach(({el},index)=>S.applyWorldMatrix(moveTarget(el),C.translate(offsets[index].x,offsets[index].y),art)));
  fit(selectionBox());toast('Panels arranged with '+result.gapX+' '+result.unit+' horizontal and '+result.gapY+' '+result.unit+' vertical cell gaps.');
}
function groupSelection(clip=false){
  if(selection.length<2){toast(clip?'Select a top shape and at least one object to clip.':'Select at least two objects to group.');return;}
  // Preserve document order, including imported nested transforms.
  const selected=S.objects(art,true).filter(el=>selection.includes(el));
  const matrices=selected.map(el=>S.relativeMatrix(el,art));
  const group=S.svgElement('g',{'data-object-id':S.uid(),'data-user-group':'true','data-name':clip?'Clipped figure':'Group'});
  history.run(clip?'Create clipping mask':'Group objects',()=>{
    art.append(group);
    selected.forEach((el,i)=>{group.append(el);el.setAttribute('transform',C.matrixString(matrices[i]));});
    if(clip){
      const top=selected.at(-1);const id='clip_'+S.uid(),defs=S.svgElement('defs'),path=S.svgElement('clipPath',{id,clipPathUnits:'userSpaceOnUse'});
      top.setAttribute('data-clip-source','true');path.append(top);defs.append(path);group.prepend(defs);group.setAttribute('clip-path',`url(#${id})`);group.setAttribute('data-clip-id',id);
    }
  });setSelection([group]);
}
function ungroupSelection(release=false){
  const targets=selection.filter(el=>el.localName==='g'&&el.hasAttribute('data-user-group'));if(!targets.length){toast('Select an Gourgen group first.');return;}
  const selected=[];
  history.run(release?'Release clipping mask':'Ungroup objects',()=>{
    for(const group of targets){
      const clipSource=release?group.querySelector('[data-clip-source]'):null;
      const children=[...group.children].filter(el=>el.localName!=='defs');
      const matrices=children.map(el=>S.relativeMatrix(el,art));
      if(group.hasAttribute('clip-path')&&!release){toast('Release the clipping mask before ungrouping.');continue;}
      if(clipSource){const clone=clipSource.cloneNode(true);clone.removeAttribute('data-clip-source');clone.setAttribute('data-object-id',S.uid());group.append(clone);children.push(clone);matrices.push(S.relativeMatrix(clone,art));}
      const definitions=[...group.children].filter(el=>el.localName==='defs');
      for(const def of definitions){if(release){const cl=def.querySelector('[id="'+CSS.escape(group.getAttribute('data-clip-id')||'')+'"]');cl?.remove();}art.prepend(def);}
      children.forEach((el,i)=>{art.insertBefore(el,group);el.setAttribute('transform',C.matrixString(matrices[i]));selected.push(el);});group.remove();
    }
  });setSelection(selected);
}
function copySelection(){
  if(!selection.length)return null;
  const ids=new Set(selection.map(element=>element.getAttribute('data-object-id')));
  const root=selectionArtwork(art,{ids,outside:new Set()},{clipboard:true});
  root.removeAttribute('id');
  clipboard={svg:new XMLSerializer().serializeToString(root),fonts:[...fonts],ids};
  toast(`Copied ${selection.length} elements.`);
  return clipboard;
}
async function pasteSelection(duplicate=false){
  const contents=duplicate?copySelection():clipboard;
  if(!contents){if(!duplicate)toast('Copy some Gourgen objects first.');return;}
  const root=S.sanitizeSVG(contents.svg),assets=contents.fonts.map(font=>({...font}));
  const pasted=S.objects(root,true).filter(element=>contents.ids.has(element.getAttribute('data-object-id')));
  prefixIds(root,S.uid());
  if(assets.some(asset=>fonts.some(existing=>existing.name===asset.name&&!sameFontAsset(existing,asset))))await namespaceFigureFonts(root,assets);
  await addFontAssets(assets);
  history.run(duplicate?'Duplicate objects':'Paste objects',()=>{
    for(const child of [...root.children]){
      art.append(child);
      if(child.localName!=='defs')S.applyWorldMatrix(child,C.translate(18,18),art);
    }
  });updateFonts();setSelection(pasted);
}
function removeSelection(){if(!selection.length)return;history.run('Delete objects',()=>selection.forEach(el=>el.remove()));setSelection([]);}
function makeText(x,y,content='Your text',size=24,width=300){
  const text=S.svgElement('text',{x,y,'font-family':'Arial','font-size':size,fill:'#202631','data-object-id':S.uid(),'data-wrap-width':width,'data-source-text':content});setTextContent(text,content,width,1.25);return text;
}
function paintTextRuns(runs,defaultFamily){
  return runs.flatMap(run=>{
    const family=(run.fontFamily||defaultFamily).split(',')[0].trim().replace(/^['"]|['"]$/g,'');
    const coverage=fontCoverage.get(family);
    if(!coverage)return [run];
    const parts=[];
    for(const character of run.text){
      const fontFamily=character==='\n'||coverage.has(character.codePointAt(0))?run.fontFamily:'Arial';
      if(parts.length&&parts.at(-1).fontFamily===fontFamily)parts.at(-1).text+=character;
      else parts.push({...run,fontFamily,text:character});
    }
    return parts;
  });
}
function measureRuns(runs,style,size,context){
  return runs.reduce((width,run)=>{
    const weight=run.bold===undefined?run.fontWeight||style.fontWeight||'400':run.bold?'700':'400',slant=run.italic===undefined?style.fontStyle||'normal':run.italic?'italic':'normal';
    const fontSize=(run.fontSize??size)*(run.script? .7 : 1);
    context.font=slant+' '+weight+' '+fontSize+'px '+(run.fontFamily||style.fontFamily||'Arial');
    return width+context.measureText(run.text).width;
  },0);
}
function appendRuns(parent,runs,size,position=null,measure=null){
  let x=position?.x||0;
  for(const run of runs){
    const attrs={},fontSize=run.fontSize??size;
    if(run.bold!==undefined)attrs['font-weight']=run.bold?'700':'400';else if(run.fontWeight)attrs['font-weight']=run.fontWeight;
    if(run.italic!==undefined)attrs['font-style']=run.italic?'italic':'normal';
    if(run.fill)attrs.fill=run.fill;
    if(run.fontFamily)attrs['font-family']=run.fontFamily;
    if(run.fontSize!==undefined||run.script)attrs['font-size']=fontSize*(run.script? .7 : 1);
    if(position){attrs.x=x;attrs.y=position.y+(run.script==='super'?-.35*fontSize:run.script==='sub'?.2*fontSize:run.script===null?0:run.baseline||0);attrs['text-anchor']='start';}
    else if(run.script)attrs['baseline-shift']=run.script;
    const span=S.svgElement('tspan',attrs);span.textContent=run.text;parent.append(span);if(measure)x+=measure([run]);
  }
}
function contentRuns(el,content){
  try{const runs=JSON.parse(el.getAttribute('data-text-runs')||'null');if(Array.isArray(runs)&&runs.every(run=>typeof run.text==='string')&&plainRuns(runs)===content)return runs.map(run=>({text:run.text,...runStyle(run)}));}catch{}
  if(!el.hasAttribute('data-source-text')&&el.isConnected){
    const spans=[...el.querySelectorAll(':scope > tspan, :scope > textPath > tspan')];
    if(spans.length){
      const base=getComputedStyle(el),separator=spans.every(span=>span.getAttribute('y')===spans[0].getAttribute('y'))?'':'\n';
      const runs=[];
      for(const span of spans){
        if(runs.length&&separator)runs.push({text:separator});
        const style=getComputedStyle(span),run={text:S.textForEditing(el,span.textContent)};
        if(style.fontFamily!==base.fontFamily)run.fontFamily=style.fontFamily;
        if(style.fontSize!==base.fontSize)run.fontSize=parseFloat(style.fontSize);
        if(style.fontWeight!==base.fontWeight)run.bold=+style.fontWeight>=600;
        if(style.fontStyle!==base.fontStyle)run.italic=style.fontStyle==='italic';
        runs.push(run);
      }
      if(plainRuns(runs)===content)return runs;
    }
  }
  return styledRuns(content);
}
function setTextContent(el,content,wrapWidth=0,lineHeight=1.25,suppliedRuns=null){
  if(el.hasAttribute('data-object-text'))O.refreshTextColor(el,art);
  const importedPath=!el.hasAttribute('data-object-text')&&el.querySelector(':scope > textPath');
  const first=el.querySelector('tspan');let origin;
  try{origin=JSON.parse(el.getAttribute('data-text-origin')||'null');}catch{}
  if(!origin)origin={x:parseFloat(first?.getAttribute('x')||el.getAttribute('x')||0),y:parseFloat(first?.getAttribute('y')||el.getAttribute('y')||0)};
  const style=getComputedStyle(el),size=parseFloat(style.fontSize)||+el.getAttribute('font-size')||24;
  const family=style.fontFamily||el.getAttribute('font-family')||'Arial';
  const context=document.createElement('canvas').getContext('2d'),sourceRuns=suppliedRuns||contentRuns(el,content);
  const runs=paintTextRuns(sourceRuns,family);
  const measure=parts=>measureRuns(parts,{fontFamily:family,fontWeight:style.fontWeight,fontStyle:style.fontStyle},size,context);
  if(suppliedRuns)el.setAttribute('data-text-runs',JSON.stringify(suppliedRuns));
  el.setAttribute('xml:space','preserve');
  el.style.whiteSpace='pre';
  el.removeAttribute('data-text-lines');
  el.setAttribute('data-source-text',content);el.setAttribute('data-wrap-width',wrapWidth);el.setAttribute('data-line-height',lineHeight);el.setAttribute('data-text-origin',JSON.stringify(origin));
  el.removeAttribute('x');el.removeAttribute('y');el.removeAttribute('textLength');el.removeAttribute('lengthAdjust');
  if(importedPath){
    const baseline=importedPath.cloneNode(false);appendRuns(baseline,runs.map(run=>({...run,text:run.text.replace(/\n/g,' ')})),size);
    el.replaceChildren(baseline);el.removeAttribute('data-text-overflow');return;
  }
  if(el.getAttribute('data-object-text')==='path'){
    const path=O.pathTextContainer(el,art);if(!path)return;
    const pathRuns=runs.map(run=>({...run,text:run.text.replace(/\n/g,' ')}));
    appendRuns(path.node,pathRuns,size);
    const anchor=style.textAnchor||'start',available=path.length*(anchor==='middle'?2*Math.min(path.start/100,1-path.start/100):anchor==='end'?path.start/100:1-path.start/100);
    el.toggleAttribute('data-text-overflow',measure(pathRuns)>available+.01);return;
  }
  el.removeAttribute('dy');
  const lineSize=parts=>parts.length?parts.reduce((largest,run)=>Math.max(largest,run.fontSize??size),0):size;
  const layout={measure,align:style.textAnchor||'start',lineSize};
  let result;
  if(el.getAttribute('data-object-text')==='area'){
    const area=O.areaTextSlots(el,art);if(!area)return;
    result=flowAreaText(runs,area,{...layout,lineHeight,centered:el.getAttribute(verticalAlignmentAttribute)==='center'});
  }else{
    const slot=(_row,localSize,previous)=>{
      const top=previous?previous.top+previous.size*lineHeight:origin.y-localSize*.8;
      return {x:origin.x,y:top+localSize*.8,width:wrapWidth>0?wrapWidth:Infinity,top,size:localSize};
    };
    result=flowText(runs,{...layout,slot});
  }
  el.replaceChildren();for(const line of result.lines)appendRuns(el,line.runs,size,line,measure);
  el.setAttribute('data-text-lines',JSON.stringify(result.lines.map(({x,y,start,end})=>({x,y,start,end}))));
  el.toggleAttribute('data-text-overflow',result.overflow>0);
}
function refreshObjectTexts(){
  for(const text of art.querySelectorAll('text[data-object-text]'))setTextContent(text,text.getAttribute('data-source-text')||'',+text.getAttribute('data-wrap-width')||0,+text.getAttribute('data-line-height')||1.25);
}
function textSource(el){
  const saved=el.getAttribute('data-source-text');if(saved!==null)return S.textForEditing(el,saved);
  const spans=[...el.querySelectorAll(':scope > tspan')];
  return spans.length?spans.map(span=>S.textForEditing(el,span.textContent)).join(spans.every(span=>span.getAttribute('y')===spans[0].getAttribute('y'))?'':'\n'):S.textForEditing(el);
}
async function reflowSelectedText(){
  const selected=[...selection], base=selected[0], frame=positionedFrame(selected,art);
  if(!frame){toast('Select text runs with the same writing direction.');return;}
  const scale=S.effectiveAppearance(base,art).scaleX||1,unit=readDocument().unit;
  const width=Number(C.fromPoints(frame.width*scale,unit).toFixed(4));
  const fields=await showDialog('Reflow text',`<div class="dialog-fields"><label>Wrap width · ${unit}<input name="width" type="number" value="${width}" min="0.0001" step="any" required></label></div>`,'Reflow');
  if(!fields)return;
  const text=base.cloneNode(false),content=plainRuns(frame.runs);
  history.run('Reflow text',()=>{
    base.before(text);
    selected.forEach(element=>element.remove());
    text.setAttribute('data-text-origin',JSON.stringify(frame.origin));
    text.setAttribute('text-anchor','start');
    text.removeAttribute('data-text-alternatives');
    setTextContent(text,content,C.toPoints(+fields.width,unit)/scale,frame.spacing,frame.runs);
  });
  setSelection([text]);
  status('Text reflows inside its wrap width.');
}
const textEditAttributes=[verticalAlignmentAttribute,'data-object-text','data-text-padding','data-path-start','data-path-baseline',
  'data-auto-text-color','text-anchor','fill','stroke','stroke-width','stroke-dasharray','stroke-linecap','stroke-linejoin',
  'data-fixed-stroke','vector-effect','opacity','style'];
function readTextLayout(previous={width:0,spacing:1.25}){
  const width=$('#text-wrap-width').valueAsNumber,spacing=$('#text-live-spacing').valueAsNumber;
  return {width:Number.isFinite(width)&&width>=0?width:previous.width,
    spacing:Number.isFinite(spacing)?C.clamp(spacing,.5,5):previous.spacing};
}
function textSnapshot(){
  const input=$('#text-editor');
  return {
    plain:textEdit.plain,runs:textEdit.runs,typingStyle:textEdit.typingStyle,layout:textEdit.layout,
    attributes:textEditAttributes.map(name=>textEdit.preview.getAttribute(name)),modified:textEdit.modified,
    start:input.selectionStart,end:input.selectionEnd,direction:input.selectionDirection,
  };
}
function restoreTextSnapshot(snapshot){
  if(!textEdit)return;
  const {plain,runs,typingStyle,layout}=snapshot;
  Object.assign(textEdit,{plain,runs,typingStyle,layout,beforeInput:null});
  $('#text-wrap-width').value=layout.width;
  $('#text-live-spacing').value=layout.spacing;
  const input=$('#text-editor');input.value=snapshot.plain;input.setSelectionRange(snapshot.start,snapshot.end,snapshot.direction);
  if(snapshot.modified){
    for(const [index,name] of textEditAttributes.entries()){
      const value=snapshot.attributes[index];
      if(value===null)textEdit.preview.removeAttribute(name);else textEdit.preview.setAttribute(name,value);
    }
    refreshTextPreview(false);renderSelection();
  }else{
    const preview=textEdit.original.cloneNode(true);
    textEdit.preview.replaceWith(preview);
    Object.assign(textEdit,{preview,modified:false,geometry:null});
    selection=[preview];dirty=textEdit.dirtyBefore;sampleCache=null;drawingGuideIndex=null;
    reindex();updateDocumentUI();renderSelection();renderList();renderPalette();scheduleRecovery();
  }
  updateTextLayoutFields(textEdit.preview);
  input.focus({preventScroll:true});
}
function recordTextChange(before){
  const after=textSnapshot();
  const state=snapshot=>JSON.stringify([snapshot.plain,snapshot.runs,snapshot.typingStyle,snapshot.layout,snapshot.attributes]);
  if(!before||state(before)===state(after))return;
  textEdit.history.push({label:'Edit text',undo:()=>restoreTextSnapshot(before),redo:()=>restoreTextSnapshot(after)});
}
function undoTextEdit(redo=false){if(!textEdit)return;redo?textEdit.history.redo():textEdit.history.undo();}
function refreshTextPreview(record=true){
  if(!textEdit)return;
  const before=textEdit.beforeInput||textSnapshot();textEdit.beforeInput=null;
  const el=textEdit.preview,scale=S.effectiveAppearance(el,art).scaleX||1;
  const {width,spacing}=textEdit.layout=readTextLayout(textEdit.layout);
  const value=$('#text-editor').value;
  if(value!==textEdit.plain){textEdit.runs=replaceRunText(textEdit.runs,textEdit.plain,value,textEdit.typingStyle);textEdit.plain=value;}
  if(textEdit.frame){
    el.setAttribute('data-text-origin',JSON.stringify(textEdit.frame.origin));
    if(textEdit.frame.multiline)el.setAttribute('text-anchor','start');
  }
  setTextContent(el,value,width/scale,spacing,textEdit.runs);textEdit.geometry=null;textEdit.modified=true;dirty=true;sampleCache=null;
  updateDocumentUI();renderSelection(true);
  const id=el.getAttribute('data-object-id'),row=$('#object-list').querySelector('[data-object-id="'+CSS.escape(id)+'"]'),label=S.objectLabel(el);
  if(row){const button=row.querySelector('.object-select');button.lastElementChild.textContent=label;button.title=label;button.setAttribute('aria-label','Select '+label);}
  if(document.activeElement!==$('#object-name'))$('#object-name').value=label;
  drawingGuideIndex=null;scheduleRecovery();
  if(record!==false)recordTextChange(before);
}
function finishTextEditing(apply=true){
  if(!textEdit)return;
  const session=textEdit;textEdit=null;$('#live-text-panel').hidden=true;drawingGuideIndex=null;
  session.preview.replaceWith(session.original);
  if(apply&&session.modified){
    selection=[session.preview];history.run('Edit text',()=>session.original.replaceWith(session.preview));
  }else{selection=[session.original];dirty=session.dirtyBefore;reindex();updateDocumentUI();renderSelection();renderList();renderPalette();if(session.modified)scheduleRecovery();}
  host.focus();
  host.style.cursor=toolCursor();
}
function renderTextCursor(){
  const layer=$('#text-edit-overlay');if(!layer)return;
  if(!textEdit){layer.replaceChildren();return;}
  textEdit.geometry||=T.textGeometry(textEdit.preview,textEdit.plain,art);
  T.renderCursor(layer,textEdit.preview,textEdit.geometry,$('#text-editor'),art);
  updateTextFormatButtons();
}
function setTextRange(anchor,position){
  const input=$('#text-editor');textEdit.typingStyle=null;input.setSelectionRange(Math.min(anchor,position),Math.max(anchor,position),position<anchor?'backward':'forward');renderTextCursor();
}
function placeTextCursor(event){
  const input=$('#text-editor');input.focus({preventScroll:true});
  if(!event||!textEdit){renderTextCursor();return input.selectionStart;}
  textEdit.geometry||=T.textGeometry(textEdit.preview,textEdit.plain,art);
  const index=T.indexAtClient(textEdit.preview,textEdit.geometry,event.clientX,event.clientY);
  if(event.type==='dblclick'){
    const value=input.value,word=char=>!!char&&/[\p{L}\p{N}_]/u.test(char);let start=index,end=index;
    if(!word(value[index])&&word(value[index-1]))start--;
    while(start>0&&word(value[start-1]))start--;while(end<value.length&&word(value[end]))end++;
    if(end===start)end=Math.min(value.length,start+1);setTextRange(start,end);return start;
  }
  const anchor=event.shiftKey?(input.selectionDirection==='backward'?input.selectionEnd:input.selectionStart):index;setTextRange(anchor,index);return anchor;
}
function beginTextSelection(event){
  const anchor=placeTextCursor(event);gesture={kind:'text-select',anchor};host.setPointerCapture(event.pointerId);
}
function updateTextLayoutFields(text){
  const mode=text.getAttribute('data-object-text')||(text.querySelector('textPath')?'path':null);
  $('#text-wrap-width').parentElement.hidden=!!mode;
  $('#text-live-spacing').parentElement.hidden=mode==='path';
}
async function editText(event=null){
  if(selection.length===1&&selection[0].localName!=='text'){const attached=O.attachedText(selection[0]);if(attached)setSelection([attached]);}
  if(selection.length!==1||selection[0].localName!=='text'){toast('Select one text element to edit.');return;}
  if(textEdit?.preview===selection[0]){placeTextCursor(event);return;}
  if(textEdit)finishTextEditing(true);
  clearHover();host.style.cursor='text';
  const original=selection[0],preview=original.cloneNode(true),appearance=S.effectiveAppearance(original,art);
  const frame=positionedText(original)?positionedFrame([original],art):null;
  const runs=frame?.runs||contentRuns(original,textSource(original)),plain=plainRuns(runs);
  original.replaceWith(preview);textEdit={original,preview,frame,dirtyBefore:dirty,modified:false,runs,plain,typingStyle:null,history:new C.CommandHistory(100),geometry:null};selection=[preview];
  $('#live-text-panel').hidden=false;$('#text-editor').value=plain;
  const width=frame?.multiline?frame.width:+original.getAttribute('data-wrap-width')||0;
  $('#text-wrap-width').value=round(width*(appearance.scaleX||1));
  $('#text-live-spacing').value=frame?Number(frame.spacing.toFixed(3)):original.getAttribute('data-line-height')||1.25;
  textEdit.layout=readTextLayout();updateTextLayoutFields(original);
  reindex();renderSelection();renderList();renderPalette();$('.inspector').scrollTop=0;
  $('#text-editor').focus({preventScroll:true});if(plain==='Your text')$('#text-editor').select();else $('#text-editor').setSelectionRange(plain.length,plain.length);
  placeTextCursor(event);status('Editing text · Click to place the caret; drag to select.');
}
$('#text-editor').oninput=refreshTextPreview;
$('#text-editor').onbeforeinput=event=>{if(!textEdit)return;if(['historyUndo','historyRedo'].includes(event.inputType)){event.preventDefault();undoTextEdit(event.inputType==='historyRedo');}else textEdit.beforeInput=textSnapshot();};
$('#text-editor').onselect=renderTextCursor;$('#text-editor').onkeyup=renderTextCursor;
for(const field of [$('#text-wrap-width'),$('#text-live-spacing')])field.oninput=()=>{
  if(Number.isFinite(field.valueAsNumber))refreshTextPreview();
};
$('#text-done').onclick=()=>finishTextEditing(true);$('#text-cancel').onclick=()=>finishTextEditing(false);
$('#text-editor').onkeydown=event=>{
  if(event.key==='Escape'){event.preventDefault();finishTextEditing(false);}
  else if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'){event.preventDefault();undoTextEdit(event.shiftKey);}
  else if((event.metaKey||event.ctrlKey)&&event.key==='Enter'){event.preventDefault();finishTextEditing(true);}
  else if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){event.preventDefault();finishTextEditing(true);runCommand('save');}
  else if((event.metaKey||event.ctrlKey)&&['b','i'].includes(event.key.toLowerCase())){event.preventDefault();commands[event.key.toLowerCase()==='b'?'bold':'italic']();}
  else if(['ArrowUp','ArrowDown'].includes(event.key)&&!event.metaKey&&!event.ctrlKey&&!textEdit.preview.querySelector('textPath')){
    event.preventDefault();textEdit.geometry||=T.textGeometry(textEdit.preview,textEdit.plain,art);
    const input=$('#text-editor'),focus=input.selectionDirection==='backward'?input.selectionStart:input.selectionEnd,current=T.caretAt(textEdit.geometry,focus);
    const direction=event.key==='ArrowUp'?-1:1;
    let rows=[];
    try{const saved=JSON.parse(textEdit.preview.getAttribute('data-text-lines')||'[]');if(Array.isArray(saved))rows=saved;}catch{}
    const line=rows.findIndex(row=>focus>=row.start&&focus<=row.end);
    const y=rows[line+direction]?.y??current.point.y+direction*textEdit.geometry.size*(+textEdit.preview.getAttribute('data-line-height')||1.25);
    const next=T.indexAtPoint(textEdit.geometry,{x:current.point.x,y});
    setTextRange(event.shiftKey?(input.selectionDirection==='backward'?input.selectionEnd:input.selectionStart):next,next);
  }
  else if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key))textEdit.typingStyle=null;
};
const textFormats={bold:['bold',true],italic:['italic',true],superscript:['script','super'],subscript:['script','sub']};
function textFormatState(el,runs,start,end,typingStyle=null){
  const style=getComputedStyle(el),base={
    bold:+style.fontWeight>=600,italic:style.fontStyle==='italic',
    script:['super','sub'].includes(el.getAttribute('baseline-shift'))?el.getAttribute('baseline-shift'):null,
    fontFamily:style.fontFamily,fontSize:parseFloat(style.fontSize),
  };
  return stylesInRange(runs,start,end).map(run=>({...base,...run,...(start===end?typingStyle:null)}));
}
function updateTextFormatButtons(){
  if(!textEdit)return;const input=$('#text-editor'),styles=textFormatState(textEdit.preview,textEdit.runs,input.selectionStart,input.selectionEnd,textEdit.typingStyle);
  for(const [command,[key,value]]of Object.entries(textFormats))for(const button of $$('[data-command="'+command+'"]')){const count=styles.filter(style=>style[key]===value).length;button.setAttribute('aria-pressed',count===styles.length?'true':count?'mixed':'false');}
  const family=$('[data-prop="font-family"]'),size=$('[data-prop="font-size"]');
  if(document.activeElement!==family){
    const names=styles.map(style=>C.fontDisplayName(style.fontFamily));
    family.value=names.every(name=>name===names[0])?names[0]:'';
  }
  if(document.activeElement!==size){
    const matrix=S.relativeMatrix(textEdit.preview,art),scale=Math.hypot(matrix[2],matrix[3])||1;
    const sizes=styles.map(style=>round(style.fontSize*scale));
    size.value=sizes.every(value=>value===sizes[0])?sizes[0]:'';
    size.placeholder='Mixed';
  }
}
function applyLiveTextStyle(patch){
  const input=$('#text-editor'),before=textSnapshot();
  const {start,end,direction}=before;
  if(start===end)textEdit.typingStyle={...textEdit.typingStyle,...patch};
  else{
    textEdit.runs=formatRunRange(textEdit.runs,start,end,patch);
    textEdit.typingStyle=null;
    refreshTextPreview(false);
  }
  input.focus({preventScroll:true});input.setSelectionRange(start,end,direction);
  renderTextCursor();recordTextChange(before);
}
function formatText(command){
  const [key,value]=textFormats[command];
  if(textEdit){
    const input=$('#text-editor'),start=input.selectionStart,end=input.selectionEnd;
    const active=textFormatState(textEdit.preview,textEdit.runs,start,end,textEdit.typingStyle).every(style=>style[key]===value),patch={[key]:active?(key==='script'?null:false):value};
    applyLiveTextStyle(patch);return;
  }
  const texts=[...new Set(selection.map(el=>O.attachedText(el)).filter(Boolean))];if(!texts.length)return;
  history.run('Format text',()=>{for(const text of texts){const source=textSource(text),runs=contentRuns(text,source),plain=plainRuns(runs),active=textFormatState(text,runs,0,plain.length).every(style=>style[key]===value),next=formatRunRange(runs,0,plain.length,{[key]:active?(key==='script'?null:false):value});setTextContent(text,plain,+text.getAttribute('data-wrap-width')||0,+text.getAttribute('data-line-height')||1.25,next);}});
}
document.addEventListener('pointerdown',event=>{if(textEdit&&event.target.closest('.format-button[data-command]'))event.preventDefault();});
for(const button of $$('[data-text-symbol]'))button.onclick=()=>{
  const input=$('#text-editor');input.setRangeText(button.dataset.textSymbol,input.selectionStart,input.selectionEnd,'end');refreshTextPreview();input.focus();
};
function updateObjectText(attribute,value){
  const text=selection.length===1?O.attachedText(selection[0]):null;
  const mode=text?.getAttribute('data-object-text'),vertical=attribute===verticalAlignmentAttribute;
  if(!mode||(vertical&&mode!=='area'))return;
  const update=()=>{text.setAttribute(attribute,value);if(attribute==='data-object-text'&&value==='path'){text.setAttribute('text-anchor','middle');text.removeAttribute('data-path-start');}};
  if(textEdit?.preview===text){
    const before=textSnapshot();
    update();refreshTextPreview(false);recordTextChange(before);renderObjectTextAlignment();
    updateTextLayoutFields(text);
  }else history.run(vertical?'Align text vertically':'Change object text layout',update);
  if(vertical)(textEdit?$('#text-editor'):host).focus({preventScroll:true});
}
$('#object-text-mode').onchange=event=>updateObjectText('data-object-text',event.target.value);
$('#text-vertical-align').onchange=event=>updateObjectText(verticalAlignmentAttribute,event.target.value);
$('#text-padding').onchange=event=>updateObjectText('data-text-padding',Math.max(0,+event.target.value||0)/(S.effectiveAppearance(selection[0],art).scaleY||1));
$('#path-text-start').onchange=event=>updateObjectText('data-path-start',C.clamp(+event.target.value||0,0,100));
$('#path-text-baseline').onchange=event=>updateObjectText('data-path-baseline',(+event.target.value||0)/(S.effectiveAppearance(selection[0],art).scaleY||1));
function renderPageResize(){
  if(!pageResize)return;
  const {frame,settings}=pageResize, size=9/camera.zoom;
  const {x,y,width,height}=frame;
  pageResizeLayer.replaceChildren(S.svgElement('rect',{...frame,class:'page-resize-frame'}));
  for(const [handle,px,py] of [['nw',x,y],['ne',x+width,y],['sw',x,y+height],['se',x+width,y+height]]){
    pageResizeLayer.append(S.svgElement('rect',{
      x:px-size/2,y:py-size/2,width:size,height:size,class:'page-resize-handle',
      'data-page-handle':handle,cursor:handle+'-resize',
    }));
  }
  const unit=settings.unit;
  $('#page-resize-size').textContent=`${round(C.fromPoints(width,unit))} × ${round(C.fromPoints(height,unit))} ${unit}`;
}
function beginPageResize(frame,settings){
  if(polyline)finishPolyline();
  pageResize={frame,settings,camera:{...camera},selection:[...selection],hint:$('#tool-hint').textContent};
  setSelection([]);clearHover();clearDrawingGuides();
  $('#tool-hint').textContent='Drag an artboard corner. Hold Shift to keep its proportions.';
  $('#arrow-options').hidden=true;$('#brush-options').hidden=true;
  $('#view-actions').hidden=true;$('#page-resize-actions').hidden=false;
  host.style.cursor=toolCursor();host.focus({preventScroll:true});
  fit(frame);
}
function finishPageResize(apply){
  if(!pageResize)return;
  const preview=pageResize;pageResize=null;
  if(gesture?.kind==='page-resize')gesture=null;
  pageResizeLayer.replaceChildren();
  $('#view-actions').hidden=false;$('#page-resize-actions').hidden=true;
  $('#tool-hint').textContent=preview.hint;
  $('#arrow-options').hidden=currentTool!=='arrow';$('#brush-options').hidden=currentTool!=='pencil';
  if(apply){
    applyPageSetup(preview.frame,preview.settings,'Resize artboard');
    camera.x-=preview.frame.x;camera.y-=preview.frame.y;
    status('Artboard resized');
  }else camera=preview.camera;
  updateCamera();setSelection(preview.selection.filter(el=>art.contains(el)));
  host.style.cursor=toolCursor();host.focus({preventScroll:true});
}
$('#page-resize-apply').onclick=()=>finishPageResize(true);
$('#page-resize-cancel').onclick=()=>finishPageResize(false);
function applyPageSetup(frame,settings,label='Page setup'){
  const {x,y,width,height}=frame,d=readDocument();
  const background=art.querySelector('[data-page-background]');
  const resized=x!==0||y!==0||width!==d.width||height!==d.height;
  history.run(label,()=>{
    if(x||y){
      for(const el of art.children){
        if(el===background||['defs','style','title','desc','metadata'].includes(el.localName))continue;
        const transform=el.getAttribute('transform')||'';
        el.setAttribute('transform',`translate(${-x} ${-y}) ${transform}`.trim());
      }
      if(guides.x.length||guides.y.length)art.setAttribute('data-guides',JSON.stringify({
        x:guides.x.map(value=>value-x),y:guides.y.map(value=>value-y),
      }));
    }
    if(resized){
      art.setAttribute('viewBox',`0 0 ${width} ${height}`);
      art.setAttribute('width',width);art.setAttribute('height',height);
      background.setAttribute('width',width);background.setAttribute('height',height);
    }
    if(settings.name!==d.name)art.setAttribute('data-name',settings.name);
    if(settings.unit!==d.unit)art.setAttribute('data-unit',settings.unit);
    if(settings.profile!==d.profile)art.setAttribute('data-profile',settings.profile);
    if(settings.background!==C.colorKey(getComputedStyle(background).fill))background.setAttribute('fill',settings.background);
  });
  return resized;
}
async function newDocument(edit=false){
  if(!edit&&!await confirmReplace())return;
  const d=readDocument(),initialPreset=PAGE_PRESETS[0],sizeFields=['width','height'];
  const background=art.querySelector('[data-page-background]');
  const pageColor=background?C.colorKey(getComputedStyle(background).fill):'#ffffff';
  const initialColor=/^#[0-9a-f]{6}$/.test(pageColor)?pageColor:'#ffffff';
  const initialSize=edit
    ?{width:+art.getAttribute('width'),height:+art.getAttribute('height')}
    :presetPoints(initialPreset);
  let dimensions={...initialSize},resizeOnCanvas=false;
  const result=await showDialog(edit?'Page setup':'New poster or figure',`
    <div class="dialog-fields">
      <label>Document name<input name="name" value="${edit?esc(d.name):'Untitled poster'}" required></label>
      <label>Page size preset<select name="preset">
        <option value="custom">Custom size</option>
        ${PAGE_PRESETS.map(preset=>`<option value="${preset.id}">${preset.name}</option>`).join('')}
      </select></label>
      <div class="field-row">
        <label>Width<input name="width" type="number" min=".01" step="any" required></label>
        <label>Height<input name="height" type="number" min=".01" step="any" required></label>
        <label>Units<select name="unit"><option value="in">Inches</option><option value="mm">Millimeters</option><option value="pt">Points</option></select></label>
      </div>
      <div class="field-row">
        <label>Defaults for new artwork and exports<select name="profile" aria-describedby="page-defaults-preview">
          <option value="poster">Poster</option><option value="journal">Journal figure</option>
        </select></label>
        <label>Page background<input name="background" type="color" value="${initialColor}"></label>
      </div>
      <p id="page-defaults-preview" aria-live="polite"></p>
      ${edit?'<button id="resize-page-on-canvas" class="button" type="button">Resize on canvas…</button>':''}
    </div>`,edit?'Apply':'Create document',content=>{
    const form=content.closest('form'),fields=form.elements;
    const resizeButton=content.querySelector('#resize-page-on-canvas');
    if(resizeButton)resizeButton.onclick=()=>{
      if(!form.reportValidity())return;
      resizeOnCanvas=true;$('#dialog').close('confirm');
    };
    const preview=content.querySelector('#page-defaults-preview');
    const showDefaults=()=>{
      const width=dimensions.width>0?dimensions.width:initialSize.width;
      const {textSize,strokeWidth,rasterDpi}=editingDefaults({profile:fields.profile.value,width});
      preview.textContent=`New text ${textSize} pt · Stroke ${round(strokeWidth)} pt · Raster export ${rasterDpi} DPI`;
    };
    const showDimensions=()=>{
      for(const name of sizeFields){
        const value=C.fromPoints(dimensions[name],fields.unit.value);
        fields[name].value=Number.isFinite(value)?Number(value.toFixed(6)):'';
        fields[name].max=C.fromPoints(14400,fields.unit.value);
      }
    };
    const matchingPreset=PAGE_PRESETS.find(preset=>{
      const size=presetPoints(preset);
      return sizeFields.every(name=>Math.abs(size[name]-initialSize[name])<.000001);
    });
    fields.preset.value=matchingPreset?.id||'custom';
    fields.unit.value=edit?d.unit:initialPreset.unit;
    fields.profile.value=edit?d.profile:initialPreset.profile;
    showDimensions();
    showDefaults();
    fields.unit.onchange=showDimensions;
    fields.profile.onchange=showDefaults;
    fields.preset.onchange=()=>{
      const preset=PAGE_PRESETS.find(item=>item.id===fields.preset.value);
      if(!preset)return;
      dimensions=presetPoints(preset);
      fields.unit.value=preset.unit;
      fields.profile.value=preset.profile;
      if(!edit&&/^Untitled (poster|figure)$/.test(fields.name.value)){
        fields.name.value=preset.profile==='journal'?'Untitled figure':'Untitled poster';
      }
      showDimensions();
      showDefaults();
    };
    for(const name of sizeFields)fields[name].oninput=()=>{
      dimensions[name]=C.toPoints(fields[name].valueAsNumber,fields.unit.value);
      fields.preset.value='custom';
      showDefaults();
    };
  });
  if(!result)return;
  const {width,height}=dimensions;
  if(![width,height].every(n=>Number.isFinite(n)&&n>0&&n<=14400)){toast('Choose dimensions up to 200 inches.');return;}
  const viewBox=`0 0 ${width} ${height}`;
  if(edit){
    const frame={x:0,y:0,width,height};
    if(resizeOnCanvas){beginPageResize(frame,result);return;}
    if(applyPageSetup(frame,result))fit();
    status('Page setup updated');
  }else{
    const root=S.svgElement('svg',{viewBox,width,height,'data-unit':result.unit,'data-profile':result.profile});
    root.append(S.svgElement('rect',{width,height,fill:result.background,'data-page-background':'true'}));
    // A new page holds nothing to lose until something is drawn on it.
    await adopt(root,{name:result.name,modified:false});scheduleRecovery();
  }
}
async function editGuides(){
  const result=await showDialog('Guides and columns',`<div class="dialog-fields"><p>Enter guide positions in points, separated by commas. Guides are saved in your project and excluded from export.</p><label>Vertical guides · x positions<input name="x" value="${guides.x.join(', ')}"></label><label>Horizontal guides · y positions<input name="y" value="${guides.y.join(', ')}"></label><div class="field-row"><label>Or create columns<input name="columns" type="number" min="1" max="12" placeholder="e.g. 3"></label><label>Margin · pt<input name="margin" type="number" value="36" min="0"></label><label>Gutter · pt<input name="gutter" type="number" value="24" min="0"></label></div></div>`,'Apply guides');
  if(!result)return;
  const next={x:result.x.split(',').map(v=>+v.trim()).filter((v,i)=>result.x.trim()&&Number.isFinite(v)),y:result.y.split(',').map(v=>+v.trim()).filter(v=>result.y.trim()&&Number.isFinite(v))};
  if(+result.columns){const d=readDocument(),n=Math.round(C.clamp(+result.columns,1,12)),margin=+result.margin,gutter=+result.gutter,cw=(d.width-2*margin-gutter*(n-1))/n;next.x=[];for(let i=0;i<n;i++)next.x.push(margin+i*(cw+gutter),margin+i*(cw+gutter)+cw);next.y=[margin,d.height-margin];}
  history.run('Set guides',()=>art.setAttribute('data-guides',JSON.stringify(next)));guides=next;renderGuides();
}
async function replaceFont(){
  const result=await showDialog('Replace font',`<div class="dialog-fields"><label>Find font family<input name="from" list="font-list" required></label><label>Replace with<input name="to" list="font-list" value="Arial" required></label><p>Matches all styles and PDF subsets of the family. Replacing a PDF font reflows its text runs; inspect adjacent labels afterward.</p></div>`,'Replace throughout poster');
  if(!result)return;const matches=S.objects(art,true).filter(el=>el.localName==='text'&&S.isEditable(el)&&C.fontFamily(S.effectiveAppearance(el,art).fontFamily)===C.fontFamily(result.from));
  setSelection(matches);applyProperty('font-family',result.to);toast(`Replaced the font in ${matches.length} text elements.`);updateFonts();
}
async function cropImage(){
  if(selection.length!==1||!imageTarget(selection[0])){toast('Select one image to crop.');return;}
  const el=imageInstance(selection[0]),result=await showDialog('Crop image',`<div class="dialog-fields"><p>Trim a percentage from each edge. The original image stays embedded.</p><div class="field-row"><label>Left · %<input name="left" type="number" min="0" max="95" value="0"></label><label>Right · %<input name="right" type="number" min="0" max="95" value="0"></label></div><div class="field-row"><label>Top · %<input name="top" type="number" min="0" max="95" value="0"></label><label>Bottom · %<input name="bottom" type="number" min="0" max="95" value="0"></label></div></div>`,'Apply crop');
  if(!result)return;const l=+result.left/100,r=+result.right/100,t=+result.top/100,b=+result.bottom/100;if([l,r,t,b].some(n=>!Number.isFinite(n)||n<0)||l+r>=1||t+b>=1){toast('The crop must retain some of the image.');return;}
  const box=el.getBBox(),id='crop_'+S.uid(),defs=S.svgElement('defs'),clip=S.svgElement('clipPath',{id,clipPathUnits:'userSpaceOnUse'});clip.append(S.svgElement('rect',{x:box.x+box.width*l,y:box.y+box.height*t,width:box.width*(1-l-r),height:box.height*(1-t-b)}));defs.append(clip);
  history.run('Crop image',()=>{art.prepend(defs);el.setAttribute('clip-path',`url(#${id})`);});
}
async function preflight(){
  await busy('Checking your document…',async()=>{
    const page=readDocument(),bounds={x:0,y:0,width:page.width,height:page.height},elements=S.objects(art,true).filter(el=>!el.closest('[data-hidden="true"]'));
    const topLevel=new Set(S.objects(art,false)),families=new Set();let issues={};
    const defaults=profile=>profile==='journal'?{text:5,stroke:.25,dpi:300}:{text:14,stroke:.5,dpi:150};
    const initial=defaults(page.profile);
    setBusy(false);
    await showDialog('Check document',`<div class="dialog-fields"><div class="field-row"><label>Output profile<select name="checkProfile"><option value="poster" ${page.profile==='poster'?'selected':''}>Poster</option><option value="journal" ${page.profile==='journal'?'selected':''}>Journal figure</option></select></label><div class="preflight-size"><strong>${round(C.fromPoints(page.width,'mm'))} × ${round(C.fromPoints(page.height,'mm'))} mm</strong><small>Final page size</small></div></div><div class="field-row"><label>Minimum text · pt<input name="minText" type="number" min="0" max="500" step="any" value="${initial.text}"></label><label>Minimum stroke · pt<input name="minStroke" type="number" min="0" max="50" step="any" value="${initial.stroke}"></label><label>Minimum image DPI<input name="minDPI" type="number" min="0" max="2400" step="1" value="${initial.dpi}"></label></div><div id="preflight-results"></div><p id="preflight-font-summary" class="small-print"></p><p class="small-print">Checks use final physical size. Select a result to inspect its objects. Pasteboard objects stay in the project; exports omit them and crop artwork at the page edge.</p><p class="small-print">Thresholds are editable. Review your journal or printer’s current requirements. Exports use RGB color.</p></div>`,'Done',content=>{
      const fields=content.closest('form').elements;
      const update=()=>{
        issues={small:[],thin:[],low:[],crossing:[],pasteboard:[],fonts:[],characters:[],overflow:[]};families.clear();
        const minText=Math.max(0,+fields.minText.value||0),minStroke=Math.max(0,+fields.minStroke.value||0),minDPI=Math.max(0,+fields.minDPI.value||0);
        for(const el of elements){
          const style=getComputedStyle(el);if(style.display==='none'||style.visibility==='hidden')continue;
          const box=S.objectBounds(el,art),onPage=C.intersects(box,bounds),inside=C.contains({x:-.5,y:-.5,width:page.width+1,height:page.height+1},box);
          if(topLevel.has(el)){if(!onPage)issues.pasteboard.push(el);else if(!inside)issues.crossing.push(el);}
          if(el.localName==='g'||!onPage)continue;
          const appearance=S.effectiveAppearance(el,art);if(appearance.effectiveOpacity===0)continue;
          if(el.localName==='text'){
            const family=appearance.fontFamily.split(',')[0].trim().replace(/^(["'])(.*)\1$/,'$2');families.add(family);
            if(appearance.fontSize>0&&appearance.fontSize<minText-.001)issues.small.push(el);
            if(fontLoadFailures.includes(family))issues.fonts.push(el);
            if(el.hasAttribute('data-unencoded-text')||el.textContent.includes('\ufffd'))issues.characters.push(el);
            if(el.hasAttribute('data-text-overflow'))issues.overflow.push(el);
          }
          if(appearance.stroke!=='none'&&+style.strokeOpacity>0&&appearance.strokeWidth>0&&appearance.strokeWidth<minStroke-.001)issues.thin.push(el);
          if(imageTarget(el)&&imageResolution(el).dpi<minDPI-.1)issues.low.push(el);
        }
        const rows=[['small','Small text','Below '+minText+' pt'],['thin','Thin strokes','Below '+minStroke+' pt'],['low','Low-resolution images','Below '+minDPI+' DPI'],['overflow','Text does not fit','Enlarge the shape or reduce the font size'],['fonts','Unavailable embedded fonts','Text currently using a fallback'],['characters','Unresolved text mappings','Review imported characters'],['crossing','Crosses page edge','Export crops these objects'],['pasteboard','Pasteboard objects','Excluded from export']];
        content.querySelector('#preflight-results').innerHTML=rows.map(([key,title,detail])=>`<div class="preflight-row"><div><strong>${title}</strong><small>${detail}</small></div><span class="${issues[key].length?'has-items':''}">${issues[key].length}</span><button type="button" class="button" data-issue="${key}" aria-label="Select ${title.toLowerCase()} (${issues[key].length})" ${issues[key].length?'':'disabled'}>Select</button></div>`).join('');
        content.querySelector('#preflight-font-summary').textContent=families.size+' font faces referenced. '+(importedInfo?.warnings?.length?importedInfo.warnings.length+' import notes are retained in the project.':'');
      };
      fields.checkProfile.onchange=()=>{const next=defaults(fields.checkProfile.value);fields.minText.value=next.text;fields.minStroke.value=next.stroke;fields.minDPI.value=next.dpi;update();};
      for(const key of ['minText','minStroke','minDPI'])fields[key].oninput=update;
      content.onclick=event=>{
        const button=event.target.closest('[data-issue]');if(!button)return;
        const matches=issues[button.dataset.issue].filter(S.isEditable);
        if(!matches.length){toast('These objects are locked. Unlock them before selecting.');return;}
        $('#dialog').close('selected');deep=true;$('#deep-toggle').classList.add('active');$('#object-search').value='';reindex();tool('select');setSelection(matches);fit(selectionBox());
        toast(matches.length+' objects selected for review.');
      };
      update();
    });
  });
}
async function about(){await showDialog('About Gourgen',`<div class="dialog-fields"><p><strong>Gourgen</strong> brings scientific posters and research figures into an editable workspace on your Mac.</p><p>Work with vector artwork, on-canvas text, panel layouts, precise physical dimensions and print exports. Documents and recovery drafts stay local.</p><p><a class="link" href="/LICENSE" target="_blank">GNU AGPL v3 license</a> · Source accompanies the app in the release folder.</p><p class="small-print">PDF: PyMuPDF / MuPDF · Vector rendering: CairoSVG / Cairo · Native window: pywebview · Fonts: fontTools · Images and TIFF: Pillow</p></div>`,'Done');}
async function shortcuts(){await showDialog('Keyboard shortcuts',`<div class="dialog-fields"><p><b>V</b> select · <b>N</b> edit points · <b>H</b> pan · <b>T</b> text · <b>R</b> rectangle · <b>E</b> ellipse<br><b>L</b> line · <b>A</b> arrow · <b>P</b> polyline · <b>B</b> freehand<br><b>Space + drag</b> pan · <b>⌘ + wheel</b> zoom · <b>G</b> grid</p><p><b>⌘O</b> open · <b>⌘S</b> save project · <b>⌘⇧E</b> export<br><b>⌘Z</b> undo · <b>⌘⇧Z</b> redo · <b>⌘D</b> duplicate<br><b>⌘G</b> group · <b>⌘⇧G</b> ungroup<br><b>⌘0</b> fit poster · <b>⌘2</b> fit selection · <b>⌘1</b> 100%</p><p><b>Arrow keys</b> move 1 pt · <b>Shift + arrow</b> move 10 pt<br><b>Shift-click</b> add/remove selection · <b>Double-click text</b> edit<br><b>Enter</b> finish a polyline · <b>Shift-Enter</b> close a polygon</p></div>`,'Got it');}

const commands={
  'object-text':()=>startObjectText(),'text-on-path':()=>startObjectText('path'),
  'join-paths':joinSelectedPaths,
  'panel-labels':addPanelLetters,'panel-grid':arrangePanels,'replace-figure':replaceFigure,
  'swap-paints':swapPaints,'toggle-paint':()=>{paletteTarget=paletteTarget==='fill'?'stroke':'fill';renderPalette();status((paletteTarget==='fill'?'Fill':'Stroke')+' is active.');},
  new:()=>newDocument(),document:()=>newDocument(true),open:()=>openFile(),place:()=>openFile(true),save:saveProject,export:exportDocument,
  undo:()=>{const label=history.undo();if(label)status('Undo: '+label);},redo:()=>{const label=history.redo();if(label)status('Redo: '+label);},
  copy:copySelection,cut:()=>{copySelection();removeSelection();},paste:()=>pasteSelection(),duplicate:()=>pasteSelection(true),delete:removeSelection,deselect:()=>setSelection([]),search:()=>{switchTab('objects');$('#object-search').focus();},
  'select-all':()=>setSelection(all.filter(S.isEditable)),invert:()=>setSelection(all.filter(el=>S.isEditable(el)&&!selection.includes(el))),
  group:()=>groupSelection(),ungroup:()=>ungroupSelection(),clip:()=>groupSelection(true),'release-clip':()=>ungroupSelection(true),
  front:()=>history.run('Bring to front',()=>selection.forEach(el=>el.parentNode.append(el))),back:()=>history.run('Send to back',()=>[...selection].reverse().forEach(el=>{const parent=el.parentNode,first=[...parent.children].find(n=>!['defs','style'].includes(n.localName)&&!n.hasAttribute('data-page-background'));parent.insertBefore(el,first||null);})),
  lock:()=>{history.run('Lock objects',()=>selection.forEach(el=>el.setAttribute('data-locked','true')));setSelection([]);},
  'unlock-all':()=>history.run('Unlock all objects',()=>art.querySelectorAll('[data-locked]').forEach(el=>el.removeAttribute('data-locked'))),
  'show-all':()=>history.run('Show all objects',()=>art.querySelectorAll('[data-hidden]').forEach(el=>{el.removeAttribute('data-hidden');el.setAttribute('visibility','visible');})),
  fit:()=>fit(pageResize?.frame),'fit-selection':()=>selection.length?fit(selectionBox()):fit(),'actual-size':()=>{camera.zoom=1;updateCamera();},
  'zoom-in':()=>zoom(1.2),'zoom-out':()=>zoom(1/1.2),
  grid:()=>{grid=!grid;renderGuides();toast(grid?'Grid shown.':'Grid hidden.');},snap:()=>{snap=!snap;$('#snap-button').textContent=snap?'Grid snap on':'Grid snap off';},'smart-guides':()=>{smartGuides=!smartGuides;for(const button of $$('[data-command="smart-guides"]'))button.setAttribute('aria-pressed',String(smartGuides));clearDrawingGuides();},guides:editGuides,preflight,
  'font-replace':replaceFont,'edit-text':editText,'reflow-text':reflowSelectedText,crop:cropImage,'replace-image':replaceSelectedImage,
  bold:()=>formatText('bold'),italic:()=>formatText('italic'),
  superscript:()=>formatText('superscript'),subscript:()=>formatText('subscript'),about,shortcuts
};
async function runCommand(command){
  if(!$('#busy').hidden&&command!=='save')return;
  if(pageResize&&!['fit','zoom-in','zoom-out','actual-size'].includes(command)){
    if(command==='undo')finishPageResize(false);
    else toast('Apply or cancel artboard resizing first.');
    return;
  }
  if(textEdit&&['undo','redo'].includes(command)){undoTextEdit(command==='redo');return;}
  if(textEdit&&!['edit-text','bold','italic','superscript','subscript'].includes(command))finishTextEditing(true);
  for(const menu of $$('.menu[open]'))menu.open=false;
  if($('#dialog').open){toast('Finish or cancel the open dialog first.');return;}
  try{await commands[command]?.();}catch(error){toast(error.message);console.error(error);}
}
document.addEventListener('gourgen:command',event=>runCommand(event.detail));
document.addEventListener('click',event=>{
  const command=event.target.closest('[data-command]');if(command){event.preventDefault();runCommand(command.dataset.command);}
  const t=event.target.closest('[data-tool]');if(t)activateTool(t.dataset.tool);
  const tab=event.target.closest('[data-tab]');if(tab)switchTab(tab.dataset.tab);
  const alignButton=event.target.closest('[data-align]');if(alignButton)align(alignButton.dataset.align);
  const dist=event.target.closest('[data-distribute]');if(dist)distribute(dist.dataset.distribute);
  const no=event.target.closest('[data-none]');if(no)applyProperty(no.dataset.none,'none');
  const anchor=event.target.closest('[data-anchor]');if(anchor)applyProperty('text-anchor',anchor.dataset.anchor);
  const match=event.target.closest('[data-match]');if(match)selectSame(match.dataset.match);
  if(!event.target.closest('.menu'))for(const menu of $$('.menu[open]'))menu.open=false;
});
for(const input of $$('[data-prop]')){
  input.addEventListener('change',()=>applyProperty(input.dataset.prop,input.value));
  if(input.localName!=='input')continue;
  // An open suggestion list consumes Return, so the field never reports its
  // change. Leaving the field commits what was typed. A suggestion chosen with
  // Return arrives from the list a moment after the key, and commits itself:
  // waiting for it keeps the half-typed name from being applied first.
  input.addEventListener('keydown',event=>{
    if(event.key!=='Enter'||event.isComposing)return;
    setTimeout(()=>{
      if(document.activeElement!==input)return;
      input.blur();
      (textEdit?$('#text-editor'):host).focus({preventScroll:true});
    },input.list?150:0);
  });
}
let opacityEditing=false;
$('#opacity-slider').oninput=event=>{
  if(!selection.length)return;
  if(!opacityEditing){history.begin('Change opacity');opacityEditing=true;}
  const value=C.clamp(+event.target.value,0,100)/100;
  for(const el of selection){el.style.removeProperty('opacity');el.setAttribute('opacity',value);}
  renderSelection();
};
$('#opacity-slider').onchange=$('#opacity-slider').onblur=()=>{if(opacityEditing){opacityEditing=false;history.commit();}};
for(const input of $$('[data-geometry]'))input.addEventListener('change',()=>changeGeometry(input.dataset.geometry,input.value));
$('#fill-color').addEventListener('change',e=>applyProperty('fill',e.target.value));$('#stroke-color').addEventListener('change',e=>applyProperty('stroke',e.target.value));
$('#rotate-value').addEventListener('change',e=>{if(!e.target.value.trim()||!Number.isFinite(+e.target.value))return;const target=+e.target.value,objects=selection.map(el=>({el,box:S.objectBounds(el,art),delta:angleDelta(objectAngle(el),target)}));history.run('Set angle from vertical',()=>objects.forEach(({el,box,delta})=>S.applyWorldMatrix(moveTarget(el),C.around(box.x+box.width/2,box.y+box.height/2,C.rotate(delta)),art)));});
$('#object-name').addEventListener('change',e=>{if(selection.length===1)history.run('Rename object',()=>selection[0].setAttribute('data-name',e.target.value));});
$('#line-spacing').addEventListener('change',event=>{if(textEdit){$('#text-live-spacing').value=event.target.value;refreshTextPreview();}else history.run('Change line spacing',()=>selection.map(O.attachedText).filter(Boolean).forEach(el=>setTextContent(el,textSource(el),+el.getAttribute('data-wrap-width')||0,+event.target.value||1.25)));});
$('#object-search').addEventListener('input',()=>{shownObjects=100;renderList();});
$('#deep-toggle').onclick=()=>{deep=!deep;$('#deep-toggle').classList.toggle('active',deep);reindex();renderList();};
function findMatches(filters){
  const matches=S.objects(art,true).filter(el=>S.isEditable(el)&&(el.localName!=='g'||filters.type==='group')&&C.matchesAppearance(S.effectiveAppearance(el,art),filters));setSelection(matches);$('#match-result').textContent=`${matches.length.toLocaleString()} matching elements selected. Update their properties together on the right.`;status($('#match-result').textContent);
}
function selectSame(key){
  if(!selection.length){toast('Select a reference element first.');return;}
  const a=S.effectiveAppearance(selection[0],art);if(key.startsWith('font')&&a.type!=='text'){toast('Choose a text element as the reference.');return;}
  const form=$('#match-form');form.reset();form.elements[key].value=key==='fontSize'||key==='strokeWidth'?round(a[key]):key==='fill'?C.colorKey(a[key]):a[key].split(',')[0].replace(/["']/g,'');switchTab('match');findMatches({[key]:a[key]});
}
$('#match-form').onsubmit=e=>{e.preventDefault();const filters=Object.fromEntries(new FormData(e.target));if(!Object.values(filters).some(Boolean)){toast('Set at least one matching property.');return;}if(filters.opacity!=='')filters.opacity=+filters.opacity/100;findMatches(filters);};
$('#match-form').onreset=()=>$('#match-result').textContent='Hidden and locked elements are excluded. Combine filters to narrow the selection.';
$('#open-input').onchange=async e=>{const file=e.target.files[0];if(file)await importFile(file);e.target.value='';};
$('#place-input').onchange=async e=>{for(const file of e.target.files)await importFile(file,true);e.target.value='';};
$('#replace-input').onchange=async e=>{const file=e.target.files[0];if(file&&selection.length===1)await busy('Replacing image…',()=>placeImage(file,selection[0]));e.target.value='';};
$('#replace-figure-input').onchange=async event=>{const file=event.target.files[0],target=selection.length===1&&selection[0];if(file&&target?.hasAttribute('data-placed-figure'))await importFile(file,true,target);event.target.value='';};
host.addEventListener('dragover',event=>{event.preventDefault();});
host.addEventListener('drop',async event=>{
  event.preventDefault();
  if(!$('#busy').hidden||$('#dialog').open||closePending)return;
  if(pageResize){toast('Apply or cancel artboard resizing first.');return;}
  for(const file of event.dataTransfer.files)await importFile(file,!/\.(gourgen|json)$/i.test(file.name));
});
function transformStart(){return moveTargets().map(el=>{const parent=el.parentElement===art?[1,0,0,1,0,0]:S.relativeMatrix(el.parentElement,art);return {el,parent,inverseParent:C.inverse(parent),original:C.matrixArray(el.transform.baseVal.consolidate()?.matrix||new DOMMatrix())};});}
function transformGesture(objects,world){for(const object of objects)object.el.setAttribute('transform',C.matrixString(C.multiply(object.inverseParent,C.multiply(world,C.multiply(object.parent,object.original)))));}
function updatePointPath(element,segments,options){
  const updated=writePath(element,segments,art,options);
  if(updated!==element){
    selection=selection.map(item=>item===element?updated:item);
    if(activePoint?.element===element)activePoint.element=updated;
  }
  if(updated.hasAttribute('data-arrow-points'))A.compensateFixedMarkers(updated,art);
  return updated;
}
function joinSelectedPaths(){
  const targets=pointTargets();
  if(targets.length!==2||targets.some(({element,segments})=>!openPath(segments)||element.parentElement.hasAttribute('data-shape-text'))){
    toast('Select two open paths to join their nearest endpoints.');return;
  }
  const [first,second]=targets,world=S.relativeMatrix(first.element,art),local=C.inverse(world);
  const joined=joinPaths(transformPath(first.segments,world),transformPath(second.segments,S.relativeMatrix(second.element,art)));
  let result;
  activePoint=null;
  history.run('Join endpoints',()=>{
    result=updatePointPath(first.element,transformPath(joined,local),{forcePath:true});
    second.element.remove();
  });
  setSelection([result]);
}
function pointPointerDown(event,hit){
  const handle=event.target.closest('[data-point-index]');
  if(!handle){
    const shape=hit?.matches('g[data-shape-text]')?O.selectedShape(hit):hit;
    activePoint=null;
    if(shape&&editablePath(shape,art)){
      if(event.shiftKey&&selection.includes(shape))setSelection(selection.filter(item=>item!==shape));
      else setSelection(event.shiftKey?[...selection,shape]:[shape]);
    }else if(!event.shiftKey)setSelection([]);
    return;
  }
  const target=pointTargets()[+handle.dataset.pointObject];
  if(!target)return;
  const index=+handle.dataset.pointIndex,key=handle.dataset.pointKey;
  const matrix=S.relativeMatrix(target.element,art),position=target.segments[index]?.[key];
  if(!position)return;
  activePoint={element:target.element,index,key};
  const inverse=C.inverse(matrix);
  history.begin(key==='end'?'Move point':'Move curve handle');
  gesture={kind:'path-point',start:canvasPoint(event),original:target.element,element:target.element,
    segments:target.segments,index,key,inverse,worldPoint:C.point(matrix,position)};
  renderSelection(true);
}
function nudgeSelectedPoint(dx,dy){
  if(!activePoint)return;
  const {element,index,key}=activePoint,segments=editablePath(element,art),position=segments?.[index]?.[key];
  if(!position)return;
  const matrix=S.relativeMatrix(element,art),world=C.point(matrix,position);
  const target=C.point(C.inverse(matrix),{x:world.x+dx,y:world.y+dy});
  history.run('Nudge point',()=>updatePointPath(element,movePathPoint(segments,index,key,target)));
}
function deleteSelectedPoint(){
  if(!activePoint||activePoint.key!=='end')return;
  const {element,index}=activePoint,segments=editablePath(element,art);
  const updated=segments&&removePathPoint(segments,index);
  if(!updated){toast('Keep at least two points on an open path or three on a closed path.');return;}
  activePoint=null;
  history.run('Remove point',()=>updatePointPath(element,updated));
}
function startDrawing(point){
  const color=defaultPaint.fill,stroke=defaultPaint.stroke;
  const d=readDocument(),weight=currentTool==='pencil'?(brushWidth??defaultStrokeWidth(d)):selection.some(el=>getComputedStyle(el).stroke!=='none')?(+($('[data-prop="stroke-width"]').value)||1.5):defaultStrokeWidth(d);
  const attrs={'data-object-id':S.uid(),fill:color,stroke:stroke&&stroke!=='none'?stroke:'none','stroke-width':weight};
  let node;
  if(currentTool==='rect')node=S.svgElement('rect',{...attrs,x:point.x,y:point.y,width:0,height:0});
  else if(currentTool==='ellipse')node=S.svgElement('ellipse',{...attrs,cx:point.x,cy:point.y,rx:0,ry:0});
  else if(currentTool==='text'){const {textSize}=editingDefaults(d);node=makeText(point.x,point.y+textSize,'Your text',textSize,Math.min(300,d.width*.8));}
  else if(currentTool==='arrow'){
    const shape=$('#draw-arrow-shape').value,head=$('#draw-arrow-head').value,ends=$('#draw-arrow-ends').value;
    node=S.svgElement('path',{...attrs,fill:'none',stroke:stroke&&stroke!=='none'?stroke:'#34383d','stroke-linejoin':'round','data-name':shape[0].toUpperCase()+shape.slice(1)+' arrow','data-arrow-start':['start','both'].includes(ends)?head:'none','data-arrow-end':['end','both'].includes(ends)?head:'none','data-arrow-scale':5});
    A.setArrowEndpoints(node,point,point,shape);A.updateArrowMarkers(node,art);
  }else if(currentTool==='line'){
    node=S.svgElement('line',{...attrs,fill:'none',stroke:stroke&&stroke!=='none'?stroke:'#254e46',x1:point.x,y1:point.y,x2:point.x,y2:point.y});
  }else node=S.svgElement('path',{...attrs,fill:'none',stroke:stroke&&stroke!=='none'?stroke:'#34383d','stroke-linecap':'round','stroke-linejoin':'round',d:C.pathFromPoints([point]),'data-name':currentTool==='pencil'?'Brush stroke':'Path'});
  art.append(node);return node;
}
function finishPolyline(close=false){
  if(!polyline)return;const {node,points}=polyline;
  if(points.length<2)node.remove();else{node.setAttribute('d',C.pathFromPoints(points,close));if(close)node.setAttribute('fill','#dfe9c4');}
  polyline=null;clearDrawingGuides();history.commit();if(art.contains(node))setSelection([node]);
}
host.addEventListener('pointerdown',event=>{
  if(!$('#busy').hidden||closePending)return;
  if(event.button!==0&&event.button!==1)return;
  if(pageResize){
    if(spaceDown||event.button===1){
      gesture={kind:'pan',client:{x:event.clientX,y:event.clientY},camera:{...camera}};
      host.style.cursor='grabbing';
    }else{
      const handle=event.target.closest('[data-page-handle]');if(!handle)return;
      gesture={kind:'page-resize',handle:handle.dataset.pageHandle,start:canvasPoint(event),frame:{...pageResize.frame}};
    }
    host.focus({preventScroll:true});host.setPointerCapture(event.pointerId);event.preventDefault();return;
  }
  // Capture the object before finishing a live edit. Finishing can replace a
  // preview or reflow a tspan, which detaches the pointer event's old target.
  const directText=textAtPointer(event),raw=directText||event.target.closest('[data-object-id]'),rawId=raw?.getAttribute('data-object-id');
  const picked=['select','points'].includes(currentTool)&&!spaceDown&&event.button===0?pickObject(event,currentTool==='points'):null;
  const pickedId=picked?.getAttribute('data-object-id'),handle=event.target.closest('[data-handle]');
  if(directText&&S.isEditable(directText))lastTextPointerHit={id:directText.getAttribute('data-object-id'),x:event.clientX,y:event.clientY,time:performance.now()};
  else lastTextPointerHit=null;
  if(textEdit&&directText===textEdit.preview&&!spaceDown&&event.button===0){beginTextSelection(event);event.preventDefault();return;}
  if(textEdit)finishTextEditing(true);
  const lookup=id=>id&&art.querySelector('[data-object-id="'+CSS.escape(id)+'"]');
  const hit=lookup(rawId),selectionHit=lookup(pickedId);
  host.focus();let p=canvasPoint(event,snap&&currentTool!=='pencil');
  if(currentTool==='text'&&!event.shiftKey&&!spaceDown){
    if(hit?.localName==='text'&&S.isEditable(hit)){setSelection([hit]);editText(event);beginTextSelection(event);event.preventDefault();return;}
    const shape=hit&&O.selectedShape(hit);if(shape&&S.isEditable(shape)){
      const attached=O.attachedText(shape.parentElement);
      if(attached){setSelection([attached]);editText(event);beginTextSelection(event);}else startObjectText(null,shape);
      event.preventDefault();return;
    }
  }
  if(currentTool==='eyedropper'){event.preventDefault();sampleColor(event);return;}
  if(['line','arrow','rect','ellipse','polyline'].includes(currentTool)&&!spaceDown&&event.button===0)p=drawingPoint(event,p);
  if(spaceDown||currentTool==='hand'||event.button===1){gesture={kind:'pan',client:{x:event.clientX,y:event.clientY},camera:{...camera}};host.style.cursor='grabbing';}
  else if(currentTool==='points')pointPointerDown(event,selectionHit);
  else if(handle&&selection.length){
    const kind=handle.dataset.handle==='rotate'?'rotate':'resize',preserveText=!$('#scale-appearance').checked;
    const guideIndex=kind==='resize'&&smartGuides?selectionGuideIndex():null;
    history.begin('Transform selection');gesture={kind,handle:handle.dataset.handle,start:p,bounds:selectionBox(),objects:transformStart(),appearance:kind==='resize'?captureAppearance(selection,preserveText):null,preserveText,guideIndex};
  }
  else if(currentTool==='select'){
    const hit=selectionHit;
    const end=hit&&S.isEditable(hit)?lineEndUnderPointer(event,hit):null;
    if(end){
      if(!selection.includes(hit))setSelection([hit]);
      history.begin('Move line end');
      const fixed=end.ends[1-end.index],moving=end.ends[end.index],length=Math.hypot(moving.x-fixed.x,moving.y-fixed.y);
      gesture={kind:'line-end',start:canvasPoint(event),original:end.element,element:end.element,segments:end.segments,index:end.index,
        inverse:C.inverse(end.matrix),fixed,direction:{x:(moving.x-fixed.x)/length,y:(moving.y-fixed.y)/length},moved:false};
    }else if(hit&&S.isEditable(hit)){
      const toggleOnClick=event.shiftKey&&selection.includes(hit)?hit:null;
      if(!selection.includes(hit))setSelection(event.shiftKey?[...selection,hit]:[hit]);
      history.begin('Move selection');gesture={kind:'move',start:canvasPoint(event),bounds:selectionBox(),objects:transformStart(),moved:false,toggleOnClick};
    }else{
      const previous=event.shiftKey?[...selection]:[];if(!event.shiftKey)setSelection([]);
  const rect=S.svgElement('rect',{x:p.x,y:p.y,width:0,height:0,fill:'#ef359612',stroke:'#bb397c','stroke-width':1,'vector-effect':'non-scaling-stroke'});overlay.append(rect);gesture={kind:'marquee',start:p,rect,previous};
    }
  }else if(currentTool==='polyline'){
    if(!polyline){history.begin('Draw polyline');const node=startDrawing(p);polyline={node,points:[p]};}else{polyline.points.push(p);polyline.node.setAttribute('d',C.pathFromPoints(polyline.points));}return;
  }else{history.begin('Draw '+currentTool);const node=startDrawing(p);gesture={kind:'draw',tool:currentTool,node,start:p,points:[p],moved:false};}
  if(gesture)host.setPointerCapture(event.pointerId);event.preventDefault();
});
function movePointer(event){
  if(gesture?.kind==='text-select'&&textEdit){
    textEdit.geometry||=T.textGeometry(textEdit.preview,textEdit.plain,art);setTextRange(gesture.anchor,T.indexAtClient(textEdit.preview,textEdit.geometry,event.clientX,event.clientY));return;
  }
  if(polyline&&!gesture){const start=polyline.points.at(-1),end=drawingPoint(event,canvasPoint(event,snap),start);polyline.node.setAttribute('d',C.pathFromPoints([...polyline.points,end]));drawingMeasurement(start,end);return;}
  if(!gesture){if(!pageResize)updateHover(event);return;}
  if(gesture.kind==='page-resize'){
    const g=gesture,p=canvasPoint(event),delta={x:p.x-g.start.x,y:p.y-g.start.y};
    const {anchor,bounds}=resizeWithGuides(g.frame,g.handle,delta,{lockAspect:event.shiftKey});
    const limit=event.shiftKey?Math.min(1,14400/bounds.width,14400/bounds.height):1;
    const width=C.clamp(bounds.width*limit,.01,14400),height=C.clamp(bounds.height*limit,.01,14400);
    pageResize.frame={x:g.handle.includes('w')?anchor.x-width:anchor.x,y:g.handle.includes('n')?anchor.y-height:anchor.y,width,height};
    renderPageResize();return;
  }
  if(gesture.kind==='path-point'){
    const g=gesture,p=canvasPoint(event),dx=p.x-g.start.x,dy=p.y-g.start.y;
    if(!g.moved&&Math.hypot(dx,dy)*camera.zoom<1)return;
    g.moved=true;
    const moveX=event.shiftKey&&Math.abs(dy)>Math.abs(dx)?0:dx;
    const moveY=event.shiftKey&&Math.abs(dy)<=Math.abs(dx)?0:dy;
    const target=C.point(g.inverse,{x:g.worldPoint.x+moveX,y:g.worldPoint.y+moveY});
    g.element=updatePointPath(g.element,movePathPoint(g.segments,g.index,g.key,target));
    renderSelection(true);return;
  }
  if(gesture.kind==='line-end'){
    const g=gesture,raw=canvasPoint(event);let p=canvasPoint(event,snap);
    if(!g.moved&&Math.hypot(raw.x-g.start.x,raw.y-g.start.y)*camera.zoom<2)return;
    g.moved=true;clearHover();
    const guided=smartGuides&&!event.altKey,tolerance=6/camera.zoom;
    const x=p.x-g.fixed.x,y=p.y-g.fixed.y,along=x*g.direction.x+y*g.direction.y;
    let straight=event.shiftKey;
    // Shift holds the line to 45° steps about its other end, as it does while drawing one.
    if(straight){const length=Math.hypot(x,y),angle=Math.round(Math.atan2(y,x)/(Math.PI/4))*Math.PI/4;p={x:g.fixed.x+Math.cos(angle)*length,y:g.fixed.y+Math.sin(angle)*length};}
    // Close to its own direction the end slides along the line, so an axis
    // stays straight while it is trimmed or extended to a tick.
    else if(guided&&along>0&&Math.abs(x*g.direction.y-y*g.direction.x)<=tolerance){straight=true;p={x:g.fixed.x+g.direction.x*along,y:g.fixed.y+g.direction.y*along};}
    if(guided){
      const result=snapDrawingPoint(g.guideIndex??=selectionGuideIndex(),p,{start:g.fixed,tolerance,constrain:straight});
      renderAlignmentGuides(result,g.fixed);p=result.point;
    }else $('#smart-guide-overlay').replaceChildren();
    drawingMeasurement(g.fixed,p);
    g.element=updatePointPath(g.element,movePathPoint(g.segments,g.index,'end',C.point(g.inverse,p)));
    renderSelection(true);return;
  }
  clearHover();const g=gesture,p=canvasPoint(event,snap&&g.kind!=='move'&&g.tool!=='pencil');let dx=p.x-g.start?.x,dy=p.y-g.start?.y;
  if(g.kind==='pan'){camera.x=g.camera.x-(event.clientX-g.client.x)/camera.zoom;camera.y=g.camera.y-(event.clientY-g.client.y)/camera.zoom;updateCamera();return;}
  if(g.kind==='move'){
    let axes=['x','y'];
    if(event.shiftKey){if(Math.abs(dx)>Math.abs(dy)){dy=0;axes=['x'];}else{dx=0;axes=['y'];}}
    if(!g.moved&&Math.hypot(dx,dy)*camera.zoom<2)return;
    g.moved=true;
    const index=smartGuides&&!event.altKey?(g.guideIndex??=selectionGuideIndex()):null;
    const result=moveWithGuides(g.bounds,{x:dx,y:dy},{index,tolerance:6/camera.zoom,axes});
    if(snap&&!event.altKey)for(const axis of axes)if(!result.guides.some(guide=>guide.axis===axis)){
      result.offset[axis]=Math.round(result.offset[axis]/18)*18;
      result.bounds[axis]=g.bounds[axis]+result.offset[axis];
      result.point[axis]=result.bounds[axis]+g.bounds[axis==='x'?'width':'height']/2;
    }
    transformGesture(g.objects,C.translate(result.offset.x,result.offset.y));
    renderAlignmentGuides(result,null,true);
    renderSelection(true);
  }else if(g.kind==='marquee'){
    for(const [key,value] of Object.entries({x:Math.min(p.x,g.start.x),y:Math.min(p.y,g.start.y),width:Math.abs(dx),height:Math.abs(dy)}))g.rect.setAttribute(key,value);
  }else if(g.kind==='resize'){
    if(!g.world&&Math.hypot(dx,dy)*camera.zoom<1)return;
    const result=resizeWithGuides(g.bounds,g.handle,{x:dx,y:dy},{lockAspect:event.shiftKey||$('#aspect-lock').checked,index:smartGuides&&!event.altKey?g.guideIndex:null,tolerance:6/camera.zoom});
    const matrix=C.around(result.anchor.x,result.anchor.y,C.scale(result.sx,result.sy));g.world=matrix;
    transformGesture(g.objects,matrix);if(g.appearance)restoreAppearance(g.appearance,matrix);renderAlignmentGuides(result,null,true);renderSelection(true);
  }else if(g.kind==='rotate'){
    const b=g.bounds,cx=b.x+b.width/2,cy=b.y+b.height/2;let angle=(Math.atan2(p.y-cy,p.x-cx)-Math.atan2(g.start.y-cy,g.start.x-cx))*180/Math.PI;if(event.shiftKey)angle=Math.round(angle/15)*15;
    if(Math.abs(angle)<.001)return;
    transformGesture(g.objects,C.around(cx,cy,C.rotate(angle)));renderSelection(true);
  }else if(g.kind==='draw'){
    g.moved=Math.hypot(dx,dy)*camera.zoom>=3;
    let end={...p};if(event.shiftKey){if(['line','arrow'].includes(g.tool)){const length=Math.hypot(dx,dy),angle=Math.round(Math.atan2(dy,dx)/(Math.PI/4))*Math.PI/4;end={x:g.start.x+Math.cos(angle)*length,y:g.start.y+Math.sin(angle)*length};}else{const side=Math.max(Math.abs(dx),Math.abs(dy));end={x:g.start.x+Math.sign(dx)*side,y:g.start.y+Math.sign(dy)*side};}}
    if(['line','arrow','rect','ellipse'].includes(g.tool)){end=drawingPoint(event,end,g.start);g.moved=Math.hypot(end.x-g.start.x,end.y-g.start.y)*camera.zoom>=3;drawingMeasurement(g.start,end);}
    const x=Math.min(g.start.x,end.x),y=Math.min(g.start.y,end.y),w=Math.abs(end.x-g.start.x),h=Math.abs(end.y-g.start.y),node=g.node;
    if(g.tool==='rect')for(const [key,value] of Object.entries({x,y,width:w,height:h}))node.setAttribute(key,value);
    else if(g.tool==='ellipse')for(const [key,value] of Object.entries({cx:x+w/2,cy:y+h/2,rx:w/2,ry:h/2}))node.setAttribute(key,value);
    else if(g.tool==='line'){node.setAttribute('x2',end.x);node.setAttribute('y2',end.y);}
    else if(g.tool==='arrow')A.setArrowEndpoints(node,g.start,end);
    else if(g.tool==='text'){g.wrapWidth=w;}
    else{const events=g.tool==='pencil'?(event.getCoalescedEvents?.()||[]):[];for(const sample of events.length?events:[event]){const point=canvasPoint(sample,snap&&g.tool!=='pencil');if(Math.hypot(point.x-g.points.at(-1).x,point.y-g.points.at(-1).y)>.6/camera.zoom)g.points.push(point);}node.setAttribute('d',C.pathFromPoints(g.points));}
  }
}
let pointerFrame=0,pendingPointer=null;
host.addEventListener('pointermove',event=>{
  if(gesture?.tool==='pencil'){movePointer(event);return;}
  pendingPointer=event;if(!pointerFrame)pointerFrame=requestAnimationFrame(()=>{pointerFrame=0;const next=pendingPointer;pendingPointer=null;if(next)movePointer(next);});
});
host.addEventListener('pointerleave',restHover);
host.addEventListener('pointerup',event=>{
  if(pointerFrame){cancelAnimationFrame(pointerFrame);pointerFrame=0;const next=pendingPointer;pendingPointer=null;if(next)movePointer(next);}
  if(!polyline)clearDrawingGuides();
  if(!gesture)return;const g=gesture;gesture=null;if(host.hasPointerCapture(event.pointerId))host.releasePointerCapture(event.pointerId);
  if(g.kind==='page-resize')return;
  if(g.kind==='text-select'){$('#text-editor').focus({preventScroll:true});renderTextCursor();return;}
  if(g.kind==='move'&&!g.moved&&g.toggleOnClick){
    history.commit();setSelection(selection.filter(el=>el!==g.toggleOnClick));return;
  }
  if(g.kind==='marquee'){
    const b={x:+g.rect.getAttribute('x'),y:+g.rect.getAttribute('y'),width:+g.rect.getAttribute('width'),height:+g.rect.getAttribute('height')};g.rect.remove();
    if(b.width>2/camera.zoom||b.height>2/camera.zoom)setSelection([...g.previous,...all.filter(el=>S.isEditable(el)&&C.intersects(S.objectBounds(el,art),b))]);
  }else if(g.kind==='draw'){
    if(!['pencil','text'].includes(g.tool)&&!g.moved){history.rollback();reindex();renderSelection();return;}
    if(g.tool==='pencil'){
      const points=C.simplifyPoints(g.points,.7/camera.zoom);
      g.node.setAttribute('d',C.pathFromPoints(points.length===1?[points[0],points[0]]:points));
      if(points.length===1)g.node.setAttribute('data-name','Brush dot');
    }
    if(g.tool==='text'){if(g.wrapWidth>10)g.node.setAttribute('data-wrap-width',g.wrapWidth);}
    else if(g.tool!=='pencil'){const b=S.objectBounds(g.node,art);if(b.width<1/camera.zoom&&b.height<1/camera.zoom)g.node.remove();}
    history.commit();if(art.contains(g.node)){setSelection([g.node]);if(g.tool==='text')editText();}
  }else if(g.kind==='pan')host.style.cursor=toolCursor();
  else{if(g.kind==='resize'&&g.world){markAppearanceMode(g.objects.map(object=>object.el),g.preserveText);if(g.appearance)restoreAppearance(g.appearance,g.world);}history.commit();renderSelection();}
});
host.addEventListener('pointercancel',()=>{
  if(pointerFrame){cancelAnimationFrame(pointerFrame);pointerFrame=0;pendingPointer=null;}
  clearDrawingGuides();if(!gesture)return;
  const g=gesture;gesture=null;
  if(g.kind==='page-resize'){pageResize.frame=g.frame;renderPageResize();return;}
  if(g.kind==='path-point'||g.kind==='line-end'){
    history.rollback();selection=selection.map(element=>element===g.element?g.original:element);
    if(activePoint)activePoint.element=g.original;
    reindex();renderSelection();return;
  }
  if(g.kind==='resize'&&g.world){markAppearanceMode(g.objects.map(object=>object.el),g.preserveText);if(g.appearance)restoreAppearance(g.appearance,g.world);}
  if(g.kind==='draw')history.rollback();else if(g.kind!=='text-select')history.commit();
  reindex();renderSelection();host.style.cursor=toolCursor();
});
host.addEventListener('dblclick',event=>{
  if(pageResize)return;
  if(polyline){finishPolyline(event.shiftKey);return;}
  let hit=textAtPointer(event);
  if(!hit&&lastTextPointerHit&&performance.now()-lastTextPointerHit.time<800&&Math.hypot(event.clientX-lastTextPointerHit.x,event.clientY-lastTextPointerHit.y)<6)hit=art.querySelector('[data-object-id="'+CSS.escape(lastTextPointerHit.id)+'"]');
  if(hit&&art.contains(hit)&&S.isEditable(hit)){event.preventDefault();setSelection([hit]);editText(event);}
});
host.addEventListener('wheel',event=>{event.preventDefault();if(event.ctrlKey||event.metaKey){const r=host.getBoundingClientRect();zoom(Math.exp(-event.deltaY*.008),{x:event.clientX-r.left,y:event.clientY-r.top});}else{camera.x+=event.deltaX/camera.zoom;camera.y+=event.deltaY/camera.zoom;updateCamera();}},{passive:false});
// A trackpad pinch reaches Safari and the Mac app as gesture events. Other
// browsers send it as a wheel event with Control held, handled above.
let pinchScale=1;
host.addEventListener('gesturestart',event=>{event.preventDefault();pinchScale=1;});
host.addEventListener('gesturechange',event=>{
  event.preventDefault();if(!(event.scale>0))return;
  const r=host.getBoundingClientRect();zoom(event.scale/pinchScale,{x:event.clientX-r.left,y:event.clientY-r.top});pinchScale=event.scale;
});
host.addEventListener('gestureend',event=>event.preventDefault());
document.addEventListener('keydown',event=>{
  if(!$('#busy').hidden){event.preventDefault();return;}
  const mod=event.metaKey||event.ctrlKey,key=event.key.toLowerCase();
  if($('#dialog').open)return;
  if(textEdit&&mod&&key==='z'&&event.target.closest('[data-live-text-setting]')){
    event.preventDefault();undoTextEdit(event.shiftKey);return;
  }
  if(event.target.closest('input,textarea,select,[contenteditable="true"]'))return;
  if(mod){const command=key==='z'?(event.shiftKey?'redo':'undo'):key==='o'?(event.shiftKey?'place':'open'):key==='s'?'save':key==='e'&&event.shiftKey?'export':key==='n'?'new':key==='d'?'duplicate':key==='a'?(event.shiftKey?'deselect':'select-all'):key==='c'?'copy':key==='x'?'cut':key==='f'?'search':key==='+'||key==='='?'zoom-in':key==='-'?'zoom-out':key==='v'?'paste':key==='g'?(event.shiftKey?'ungroup':'group'):key==='0'?'fit':key==='1'?'actual-size':key==='2'?'fit-selection':key===']'?'front':key==='['?'back':null;if(command){event.preventDefault();runCommand(command);}return;}
  if(event.code==='Space'){spaceDown=true;event.preventDefault();host.style.cursor='grab';return;}
  if(pageResize){
    if(key==='escape'||key==='enter'){event.preventDefault();finishPageResize(key==='enter');}
    return;
  }
  if(key==='escape'){
    if(polyline)finishPolyline();
    else if(currentTool==='points'&&activePoint){activePoint=null;renderSelection(true);}
    else setSelection([]);
    return;
  }
  if(key==='enter'&&polyline){finishPolyline(event.shiftKey);event.preventDefault();return;}
  if(key==='x'){event.preventDefault();commands[event.shiftKey?'swap-paints':'toggle-paint']();return;}
  if(key==='delete'||key==='backspace'){event.preventDefault();if(currentTool==='points')deleteSelectedPoint();else removeSelection();return;}
  if(key.startsWith('arrow')&&selection.length){
    event.preventDefault();const step=event.shiftKey?10:1,dx=key==='arrowleft'?-step:key==='arrowright'?step:0,dy=key==='arrowup'?-step:key==='arrowdown'?step:0;
    if(currentTool==='points')nudgeSelectedPoint(dx,dy);
    else history.run('Nudge objects',()=>moveTargets().forEach(el=>S.applyWorldMatrix(el,C.translate(dx,dy),art)));
    return;
  }
  const found=TOOLS.find(t=>t[2].toLowerCase()===key);if(found){event.preventDefault();activateTool(found[0]);}else if(key==='g')commands.grid();
});
document.addEventListener('keyup',event=>{if(event.code==='Space'){spaceDown=false;host.style.cursor=toolCursor();}});
// A native Save or Open sheet takes the window's focus and gives it back.
window.addEventListener('blur',()=>{spaceDown=false;host.style.cursor=toolCursor();restHover();});
window.addEventListener('focus',restHover);
new ResizeObserver(()=>updateCamera()).observe(host);

function blankPoster(){return S.svgElement('svg',{width:4536,height:3024,viewBox:'0 0 4536 3024'});}
async function init(){
  try{config=await (await fetch('/api/config')).json();await adopt(blankPoster(),{name:'Untitled poster'});tool('select');
    if(config.native&&!nativeMethod('read_recovery'))await Promise.race([new Promise(resolve=>window.addEventListener('pywebviewready',resolve,{once:true})),new Promise(resolve=>setTimeout(resolve,5000))]);
    syncNativeDirty();
    const recovery=await readRecovery();if(recovery?.svg){const result=await showDialog('Restore recovery copy',`<p>A local recovery copy of <strong>${esc(recovery.name)}</strong> is available. Restore it, or cancel to keep the template.</p>`,'Restore recovery');if(result)await busy('Restoring your poster…',()=>adopt(S.sanitizeSVG(recovery.svg),{name:recovery.name,assets:recovery.fonts||[],info:recovery.sourceInfo,modified:true}));}
  }catch(error){status('Startup failed: '+error.message);console.error(error);toast('Startup failed: '+error.message);}
}
init();
