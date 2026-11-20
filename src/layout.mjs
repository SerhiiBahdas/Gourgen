// SPDX-License-Identifier: AGPL-3.0-only
import {toPoints} from './core.mjs';

export const PAGE_PRESETS=[
  {id:'poster-63',name:'Poster · 63 × 42 in',width:63,height:42,unit:'in',profile:'poster'},
  {id:'poster-48',name:'Poster · 48 × 36 in',width:48,height:36,unit:'in',profile:'poster'},
  {id:'a0-landscape',name:'A0 · landscape',width:1189,height:841,unit:'mm',profile:'poster'},
  {id:'a0-portrait',name:'A0 · portrait',width:841,height:1189,unit:'mm',profile:'poster'},
  {id:'figure-single',name:'Journal figure · 89 mm wide',width:89,height:120,unit:'mm',profile:'journal'},
  {id:'figure-double-180',name:'Journal figure · 180 mm wide',width:180,height:170,unit:'mm',profile:'journal'},
  {id:'figure-double-183',name:'Journal figure · 183 mm wide',width:183,height:170,unit:'mm',profile:'journal'}
];

export function presetPoints(preset){return {width:toPoints(preset.width,preset.unit),height:toPoints(preset.height,preset.unit)};}

export function editingDefaults({profile,width}){
  if(profile==='journal')return {textSize:7,strokeWidth:.75,rasterDpi:300};
  return {textSize:width>2000?36:24,strokeWidth:Math.max(1.5,width/800),rasterDpi:150};
}

export function panelLabels(start,count){
  if(!Number.isInteger(count)||count<1||count>200)throw new Error('Choose between 1 and 200 panel labels.');
  const value=String(start).trim();
  if(/^\d{1,5}$/.test(value))return Array.from({length:count},(_,index)=>String(+value+index));
  if(!/^[a-zA-Z]{1,2}$/.test(value))throw new Error('Start with a letter, such as a or A, or a number.');
  const upper=value===value.toUpperCase();let initial=0;
  for(const letter of value.toLowerCase())initial=initial*26+letter.charCodeAt(0)-96;
  return Array.from({length:count},(_,index)=>{let n=initial+index,label='';while(n){n--;label=String.fromCharCode(97+n%26)+label;n=Math.floor(n/26);}return upper?label.toUpperCase():label;});
}

export function gridOffsets(boxes,columns,gapX,gapY,center=false){
  if(!boxes.length)return [];
  if(!Number.isInteger(columns)||columns<1||columns>boxes.length)throw new Error('Choose a valid number of columns.');
  if(![gapX,gapY].every(value=>Number.isFinite(value)&&value>=0))throw new Error('Panel gaps must be zero or greater.');
  const width=Math.max(...boxes.map(box=>box.width)),height=Math.max(...boxes.map(box=>box.height));
  const x=Math.min(...boxes.map(box=>box.x)),y=Math.min(...boxes.map(box=>box.y));
  return boxes.map((box,index)=>({x:x+(index%columns)*(width+gapX)+(center?(width-box.width)/2:0)-box.x,
    y:y+Math.floor(index/columns)*(height+gapY)+(center?(height-box.height)/2:0)-box.y}));
}
