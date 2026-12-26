import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type RefObject,type PointerEvent} from "react";
import {ChevronDown,GripVertical,Pencil,Scan} from "lucide-react";
import {groupDelta,zoneFrames,type ZoneFrame,type ZonePaper,type Size} from "../lib/wall-zones";
import type {Position} from "../lib/paper-placement";
import type {SavedItem} from "../lib/wall-model";
import "./wall-zones.css";

export function useZones(host:RefObject<HTMLDivElement|null>,items:SavedItem[],account:string|undefined,enabled:boolean,positions:Map<string,Position>|null){
  const key="paperwall.folds.v1:"+encodeURIComponent(account??"");
  const [folds,setFolds]=useState<Set<string>>(()=>{
    try{if(account)return new Set(JSON.parse(localStorage.getItem(key)??"[]"));}catch{}
    return new Set();
  });
  function fold(name:string,closed:boolean){
    setFolds(prev=>{
      if(prev.has(name)===closed)return prev;
      const next=new Set(prev);if(closed)next.add(name);else next.delete(name);
      return next;
    });
  }
  useEffect(()=>{if(account)try{localStorage.setItem(key,JSON.stringify([...folds]));}catch{/* View state only. */}},[folds,key,account]);
  const [sizes,setSizes]=useState(()=>new Map<string,Size>());
  useLayoutEffect(()=>{
    const root=host.current;
    if(!root||!enabled)return;
    const cards=[...root.querySelectorAll<HTMLElement>(":scope > .flow-paper")];
    function measure(){
      const next=new Map(cards.map(el=>[el.dataset.paperId!,{width:el.offsetWidth,height:el.offsetHeight}]));
      setSizes(prev=>prev.size===next.size&&[...next].every(([id,size])=>prev.get(id)?.width===size.width&&prev.get(id)?.height===size.height)?prev:next);
    }
    measure();
    const observer=new ResizeObserver(measure);
    for(const card of cards)observer.observe(card);
    return ()=>observer.disconnect();
  },[host,items,enabled]);
  const frames=useMemo(()=>enabled?zoneFrames(items.filter((p):p is ZonePaper=>p.kind==="paper"),sizes,folds,positions):[],[enabled,items,sizes,folds,positions]);
  return {frames,fold,folds};
}

type Drag={id:number;x:number;y:number;scale:number;nodes:HTMLElement[];zone:ZoneFrame;delta:Position;active:boolean};
export function ZoneLayer({frames,scale,hover,locked,onMove,onFold,onFocus,onRename,dragging}:{
  frames:ZoneFrame[];scale:number;hover:string|null;locked:boolean;dragging:RefObject<boolean>;
  onMove:(zone:ZoneFrame,delta:Position)=>void;onFold:(name:string,closed:boolean)=>void;
  onFocus:(zone:ZoneFrame)=>void;onRename:(zone:ZoneFrame)=>void;
}){
  const drag=useRef<Drag|null>(null);
  const ignoreDouble=useRef(0);
  function cancel(){
    const g=drag.current;if(!g)return;
    for(const node of g.nodes){node.style.removeProperty("translate");node.classList.remove("zone-moving");}
    drag.current=null;dragging.current=false;
  }
  useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape")cancel();};
    window.addEventListener("blur",cancel);window.addEventListener("keydown",escape);
    document.addEventListener("visibilitychange",cancel);
    return ()=>{cancel();window.removeEventListener("blur",cancel);window.removeEventListener("keydown",escape);document.removeEventListener("visibilitychange",cancel);};
  },[]);
  function start(e:PointerEvent<HTMLButtonElement>,zone:ZoneFrame){
    if(locked||e.button!==0||drag.current)return;
    e.preventDefault();e.stopPropagation();
    const frame=e.currentTarget.closest<HTMLElement>(".zone-frame")!;
    const ids=new Set(zone.papers.map(p=>p.id));
    const cards=[...frame.parentElement!.querySelectorAll<HTMLElement>(":scope > .flow-paper")].filter(n=>ids.has(n.dataset.paperId!));
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,nodes:[frame,...cards],scale,zone,active:false,delta:{x:0,y:0}};
    dragging.current=true;
  }
  function move(e:PointerEvent<HTMLButtonElement>){
    const g=drag.current;if(!g||e.pointerId!==g.id)return;
    if(e.pointerType==="mouse"&&!e.buttons){cancel();return;}
    const dx=e.clientX-g.x,dy=e.clientY-g.y;
    if(!g.active&&Math.hypot(dx,dy)<5)return;
    if(!g.active)for(const node of g.nodes)node.classList.add("zone-moving");
    g.active=true;
    g.delta=groupDelta(g.zone.papers,Math.round(dx/g.scale),Math.round(dy/g.scale));
    for(const node of g.nodes)node.style.translate=g.delta.x+"px "+g.delta.y+"px";
  }
  function end(e:PointerEvent<HTMLButtonElement>){
    const g=drag.current;if(!g||e.pointerId!==g.id)return;
    cancel();
    if(g.active&&(g.delta.x||g.delta.y)){
      ignoreDouble.current=performance.now()+350;
      onMove(g.zone,g.delta);
    }
  }
  return <>{frames.map(zone=>{
    const {name,folded}=zone;
    const hue=[215,164,266,29,194][Array.from(name).reduce((sum,c)=>sum+c.codePointAt(0)!,0)%5];
    return <section key={name} role="group" aria-label={"分区："+name}
      className={"zone-frame"+(folded?" folded":"")+(hover===name?" drop-here":"")}
      style={{left:zone.left,top:zone.top,width:zone.right-zone.left,height:zone.bottom-zone.top,"--hue":hue} as CSSProperties}>
      <div className="zone-rail">
        <button className="zone-toggle" aria-expanded={!folded} aria-label={(folded?"展开分区：":"折叠分区：")+name} onClick={()=>onFold(name,!folded)}><ChevronDown size={17}/></button>
        <button className="zone-handle" title={name+" · 拖动分区，双击聚焦"} aria-label={"移动分区："+name}
          onPointerDown={e=>start(e,zone)} onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={cancel} onPointerUp={end}
          onDoubleClick={()=>{if(performance.now()>ignoreDouble.current)onFocus(zone);}}
          onClick={e=>{if(e.detail===0)onFocus(zone);}}>
          <span className="zone-marker"/><strong>{name}</strong><small>{zone.papers.length}</small><GripVertical size={15}/>
        </button>
        <button aria-label={"重命名分区："+name} title="重命名" onClick={()=>onRename(zone)}><Pencil size={15}/></button>
        <button aria-label={"聚焦分区："+name} title="聚焦分区" onClick={()=>onFocus(zone)}><Scan size={17}/></button>
      </div>
      {hover===name&&<div className="drop-tag">松开加入「{name}」</div>}
    </section>;
  })}</>;
}
