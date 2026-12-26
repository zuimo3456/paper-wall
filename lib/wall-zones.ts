import type {Paper,SavedItem} from "./wall-model.ts";
import {paperBounds, type Bounds, type Position} from "./paper-placement.ts";

export type ZonePaper = Paper & SavedItem;
export type Size={width:number;height:number};
export type ZoneFrame=Bounds & {name:string;papers:ZonePaper[];boxes:Bounds[];folded:boolean};
export const gutter=20, rail=64;
export function zoneFrames(papers:ZonePaper[],sizes:Map<string,Size>,folds:Set<string>,positions?:Map<string,Position>|null){
  const groups=new Map<string,ZoneFrame>();
  for(const p of papers){
    if(!p.zone || p.archivedAt!==null)continue;
    const size=sizes.get(p.id)??{width:304,height:400};
    const box=paperBounds(positions?.get(p.id)??p,size.width,size.height,p.tilt);
    let group=groups.get(p.zone);
    if(!group){
      group={name:p.zone,left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity,papers:[],boxes:[],folded:!positions&&folds.has(p.zone)};
      groups.set(p.zone,group);
    }
    group.papers.push(p);group.boxes.push(box);
    group.left=Math.min(group.left,box.left-gutter);
    group.top=Math.min(group.top,box.top-rail);
    group.right=Math.max(group.right,box.right+gutter);
    group.bottom=Math.max(group.bottom,box.bottom+gutter);
  }
  for(const group of groups.values())if(group.folded){
    group.right=group.left+350;group.bottom=group.top+62;
  }
  return [...groups.values()];
}

// Group motion uses one constrained delta, preserving spacing even at the wall edge.
export function groupDelta(papers:ZonePaper[],dx:number,dy:number){
  let left=-Infinity,top=-Infinity,right=Infinity,bottom=Infinity;
  for(const p of papers){
    left=Math.max(left,-3000-p.x);right=Math.min(right,6000-p.x);
    top=Math.max(top,-3000-p.y);bottom=Math.min(bottom,6000-p.y);
  }
  return {x:Math.min(right,Math.max(left,dx)),y:Math.min(bottom,Math.max(top,dy))};
}
export function zoneAt(frames:ZoneFrame[],point:Position,draggedId:string){
  let best:ZoneFrame|undefined,distance=Infinity;
  for(const z of frames){
    if(point.x<z.left||point.x>z.right||point.y<z.top||point.y>z.bottom)continue;
    // Existing free-form walls may have intersecting group outlines.
    // Prefer the title, then the nearest actual sheet, never the dragged sheet itself.
    if(point.y<z.top+rail&&point.x<z.left+350)return z;
    z.boxes.forEach((b,i)=>{
      if(z.papers[i].id===draggedId)return;
      const d=Math.hypot(Math.max(b.left-point.x,0,point.x-b.right),Math.max(b.top-point.y,0,point.y-b.bottom));
      if(d<distance){distance=d;best=z;}
    });
  }
  return best;
}
export type ZoneChange={before:ZonePaper;after:Paper};
export function zoneUndo(changes:ZoneChange[],current:SavedItem[]):ZoneChange[]|null{
  const byId=new Map(current.map(x=>[x.id,x]));
  const result:ZoneChange[]=[];
  for(const {before,after} of changes){
    const p=byId.get(before.id);
    if(!p||p.kind!=="paper"||p.archivedAt!==null||p.x!==after.x||p.y!==after.y||(p.zone||"")!==(after.zone||""))return null;
    const {revision,updatedAt,...data}=p;
    result.push({before:p,after:{...data,x:before.x,y:before.y,zone:before.zone||""}});
  }
  return result;
}
