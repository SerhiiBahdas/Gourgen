// SPDX-License-Identifier: AGPL-3.0-only
export function normalizeAxisAngle(angle){
  let value=((angle+90)%180+180)%180-90;if(Math.abs(value+90)<1e-9)value=90;
  return Math.abs(value)<1e-9?0:value;
}
export function angleFromVertical(start,end){return normalizeAxisAngle(Math.atan2(end.x-start.x,start.y-end.y)*180/Math.PI);}
export function angleDelta(current,target){return normalizeAxisAngle(target-current);}
// Which end of a straight segment a press takes hold of: 0, 1, or null for the
// middle. An end reaches at most a third of the way in, so the middle of a
// short line still moves the whole line.
export function lineEndAt(start,end,point,reach=8){
  const dx=end.x-start.x,dy=end.y-start.y,length=Math.hypot(dx,dy);
  if(!(length>0))return null;
  const along=((point.x-start.x)*dx+(point.y-start.y)*dy)/length,zone=Math.min(reach,length/3);
  return along<=zone?0:along>=length-zone?1:null;
}
// The resize cursor that lies along a segment drawn in screen directions.
export function lineEndCursor(start,end){
  const angle=((Math.atan2(end.y-start.y,end.x-start.x)*180/Math.PI)%180+180)%180;
  return angle<22.5||angle>=157.5?'ew-resize':angle<67.5?'nwse-resize':angle<112.5?'ns-resize':'nesw-resize';
}
export function guideIndex(items){
  const points=[];
  for(const item of items){
    if(item.points?.length){for(const point of item.points)points.push({...point,id:item.id,kind:'endpoint',box:item.box});continue;}
    const b=item.box;if(!b||![b.x,b.y,b.width,b.height].every(Number.isFinite))continue;
    for(const rx of [0,.5,1])for(const ry of [0,.5,1])points.push({x:b.x+b.width*rx,y:b.y+b.height*ry,id:item.id,kind:rx===.5&&ry===.5?'center':'edge',box:b});
  }
  return {x:[...points].sort((a,b)=>a.x-b.x),y:[...points].sort((a,b)=>a.y-b.y)};
}
function nearby(sorted,axis,value,radius){
  let low=0,high=sorted.length;while(low<high){const mid=(low+high)>>1;if(sorted[mid][axis]<value-radius)low=mid+1;else high=mid;}
  const result=[];for(let index=low;index<sorted.length&&sorted[index][axis]<=value+radius;index++)result.push(sorted[index]);return result;
}
export function snapDrawingPoint(index,point,{start=null,tolerance=6,constrain=false,axes=['x','y']}={}){
  const extras=start?[{...start,kind:'start'}]:[],x=axes.includes('x')?nearby(index.x,'x',point.x,tolerance).concat(extras.filter(p=>Math.abs(p.x-point.x)<=tolerance)):[],y=axes.includes('y')?nearby(index.y,'y',point.y,tolerance).concat(extras.filter(p=>Math.abs(p.y-point.y)<=tolerance)):[];
  if(constrain&&start){
    const dx=point.x-start.x,dy=point.y-start.y,length=Math.hypot(dx,dy);if(!length)return {point,guides:[]};
    const direction={x:dx/length,y:dy/length};let best=null;
    for(const [axis,refs]of [['x',x],['y',y]]){
      if(Math.abs(direction[axis])<1e-9)continue;
      for(const reference of refs){const along=(reference[axis]-start[axis])/direction[axis];if(along<0)continue;
        const candidate={x:start.x+direction.x*along,y:start.y+direction.y*along},distance=Math.hypot(candidate.x-point.x,candidate.y-point.y);
        if(distance<=tolerance&&(!best||distance<best.distance))best={point:candidate,guides:[{axis,reference}],distance};
      }
    }
    return best||{point,guides:[]};
  }
  let endpoint=null,distance=tolerance;
  const priority={endpoint:0,edge:1,center:2,start:3};
  if(axes.length===2)for(const reference of x){const d=Math.hypot(reference.x-point.x,reference.y-point.y);if(d<distance-1e-9||d<=distance+1e-9&&(!endpoint||priority[reference.kind]<priority[endpoint.kind])){distance=d;endpoint=reference;}}
  if(endpoint)return {point:{x:endpoint.x,y:endpoint.y},guides:[{axis:'x',reference:endpoint},{axis:'y',reference:endpoint}],target:endpoint.kind};
  const closest=(refs,axis)=>refs.reduce((best,p)=>!best||Math.abs(p[axis]-point[axis])<Math.abs(best[axis]-point[axis])-1e-8||Math.abs(p[axis]-point[axis])<=Math.abs(best[axis]-point[axis])+1e-8&&Math.hypot(p.x-point.x,p.y-point.y)<Math.hypot(best.x-point.x,best.y-point.y)?p:best,null);
  const rx=closest(x,'x'),ry=closest(y,'y');return {point:{x:rx?.x??point.x,y:ry?.y??point.y},guides:[...(rx?[{axis:'x',reference:rx}]:[]),...(ry?[{axis:'y',reference:ry}]:[])]};
}
export function excludeGuideObjects(index,ids){const excluded=new Set(ids);return {x:index.x.filter(point=>!excluded.has(point.id)),y:index.y.filter(point=>!excluded.has(point.id))};}

export function moveWithGuides(box, delta, {index=null,tolerance=6,axes=['x','y']}={}) {
  const offset = {...delta};
  const bounds = {...box,x:box.x+delta.x,y:box.y+delta.y};
  const point = {x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2};
  const guides = [];
  for (const axis of axes) {
    if (!index) break;
    const cross = axis==='x'?'y':'x', size = axis==='x'?'width':'height';
    let best = null;
    for (const edge of [0,.5,1]) {
      const at = bounds[axis]+bounds[size]*edge;
      for (const reference of nearby(index[axis],axis,at,tolerance)) {
        const correction = reference[axis]-at;
        const distance = Math.abs(correction), across = Math.abs(reference[cross]-point[cross]);
        if (!best || distance < best.distance-1e-8 || (Math.abs(distance-best.distance)<=1e-8 && across<best.across)) {
          best={correction,distance,across,reference};
        }
      }
    }
    if (best) {
      offset[axis]+=best.correction;
      point[axis]=best.reference[axis];
      guides.push({axis,reference:best.reference});
    }
  }
  return {offset,point,guides,bounds:{...box,x:box.x+offset.x,y:box.y+offset.y}};
}

export function resizeWithGuides(box,handle,delta,{lockAspect=false,index=null,tolerance=6}={}){
  const horizontal=/[ew]/.test(handle),vertical=/[ns]/.test(handle),corner=horizontal&&vertical;
  const anchor={x:box.x+(handle.includes('w')?box.width:0),y:box.y+(handle.includes('n')?box.height:0)};
  let sx=horizontal?Math.max(.01,1+(handle.includes('w')?-delta.x:delta.x)/Math.max(.001,box.width)):1;
  let sy=vertical?Math.max(.01,1+(handle.includes('n')?-delta.y:delta.y)/Math.max(.001,box.height)):1;
  if(lockAspect&&corner){const scale=Math.abs(sx-1)>Math.abs(sy-1)?sx:sy;sx=sy=scale;}
  const original={x:box.x+box.width*(handle.includes('w')?0:handle.includes('e')?1:.5),y:box.y+box.height*(handle.includes('n')?0:handle.includes('s')?1:.5)};
  let point={x:anchor.x+(original.x-anchor.x)*sx,y:anchor.y+(original.y-anchor.y)*sy},result={point,guides:[]};
  if(index){
    result=snapDrawingPoint(index,point,{start:lockAspect&&corner?anchor:null,constrain:lockAspect&&corner,tolerance,axes:[...(horizontal?['x']:[]),...(vertical?['y']:[])]});
    if(horizontal&&Math.abs(original.x-anchor.x)>.000001)sx=Math.max(.01,(result.point.x-anchor.x)/(original.x-anchor.x));
    if(vertical&&Math.abs(original.y-anchor.y)>.000001)sy=Math.max(.01,(result.point.y-anchor.y)/(original.y-anchor.y));
    if(lockAspect&&corner)sy=sx;
    point={x:anchor.x+(original.x-anchor.x)*sx,y:anchor.y+(original.y-anchor.y)*sy};
  }
  return {sx,sy,anchor,point,guides:result.guides,target:result.target,bounds:{x:anchor.x+(box.x-anchor.x)*sx,y:anchor.y+(box.y-anchor.y)*sy,width:box.width*sx,height:box.height*sy}};
}
