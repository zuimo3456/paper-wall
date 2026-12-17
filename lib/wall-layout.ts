import {paperBounds, type Bounds, type Position} from "./paper-placement.ts";
import type {Paper} from "./wall-model.ts";

export type Move={id:string;from:Position;to:Position};
type Sheet=Pick<Paper,"x"|"y"|"tilt"|"id"|"zone">&{height:number;width:number};

export function fitBounds(boxes:Bounds[],width:number,height:number){
  const left=Math.min(...boxes.map(b=>b.left)),top=Math.min(...boxes.map(b=>b.top));
  const w=Math.max(...boxes.map(b=>b.right))-left,h=Math.max(...boxes.map(b=>b.bottom))-top;
  const padding=width<650?14:30;
  // Leave space for the dock. Overview can shrink below the interactive zoom floor.
  const scale=Math.min(Math.max(1,width-2*padding)/w,Math.max(1,height-110)/h,1);
  return {scale,x:(width-w*scale)/2-left*scale,y:padding-top*scale};
}

// Position the tilted outlines rather than the unrotated rectangles.
// Keep each zone together in reading order. Never clamp two papers to the same edge.
export function arrangePapers(sheets:Sheet[],recent:Bounds,columns:number){
  const grouped=new Map<string,Sheet[]>();
  for(const s of sheets){
    const key=s.zone||"";
    if(!grouped.has(key))grouped.set(key,[]);
    grouped.get(key)!.push(s);
  }
  const moves:Move[]=[],boxes=[recent];
  let x=recent.right+36,y=recent.top,rowBottom=y,count=0;
  for(const group of grouped.values()){
    for(const s of group){
      if(count>=columns){x=recent.right+36;y=rowBottom+42;count=0;}
      const box=paperBounds({x:0,y:0},s.width,s.height,s.tilt);
      const to={x:Math.ceil(x-box.left),y:Math.ceil(y-box.top)};
      if(Object.values(to).some(n=>n< -2800||n>5800||!Number.isFinite(n)))return null;
      const placed=paperBounds(to,s.width,s.height,s.tilt);
      boxes.push(placed);moves.push({id:s.id,from:{x:s.x,y:s.y},to});
      rowBottom=Math.max(rowBottom,placed.bottom);x=placed.right+34;count++;
    }
    x+=26;
  }
  return {moves,boxes};
}
