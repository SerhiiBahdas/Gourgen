// SPDX-License-Identifier: AGPL-3.0-only
import {point} from './core.mjs';

const arity = {M:2,L:2,H:1,V:1,C:6,S:4,Q:4,T:2,A:7};
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const translatePoint = (p,x,y) => ({x:p.x+x,y:p.y+y});

export function parsePath(source) {
  const result = [];
  const number = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;
  let offset = 0, command = '', cursor = {x:0,y:0}, start = cursor;
  const skipSeparators = () => {while (offset < source.length && /[\s,]/.test(source[offset])) offset++;};
  const read = flag => {
    skipSeparators();
    if (flag) {
      const value = source[offset++];
      if (value !== '0' && value !== '1') throw new Error('Invalid SVG arc flag.');
      return +value;
    }
    number.lastIndex = offset;
    const match = number.exec(source);
    if (!match || !Number.isFinite(+match[0])) throw new Error('Invalid SVG path coordinate.');
    offset = number.lastIndex;
    return +match[0];
  };

  while (offset < source.length) {
    skipSeparators();
    if (offset === source.length) break;
    if (/[a-z]/i.test(source[offset])) command = source[offset++];
    const type = command.toUpperCase();
    if (!result.length && type !== 'M') throw new Error('An SVG path must start with a move.');
    if (type === 'Z') {
      result.push({type:'Z'});cursor=start;command='';continue;
    }
    if (!arity[type]) throw new Error('Unsupported SVG path command.');
    const values = Array.from({length:arity[type]},(_,index) => read(type==='A'&&(index===3||index===4)));
    const relative = command !== type;
    const xy = index => ({x:values[index]+(relative?cursor.x:0),y:values[index+1]+(relative?cursor.y:0)});
    const previous=result.at(-1);
    let segment;
    switch (type) {
      case 'M':
        start=xy(0);segment={type,end:start};command=relative?'l':'L';break;
      case 'H': segment={type:'L',end:{x:values[0]+(relative?cursor.x:0),y:cursor.y}};break;
      case 'V': segment={type:'L',end:{x:cursor.x,y:values[0]+(relative?cursor.y:0)}};break;
      case 'C': segment={type,c1:xy(0),c2:xy(2),end:xy(4)};break;
      case 'S': segment={type:'C',c1:previous?.type==='C'?translatePoint(cursor,cursor.x-previous.c2.x,cursor.y-previous.c2.y):cursor,c2:xy(0),end:xy(2)};break;
      case 'Q': segment={type,c1:xy(0),end:xy(2)};break;
      case 'T': segment={type:'Q',c1:previous?.type==='Q'?translatePoint(cursor,cursor.x-previous.c1.x,cursor.y-previous.c1.y):cursor,end:xy(0)};break;
      case 'A': segment={type,arc:values.slice(0,5),end:xy(5)};break;
      default: segment={type,end:xy(0)};
    }
    result.push(segment);cursor=segment.end;
  }
  return result;
}

export function pathData(segments) {
  const number=value => Number(value.toFixed(7));
  const coordinates=p => `${number(p.x)} ${number(p.y)}`;
  return segments.map(segment => {
    const {type,end,c1,c2,arc}=segment;
    if (type==='Z') return 'Z';
    const values=[...(c1?[coordinates(c1)]:[]),...(c2?[coordinates(c2)]:[]),...(arc?arc.map(number):[]),coordinates(end)];
    return type+values.join(' ');
  }).join(' ');
}

function coincidentClosingAnchor(segments,index) {
  let first=index;
  while(first>0&&segments[first].type!=='M')first--;
  let last=first+1;
  while(last<segments.length&&!['M','Z'].includes(segments[last].type))last++;
  if(segments[last]?.type!=='Z'||last===first+1||distance(segments[first].end,segments[last-1].end)>.00001)return null;
  if(index===first)return last-1;
  if(index===last-1)return first;
  return null;
}

export function movePathPoint(segments, index, key, target) {
  const segment=segments[index];
  if(!segment?.[key])return segments;
  const result=segments.slice();
  const update=(i,property,value) => {result[i]={...result[i],[property]:value};};
  if(key!=='end'){
    update(index,key,target);return result;
  }
  const dx=target.x-segment.end.x,dy=target.y-segment.end.y;
  const linked=coincidentClosingAnchor(segments,index);
  for(const i of linked===null?[index]:[index,linked]){
    const anchor=segments[i];
    update(i,'end',translatePoint(anchor.end,dx,dy));
    if(anchor.c2)update(i,'c2',translatePoint(anchor.c2,dx,dy));
    if(anchor.type==='Q')update(i,'c1',translatePoint(anchor.c1,dx,dy));
    const next=segments[i+1];
    if(next?.type==='C')update(i+1,'c1',translatePoint(next.c1,dx,dy));
  }
  return result;
}

export function removePathPoint(segments,index) {
  if(!segments[index]?.end)return null;
  let first=index,last=index+1;
  while(first>0&&segments[first].type!=='M')first--;
  while(last<segments.length&&!['M','Z'].includes(segments[last].type))last++;
  const closed=segments[last]?.type==='Z';
  if(last-first<=(closed?3:2))return null;
  const result=segments.slice();
  if(index===first)result[index+1]={type:'M',end:result[index+1].end};
  result.splice(index,1);
  return result;
}

export function openPath(segments) {
  return segments?.length>1&&segments[0].type==='M'&&segments.slice(1).every(segment=>segment.type!=='M'&&segment.type!=='Z');
}

function reversePath(segments) {
  const reversed=[{type:'M',end:segments.at(-1).end}];
  for(let n=segments.length-1;n>0;n--){
    const segment=segments[n],end=segments[n-1].end;
    if(segment.type==='C')reversed.push({type:'C',end,c1:segment.c2,c2:segment.c1});
    else if(segment.type==='A')reversed.push({...segment,end,arc:[...segment.arc.slice(0,4),1-segment.arc[4]]});
    else reversed.push({...segment,end});
  }
  return reversed;
}

function transformArc(arc,matrix) {
  const [rx,ry,rotation,large,sweep]=arc,[a,b,c,d]=matrix;
  const angle=rotation*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle);
  const x1=rx*(a*cos+c*sin),y1=rx*(b*cos+d*sin);
  const x2=ry*(-a*sin+c*cos),y2=ry*(-b*sin+d*cos);
  const xx=x1*x1+x2*x2,yy=y1*y1+y2*y2,xy=x1*y1+x2*y2;
  const spread=Math.hypot(xx-yy,2*xy),radius=Math.sqrt((xx+yy+spread)/2);
  const minor=radius?Math.abs(x1*y2-x2*y1)/radius:0;
  return [radius,minor,Math.atan2(2*xy,xx-yy)*90/Math.PI,large,a*d-b*c<0?1-sweep:sweep];
}

export function transformPath(segments,matrix) {
  return segments.map(segment => {
    const transformed={...segment};
    for(const key of ['end','c1','c2'])if(segment[key])transformed[key]=point(matrix,segment[key]);
    if(segment.arc)transformed.arc=transformArc(segment.arc,matrix);
    return transformed;
  });
}

export function joinPaths(first,second) {
  if(!openPath(first)||!openPath(second))return null;
  let closest=null;
  for(const left of [false,true])for(const right of [false,true]){
    const a=(left?first[0]:first.at(-1)).end,b=(right?second.at(-1):second[0]).end;
    const gap=distance(a,b);
    if(!closest||gap<closest.gap)closest={left,right,gap};
  }
  const a=closest.left?reversePath(first):first,b=closest.right?reversePath(second):second;
  return [...a,...(closest.gap>.00001?[{type:'L',end:b[0].end}]:[]),...b.slice(1)];
}
