"use client";

import {FocusSession} from "./focus-session";
import {Focus,Copy,ArrowRight} from "lucide-react";
import {duplicateSteps,insertLines,templates} from "../lib/focus-tools";
import {ZoneLayer,useZones} from "./wall-zones";
import {zoneAt,zoneUndo,type ZoneChange,type ZoneFrame} from "../lib/wall-zones";
import {useRecovery,useQuickDraft} from "./editor-recovery";
import {editorDraft,type Fields} from "../lib/editor-drafts";
import {PaperwallBrand} from "./paperwall-brand";
import { useState, useRef, useEffect, useLayoutEffect, useEffectEvent, useCallback, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { withoutServerFields, RECENT_LAYOUT_ID, type SavedItem, type SavedContentItem, type WallLayout, type WallItem, type Paper, type Todo } from "../lib/wall-model";
import { installPaperMotion, liftedPaperAt, dragPaperMotion, releasePaper, peelPaper, warmTouchPaperMotion, visiblePaperBounds } from "../lib/paper-motion";
import {installWallGlass} from "../lib/wall-glass";
import { newId } from "../lib/new-id";
import {createRoot} from "react-dom/client";
import {flushSync} from "react-dom";
import {paperBounds,findEmptyPosition,type Bounds,type Position} from "../lib/paper-placement";
import {BookOpen, LayoutGrid, Scan, ChevronLeft, ChevronRight, GripVertical, Search, X, Undo2} from "lucide-react";
import {arrangePapers, fitBounds, type Move} from "../lib/wall-layout";
import {animateArchive} from "../lib/wall-archive";
import type {WallSource} from "../lib/wall-source";
import {wallSurfaceStyle,zoomAt,type View} from "../lib/wall-camera";
const ITEMS_URL=(import.meta.env.VITE_WALL_API_BASE||"").replace(/\/$/,"")+"/api/items";

const emptySteps=()=>Array.from({length:3},()=>({id:newId(),text:"",done:false}));
type Editor = { seedTitle?:string;seedFile?:ReturnType<typeof editorDraft>|null; mode: "todo" | "paper"; original?: SavedContentItem; at?: {x:number;y:number} };
type PaperItem = SavedItem & Paper;
type TodoItem = SavedItem & Todo;
type IconName = "plus" | "archive" | "close" | "minus" | "home" | "edit" | "undo" | "check" | "refresh" | "download" | "arrow" | "move";
const paths: Record<IconName,string> = {
  move:"M12 2v20M2 12h20m-7-7-3-3-3 3m6 14-3 3-3-3M5 9l-3 3 3 3m14-6 3 3-3 3",
  plus:"M12 5v14M5 12h14", archive:"M4 8h16v12H4zM3 4h18v4H3zM9 12h6", close:"m6 6 12 12M6 18 18 6", minus:"M5 12h14",
  home:"m3 11 9-8 9 8M6 10v10h12V10M10 20v-6h4v6",edit:"m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-4-4L5 15z",undo:"M4 9h10a6 6 0 0 1 0 12M4 9l5-5M4 9l5 5",
  check:"m5 12 4 4L19 6", refresh:"M20 7v5h-5M4 17v-5h5M5.4 7a8 8 0 0 1 13-2L20 8M4 16l1.6 3a8 8 0 0 0 13-2",download:"M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",arrow:"M12 4v15m-5-5 5 5 5-5",
};
function Icon({name,size=18}:{name:IconName;size?:number}) {return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;}
function IconButton({label,name,onClick,disabled,className=""}:{label:string;name:IconName;onClick:()=>void;disabled?:boolean;className?:string}) {return <button type="button" className={`icon-button ${className}`} title={label} aria-label={label} onClick={onClick} disabled={disabled}><Icon name={name}/></button>;}
const clamp = (n:number,min:number,max:number)=>Math.max(min,Math.min(max,n));
const paperColors = [{id:"linen",label:"米白"},{id:"butter",label:"浅黄"},{id:"sage",label:"鼠尾草绿"},{id:"rose",label:"淡粉"}] as const;
const now = () => Date.now();
const paperTilt=()=>(Math.random()-.5)*2.4;
function today() {return new Intl.DateTimeFormat("zh-CN",{month:"long",day:"numeric",weekday:"long"}).format(new Date());}

export default function Wall({help,accountControls,onUnauthorized,dataSource,syncLabel,syncControl,accountId,zonesEnabled=true}:{help?:(create:()=>void)=>ReactNode;zonesEnabled?:boolean;accountControls?:ReactNode;onUnauthorized?:()=>void;dataSource?:WallSource;syncLabel?:string;syncControl?:ReactNode;accountId?:string;}={}) {
  const unauthorizedRef=useRef(onUnauthorized);
  const [items,setItems]=useState<SavedItem[]>([]);
  const itemsRef=useRef(items);
  const [loaded,setLoaded]=useState(false);
  const [sync,setSync]=useState<"loading"|"saved"|"error"|"saving">("loading");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState<{text:string;undo?:()=>void}|null>(null);
  const [pending,setPending]=useState<Set<string>>(new Set());
  const pendingRef=useRef(new Set<string>());
  const [editor,setEditor]=useState<Editor|null>(null);
  const editorRef=useRef(editor);
  const [indexOpen,setIndexOpen]=useState(false);
  const [inFocus,setInFocus]=useState(false);
  const [reading,setReading]=useState<string|null>(null);
  const reader=useRef<HTMLDivElement>(null);
  const [draft,setDraft]=useState<{moves:Move[];camera:View;stamp:string}|null>(null);
  const [previousLayout,setPreviousLayout]=useState<Move[]>([]);
  const [arranging,setArranging]=useState(false);
  const busyLayout=useRef(false);
  const positions=draft?new Map(draft.moves.map(m=>[m.id,m.to])):null;
  const originRect=useRef<DOMRect|null>(null);
  const [archiveOpen,setArchiveOpen]=useState(false);
  const {value:quickTodo,change:setQuickTodo,failed:quickFailed}=useQuickDraft(accountId);
  const [quickBusy,setQuickBusy]=useState(false);
  const quickBusyRef=useRef(false);
  const [date,setDate]=useState("");
  const [view,setView]=useState<View>({x:0,y:0,scale:1});
  const viewRef=useRef(view);
  useLayoutEffect(()=>{
    viewRef.current=view;editorRef.current=editor;itemsRef.current=items;unauthorizedRef.current=onUnauthorized;
  },[view,editor,items,onUnauthorized]);
  const viewport=useRef<HTMLDivElement>(null);
  const plane=useRef<HTMLDivElement>(null);
  const zoneDrag=useRef(false);
  const spatial=zonesEnabled&&!!dataSource?.saveBatch;
  const {frames,fold,folds}=useZones(plane,items,accountId,spatial,positions);
  const [rename,setRename]=useState<ZoneFrame|null>(null);
  const [targetZone,setTargetZone]=useState<string|null>(null);
  const [releaseZone,setReleaseZone]=useState<"idle"|"available"|"over">("idle");
  const releaseRef=useRef<HTMLDivElement>(null);
  function inRelease(e:ReactPointerEvent<HTMLElement>){
    const r=releaseRef.current?.getBoundingClientRect();
    return !!r&&e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;
  }
  const [zoneBusy,setZoneBusy]=useState(false);
  const writingZone=useRef(false);
  function visibleBounds(){
    if(!frames.length)return occupiedBounds();
    const all=occupiedBounds();
    const loose=itemsRef.current.filter((i):i is PaperItem=>i.kind==="paper"&&!i.archivedAt);
    return [all[0],...all.slice(1).filter((_,i)=>!loose[i]?.zone),...frames];
  }
  function focusZone(frame:ZoneFrame){
    const rect=viewport.current?.getBoundingClientRect();if(!rect)return;
    fold(frame.name,false);
    const extent=frame.folded?{...frame,right:Math.max(...frame.boxes.map(b=>b.right))+20,bottom:Math.max(...frame.boxes.map(b=>b.bottom))+20}:frame;
    const next=fitBounds([extent],rect.width,rect.height);
    next.y+=Math.max(0,(rect.height-110-(extent.bottom-extent.top)*next.scale)/2-30);
    if(plane.current&&!matchMedia("(prefers-reduced-motion: reduce)").matches){
      const v=viewRef.current;
      const transform=(at:View)=>"translate("+at.x+"px,"+at.y+"px) scale("+at.scale+")";
      const animation=plane.current.animate([{transform:transform(v)},{transform:transform(next)}],
        {duration:340,easing:"cubic-bezier(.2,.75,.25,1)"});
      const stop=()=>animation.cancel(),host=viewport.current!;
      host.addEventListener("wheel",stop,{once:true});
      host.addEventListener("pointerdown",stop,{once:true});
      animation.finished.catch(()=>{}).finally(()=>{
        host.removeEventListener("wheel",stop);host.removeEventListener("pointerdown",stop);
      });
    }
    setView(next);
  }
  async function zoneCommit(changes:ZoneChange[],message:string,canUndo=true){
    if(!changes.length||!dataSource?.saveBatch||writingZone.current||pendingRef.current.size)return false;
    writingZone.current=true;setZoneBusy(true);++readSeq.current;
    for(const c of changes)pendingRef.current.add(c.before.id);
    setPending(new Set(pendingRef.current));
    try{
      const next=await dataSource.saveBatch(changes);
      acceptSnapshot(next);setError("");
      setNotice({text:message,undo:canUndo?()=>{
        const reverse=zoneUndo(changes,itemsRef.current);
        if(!reverse){setError("纸张的位置或分区已变化，为保护新修改，未撤销。");return;}
        void zoneCommit(reverse,"已撤销分区操作",false);
      }:undefined});
      return true;
    }catch(e){
      setError(e instanceof Error?e.message:"无法保存本次分区修改。");return false;
    }finally{
      for(const c of changes)pendingRef.current.delete(c.before.id);
      setPending(new Set(pendingRef.current));writingZone.current=false;setZoneBusy(false);
    }
  }
  function paperData(item:PaperItem):Paper{return withoutServerFields(item) as Paper;}
  function moveZone(zone:ZoneFrame,delta:Position){
    const changes=zone.papers.map(before=>({before,after:{...paperData(before),x:before.x+delta.x,y:before.y+delta.y}}));
    void zoneCommit(changes,"已移动「"+zone.name+"」的 "+changes.length+" 张纸");
  }
  async function renameZone(zone:ZoneFrame,name:string){
    const changes=zone.papers.map(before=>({before,after:{...paperData(before),zone:name}}));
    if(await zoneCommit(changes,"分区已改名为「"+name+"」")){
      fold(zone.name,false);fold(name,zone.folded);
    }
    setRename(null);
  }
  function zoneUnderPointer(e:ReactPointerEvent<HTMLElement>,id:string){
    if(id===RECENT_LAYOUT_ID||!frames.length)return;
    const rect=viewport.current!.getBoundingClientRect(),v=viewRef.current;
    return zoneAt(frames,{x:(e.clientX-rect.left-v.x)/v.scale,y:(e.clientY-rect.top-v.y)/v.scale},id);
  }
  function showDrop(at:Position,node:HTMLElement){
    const v=viewRef.current,host=viewport.current!;
    const x=at.x*v.scale+v.x,y=at.y*v.scale+v.y;
    const w=node.offsetWidth*v.scale,h=node.offsetHeight*v.scale;
    if(x<0||y<0||x+w>host.clientWidth||y+h>host.clientHeight-75){
      setView({...v,x:v.x+clamp(x,20,Math.max(20,host.clientWidth-20-w))-x,
        y:v.y+clamp(y,55,Math.max(55,host.clientHeight-92-h))-y});
    }
  }
  function placeInZone(p:Paper,zone:ZoneFrame){
    const node=plane.current?.querySelector<HTMLElement>('[data-paper-id="'+p.id+'"]');
    const b=paperBounds({x:0,y:0},node?.offsetWidth||304,node?.offsetHeight||410,p.tilt);
    const occupied=occupiedBounds(p.id);
    const v=viewRef.current,host=viewport.current!;
    const left=Math.min(...zone.boxes.map(a=>a.left)),right=Math.max(...zone.boxes.map(a=>a.right));
    const bottom=Math.max(...zone.boxes.map(a=>a.bottom));
    const center={x:(left+right-b.left-b.right)/2,y:zone.top+64-b.top};
    const candidates=[
      {...center,x:right+34-b.left},{...center,x:left-34-b.right},
      {...center,x:left-b.left,y:bottom+36-b.top},center
    ];
    const score=(at:Position)=>{
      const x1=(at.x+b.left)*v.scale+v.x,x2=(at.x+b.right)*v.scale+v.x;
      const y1=(at.y+b.top)*v.scale+v.y,y2=(at.y+b.bottom)*v.scale+v.y;
      const clip=Math.max(0,-x1)+Math.max(0,-y1)+Math.max(0,x2-host.clientWidth)+Math.max(0,y2-host.clientHeight+80);
      const gap=Math.hypot(Math.max(left-at.x-b.right,at.x+b.left-right,0),Math.max(zone.top+64-at.y-b.bottom,at.y+b.top-bottom,0));
      return clip+gap*v.scale;
    };
    const options=candidates.map(at=>findEmptyPosition(b,occupied,at)).filter(at=>at!==null);
    return options.sort((a,b)=>score(a)-score(b))[0]??null;
  }
  const gesture=useRef<{id:string;startX:number;startY:number;origX:number;origY:number;element:HTMLElement;moved:boolean;dx:number;dy:number;lastX:number;lastY:number;lastTime:number}|null>(null);
  const points=useRef(new Map<number,{x:number;y:number}>());
  const pan=useRef<{view:View;point:{x:number;y:number};distance:number;count:number}|null>(null);
  const touchCamera=useRef(false);
  const suppressClickUntil=useRef(0);
  const [dragging,setDragging]=useState(false);
  const [wallPanMode,setWallPanMode]=useState(false);
  const [activePaper,setActivePaper]=useState<string|null>(null);
  const readSeq=useRef(0);
  const initialView=useRef(false);
  const [firstRead,setFirstRead]=useState(!dataSource);
  const placementQueue=useRef<Promise<void>>(Promise.resolve());
  useEffect(()=>{if(plane.current)return installPaperMotion(plane.current);},[]);
  useEffect(()=>{if(plane.current)return installWallGlass(plane.current,visiblePaperBounds);},[]);
  useEffect(()=>{
    if(!loaded||!plane.current)return;
    const timer=window.setTimeout(()=>{if(plane.current)warmTouchPaperMotion(plane.current);},280);
    return()=>window.clearTimeout(timer);
  },[loaded,items]);

  // Status changes and polling often deliver an unchanged snapshot.
  // Reuse the rendered wall so its observers and paper textures stay warm.
  const acceptSnapshot=useCallback((next:SavedItem[])=>{
    const current=itemsRef.current;
    if(current.length!==next.length||next.some((x,i)=>x.id!==current[i].id||x.revision!==current[i].revision||x.updatedAt!==current[i].updatedAt)){
      itemsRef.current=next;setItems(next);
    }
    setLoaded(true);
  },[]);
  const refresh=useCallback(async(quiet=false)=>{
    if(pendingRef.current.size || gesture.current || zoneDrag.current) return;
    const seq=++readSeq.current;
    try {
      if(!quiet) setSync("loading");
      let data:{items:SavedItem[];error?:string};
      if(dataSource)data={items:await dataSource.read()};
      else{
        const response=await fetch(ITEMS_URL,{cache:"no-store"});
        if(response.status===401){unauthorizedRef.current?.();throw new Error("请重新登录");}
        data=await response.json() as {items:SavedItem[];error?:string};
        if(!response.ok)throw new Error(data.error || "无法读取墙面");
      }
      if(seq!==readSeq.current || pendingRef.current.size || gesture.current || zoneDrag.current)return;
      acceptSnapshot(data.items);setFirstRead(true);setSync("saved");setError("");return data.items as SavedItem[];
    } catch(e) {setSync("error");setError(e instanceof Error?e.message:"无法连接，请重试");}
  },[dataSource,acceptSnapshot]);

  useEffect(()=>{
    if(!dataSource)return;
    const update=()=>{const seq=readSeq.current;void dataSource.snapshot().then(next=>{
      if(seq!==readSeq.current||pendingRef.current.size||gesture.current||zoneDrag.current)return;
      acceptSnapshot(next);
    }).catch(()=>{});};
    update();return dataSource.subscribe(update);
  },[dataSource,acceptSnapshot]);

  useEffect(()=>{
    const startWindow=window.requestAnimationFrame(()=>{setDate(today());void refresh();});
    const timer=setInterval(()=>{if(document.visibilityState==="visible")void refresh(true);},7000);
    const onVisible=()=>{if(document.visibilityState==="visible")void refresh(true);};
    window.addEventListener("focus",onVisible);window.addEventListener("online",onVisible);document.addEventListener("visibilitychange",onVisible);
    return ()=>{cancelAnimationFrame(startWindow);clearInterval(timer);window.removeEventListener("focus",onVisible);window.removeEventListener("online",onVisible);document.removeEventListener("visibilitychange",onVisible);};
  },[refresh]);
  useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(null),6500);return()=>clearTimeout(timer);},[notice]);

  useEffect(()=>{
    const cancel=()=>{setReleaseZone("idle");setTargetZone(null);const g=gesture.current;if(g){gesture.current=null;g.element.classList.remove("is-dragging");g.element.style.left=`${g.origX}px`;g.element.style.top=`${g.origY}px`;releasePaper(g.element);}points.current.clear();pan.current=null;touchCamera.current=false;setDragging(false);};
    const hidden=()=>{if(document.hidden)cancel();};window.addEventListener("blur",cancel);document.addEventListener("visibilitychange",hidden);
    return()=>{window.removeEventListener("blur",cancel);document.removeEventListener("visibilitychange",hidden);};
  },[]);

  async function save(item:WallItem, revision?:number, original?:SavedItem):Promise<SavedItem|null> {
    if(pendingRef.current.has(item.id))return null;
    ++readSeq.current;
    pendingRef.current.add(item.id);setPending(new Set(pendingRef.current));setSync("saving");setError("");
    let conflict=false;
    try {
      const previous=itemsRef.current.find(i=>i.id===item.id);
      let data:{item:SavedItem;error?:string};
      if(dataSource)data={item:await dataSource.save(item,revision??previous?.revision??0,original??previous)};
      else{
        const response=await fetch(ITEMS_URL,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({item,revision:revision ?? previous?.revision ?? 0})});
        if(response.status===401){unauthorizedRef.current?.();throw new Error("请重新登录，本次操作尚未保存");}
        data=await response.json() as {item:SavedItem;error?:string};
        if(!response.ok){conflict=response.status===409;throw new Error(data.error || "保存失败，请重试");}
      }
      const current=itemsRef.current,found=current.some(i=>i.id===item.id),next=found?current.map(i=>i.id===item.id?data.item:i):[...current,data.item];itemsRef.current=next;setItems(next);
      setSync("saved");return data.item;
    } catch(e) {
      setSync("error");setError(e instanceof Error?e.message:"网络异常，本次操作尚未保存");return null;
    } finally {
      pendingRef.current.delete(item.id);setPending(new Set(pendingRef.current));
      if(pendingRef.current.size)setSync("saving");
      if(dataSource&&!pendingRef.current.size){const latest=await dataSource.snapshot();itemsRef.current=latest;setItems(latest);}
      if(conflict){const message="另一端刚刚修改了这项内容，已刷新墙面。请核对后重试。";const fresh=await refresh(true);const current=fresh?.find(i=>i.id===item.id);if(current&&current.kind!=="layout")setEditor(e=>e?.original?.id===item.id?{...e,original:current}:e);setNotice({text:message});}
    }
  }
  async function archive(item:SavedContentItem) {
    const element=item.kind==="paper"?plane.current?.querySelector<HTMLElement>('[data-paper-id="'+item.id+'"]'):null;
    const visible=reading===item.id?reader.current?.querySelector<HTMLElement>(".paper"):element;
    const animate=visible?animateArchive(visible):null;
    const saved=await save({...withoutServerFields(item),archivedAt:now()},item.revision);
    if(saved){animate?.();if(reading===item.id)setReading(null);}
    if(saved&&saved.kind!=="layout")setNotice({text:item.kind==="todo"?"完成了一件事，已收进归档。":"这张纸已收进归档。",undo:()=>{void restore(saved);}});
    return !!saved;
  }
  function placeInOrder<T>(operation:()=>Promise<T>):Promise<T>{
    const next=placementQueue.current.catch(()=>{}).then(operation);placementQueue.current=next.then(()=>{},()=>{});return next;
  }
  function occupiedBounds(excludeId?:string):Bounds[]{
    const nodes=[...(plane.current?.querySelectorAll<HTMLElement>(":scope > .paper")||[])],result:Bounds[]=[];
    const layout=itemsRef.current.find(i=>i.kind==="layout");
    if(excludeId!==RECENT_LAYOUT_ID){const node=nodes.find(n=>n.classList.contains("recent-paper"));result.push(paperBounds(layout?.kind==="layout"?layout:{x:56,y:62},node?.offsetWidth||326,node?.offsetHeight||378,-1.3));}
    for(const item of itemsRef.current){if(item.kind!=="paper"||item.archivedAt||item.id===excludeId)continue;const node=nodes.find(n=>n.dataset.paperId===item.id);result.push(paperBounds(item,node?.offsetWidth||304,node?.offsetHeight||400+item.stages.length*95,item.tilt));}
    return result;
  }
  async function freePosition(item:Paper):Promise<Position|null>{
    await document.fonts.ready;
    const container=document.createElement("div");container.className="placement-measure studio";container.inert=true;container.setAttribute("aria-hidden","true");document.body.appendChild(container);
    const root=createRoot(container);
    try{
      // Measure the exact same component, including wrapped title, note and
      // stage text, at this device's current font sizes and width.
      flushSync(()=>root.render(<FlowPaperCard item={item} disabled/>));
      const element=container.querySelector<HTMLElement>(".paper");if(!element||!element.offsetWidth||!element.offsetHeight)return null;
      return findEmptyPosition(paperBounds({x:0,y:0},element.offsetWidth,element.offsetHeight,item.tilt),occupiedBounds(item.id),item);
    }finally{flushSync(()=>root.unmount());container.remove();}
  }
  function focusPaper(item:Paper){
    const rect=viewport.current!.getBoundingClientRect(),scale=window.innerWidth<650?Math.min(1,(rect.width-50)/304):Math.max(.85,viewRef.current.scale);
    setActivePaper(item.id);setView({scale,x:rect.width/2-(item.x+152)*scale,y:65-item.y*scale});
  }
  async function clearRecentSpace(){
    await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
    const element=plane.current?.querySelector<HTMLElement>(".recent-paper");if(!element)return;
    const layout=itemsRef.current.find(i=>i.kind==="layout"),origin=layout?.kind==="layout"?layout:{x:56,y:62};
    const position=findEmptyPosition(paperBounds({x:0,y:0},element.offsetWidth,element.offsetHeight,-1.3),occupiedBounds(RECENT_LAYOUT_ID),origin);
    if(!position){setNotice({text:"近期事项周围没有足够空白，请腾出一些位置。"});return;}
    if(position.x===origin.x&&position.y===origin.y)return;
    const saved=await save({id:RECENT_LAYOUT_ID,kind:"layout",title:"近期事项位置",createdAt:layout?.createdAt??now(),archivedAt:null,...position},layout?.revision??0);
    if(saved){const width=viewport.current?.clientWidth||window.innerWidth,scale=width<650?Math.min(.93,(width-40)/326):viewRef.current.scale;setView({scale,x:(width<650?20:56)-position.x*scale,y:(width<650?24:62)-position.y*scale});}
  }
  async function restore(item:SavedContentItem) {
    await placeInOrder(async()=>{
      const fresh=await refresh(true);if(!fresh)return;flushSync(()=>setItems(fresh));
      const current=fresh.find(i=>i.id===item.id)||item;if(current.kind==="layout"||current.archivedAt===null)return;
      let payload=withoutServerFields(current);payload={...payload,archivedAt:null};
      if(payload.kind==="paper"){const at=await freePosition(payload);if(!at){setNotice({text:"墙面没有足够空白，请先腾出一些位置。"});return;}payload={...payload,...at};}
      const saved=await save(payload,current.revision);
      if(saved){if(saved.kind==="paper")focusPaper(saved);else await clearRecentSpace();setNotice({text:"已放回墙上的空白位置。"});}
    });
  }
  async function addTodo(e:FormEvent) {
    e.preventDefault();
    if(await captureTodo(quickTodo.trim()))setQuickTodo("");
  }
  async function captureTodo(title:string){
    if(!title||title.length>120||!loaded||quickBusyRef.current)return false;
    quickBusyRef.current=true;setQuickBusy(true);
    const item:Todo={kind:"todo",id:newId(),title,note:"",createdAt:now(),archivedAt:null};
    try{
      return await placeInOrder(async()=>{
        const fresh=await refresh(true);if(!fresh)return false;
        flushSync(()=>setItems(fresh));
        const result=await save(item,0);
        if(result)await clearRecentSpace();
        return !!result;
      });
    }finally{quickBusyRef.current=false;setQuickBusy(false);}
  }

  function layoutStamp(values:SavedItem[]){
    return JSON.stringify(values.filter(i=>i.archivedAt===null).map(i=>[i.id,i.revision]).sort());
  }
  function previewLayout(){
    if(!plane.current||!viewport.current||pendingRef.current.size||busyLayout.current)return;
    const nodes=Array.from(plane.current.querySelectorAll<HTMLElement>(":scope > .flow-paper"));
    const sheets=papers.map((p,i)=>({...p,width:nodes[i].offsetWidth,height:nodes[i].offsetHeight}));
    const {clientWidth:w,clientHeight:h}=viewport.current;
    const columns=Math.max(1,Math.min(6,Math.ceil(Math.sqrt(sheets.length*w/h))));
    const result=arrangePapers(sheets,occupiedBounds()[0],columns);
    if(!result){setNotice({text:"空间不足，请先把近期事项移向墙面中央。"});return;}
    setDraft({moves:result.moves,camera:fitBounds(result.boxes,w,h),stamp:layoutStamp(items)});
  }
  async function applyLayout(undo=false){
    if(busyLayout.current||(!undo&&!draft))return;
    const moves=undo?previousLayout:draft!.moves;
    busyLayout.current=true;setArranging(true);
    const applied:Move[]=[];
    let skipped=0;
    try{
      const fresh=await refresh(true);
      if(!fresh)return;
      if(!undo&&draft!.stamp!==layoutStamp(fresh)){
        setNotice({text:"墙面有更新，已取消这次预览，请重新整理。"});return;
      }
      if(spatial){
        const batch:ZoneChange[]=[];
        for(const move of moves){
          const p=fresh.find(i=>i.id===move.id);
          const start=undo?move.to:move.from,end=undo?move.from:move.to;
          if(!p||p.kind!=="paper"||p.archivedAt!==null||p.x!==start.x||p.y!==start.y){
            setNotice({text:"纸张已有新位置，未更改布局。"});return;
          }
          if(p.x===end.x&&p.y===end.y)continue;
          batch.push({before:p,after:{...paperData(p),...end}});applied.push(move);
        }
        if(batch.length&&await zoneCommit(batch,(undo?"已还原 ":"已整理 ")+batch.length+" 张纸",false)){
          setPreviousLayout(undo?[]:applied);
          if(!undo)setView(draft!.camera);
          else requestAnimationFrame(()=>fitAllLatest.current());
        }else if(!batch.length)setNotice({text:"纸张已在合适的位置。"});
        return;
      }
      for(const move of moves){
        const p=itemsRef.current.find(i=>i.id===move.id);
        const start=undo?move.to:move.from,end=undo?move.from:move.to;
        if(!p||p.kind!=="paper"||p.archivedAt!==null||p.x!==start.x||p.y!==start.y){skipped++;continue;}
        if(p.x===end.x&&p.y===end.y)continue;
        const saved=await save({...withoutServerFields(p),...end},p.revision);
        if(!saved){skipped++;continue;}
        applied.push(move);
      }
      if(applied.length||undo)setPreviousLayout(undo?[]:applied);
      setNotice({text:(undo?"已还原 ":"已整理 ")+applied.length+" 张纸"+(skipped?"，跳过 "+skipped+" 张已变化或未保存的纸":"")});
      requestAnimationFrame(fitAll);
    }finally{busyLayout.current=false;setArranging(false);setDraft(null);}
  }
  useEffect(()=>{
    if(!draft)return;
    const cancel=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!busyLayout.current)setDraft(null);};
    window.addEventListener("keydown",cancel);return()=>window.removeEventListener("keydown",cancel);
  },[draft]);
  useEffect(()=>{
    function shortcuts(e:KeyboardEvent){
      if(e.isComposing||e.altKey||!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=="k")return;
      if(!loaded||draft||gesture.current||pan.current||zoneDrag.current||document.querySelector('[role="dialog"],dialog[open]'))return;
      e.preventDefault();setIndexOpen(true);
    }
    window.addEventListener("keydown",shortcuts);
    return ()=>window.removeEventListener("keydown",shortcuts);
  },[draft,loaded]);
  function openReader(id:string){
    const source=Array.from(plane.current?.querySelectorAll<HTMLElement>(":scope > .paper")??[])
      .find(el=>(el.dataset.paperId||RECENT_LAYOUT_ID)===id);
    originRect.current=source?.getBoundingClientRect()??null;
    setIndexOpen(false);setReading(id);
  }
  function stepReader(direction:number){
    originRect.current=null;
    setReading(activeIds[(readIndex+direction+activeIds.length)%activeIds.length]);
  }
  useEffect(()=>{
    if(!reading||!reader.current)return;
    const host=reader.current,card=host.querySelector<HTMLElement>(".paper");
    if(!card)return;
    const next=card.querySelector<HTMLElement>(".stage-current");
    host.scrollTop=next&&next.offsetTop>host.clientHeight-100?Math.max(0,next.offsetTop-host.clientHeight*.4):0;
    const a=originRect.current,b=card.getBoundingClientRect();
    originRect.current=null;
    if(!matchMedia("(prefers-reduced-motion: reduce)").matches){
      const from=a?"translate("+(a.left-b.left)+"px,"+(a.top-b.top)+"px) scale("+a.width/b.width+")":"translateY(12px)";
      host.animate([{transform:from,opacity:.55},{transform:"none",opacity:1}],{duration:a?390:210,easing:"cubic-bezier(.2,.8,.2,1)"});
    }
  },[reading,editor]);
  function resetView() {
    const width=viewport.current?.clientWidth||window.innerWidth;
    const scale=width<650?Math.min(.93,(width-40)/326):1;
    const recent=itemsRef.current.find(i=>i.kind==="layout"),x=recent?.kind==="layout"?recent.x:56,y=recent?.kind==="layout"?recent.y:62;
    setView({x:(width<650?20:56)-x*scale,y:(width<650?24:62)-y*scale,scale});
  }
  const initialBounds=useEffectEvent(visibleBounds);
  useEffect(()=>{
    if(!loaded||initialView.current||(!firstRead&&!items.length))return;
    const id=requestAnimationFrame(()=>{
      initialView.current=true;
      const rect=viewport.current?.getBoundingClientRect();
      if(rect&&rect.width>=850){
        const bounds=initialBounds();
        const start=fitBounds(bounds,rect.width,rect.height);
        if(bounds.length>1&&start.scale>=(frames.length ? .46 : .72)&&(start.scale<1||frames.length>0)){setView(start);return;}
      }
      resetView();
    });
    return()=>cancelAnimationFrame(id);
  },[loaded,frames,firstRead,items.length]);
  function zoom(factor:number,anchor?:{x:number;y:number}) {
    const rect=viewport.current?.getBoundingClientRect();if(!rect)return;
    const a=anchor||{x:rect.width/2,y:rect.height/2};
    setView(v=>zoomAt(v,factor,a));
  }
  const fitAllLatest=useRef(()=>fitAll());
  useLayoutEffect(()=>{fitAllLatest.current=fitAll;});
  function fitAll() {
    const rect=viewport.current?.getBoundingClientRect();if(!rect)return;
    const bounds=visibleBounds(),full=fitBounds(bounds,rect.width,rect.height);
    if(rect.width<650&&rect.height>=450&&full.scale<.6){
      const camera=fitBounds(bounds,rect.width,rect.height*.4+90);
      const bottom=Math.max(...bounds.map(b=>b.bottom))*camera.scale+camera.y;
      setView({...camera,overviewTop:Math.round(rect.top+bottom+24)});
    }else setView(full);
  }
  useEffect(()=>{
    const el=viewport.current;if(!el)return;
    const wheel=(event:WheelEvent)=>{
      if((event.target as HTMLElement).closest("button,input,textarea,.modal,.todo-scroll"))return;
      event.preventDefault();
      if(!event.deltaY||el.inert||zoneDrag.current||gesture.current)return;
      const rect=el.getBoundingClientRect();
      const a={x:event.clientX-rect.left,y:event.clientY-rect.top};
      const factor=Math.exp(-event.deltaY*.0012);
      setView(v=>zoomAt(v,factor,a));
    };
    el.addEventListener("wheel",wheel,{passive:false});return()=>el.removeEventListener("wheel",wheel);
  },[]);

  function pointSummary(){const values=[...points.current.values()];const center={x:values.reduce((s,p)=>s+p.x,0)/values.length,y:values.reduce((s,p)=>s+p.y,0)/values.length};const distance=values.length>1?Math.hypot(values[0].x-values[1].x,values[0].y-values[1].y):0;return {center,distance,count:values.length};}
  function captureViewportDown(e:ReactPointerEvent<HTMLDivElement>){
    if(zoneDrag.current){e.stopPropagation();return;}
    touchStart(e);if(touchCamera.current)return;
    if(e.button===1||(wallPanMode&&e.button===0)){
      if(e.button===0&&(e.target as HTMLElement).closest("input,textarea,[contenteditable=true]"))return;
      startPan(e,true);
    }
  }
  function startPan(e:ReactPointerEvent<HTMLElement>,anywhere=false) {
    if(touchCamera.current)return;
    if(e.button!==0&&!(anywhere&&e.button===1))return;
    if(!anywhere&&(e.target as HTMLElement).closest(".paper,button,input,textarea"))return;
    // Pointer capture alone does not prevent a mouse drag from creating a text
    // selection. A second drag can then start native drag-and-drop and cancel us.
    e.preventDefault();
    if(anywhere)e.stopPropagation();
    if(e.pointerType==="mouse"){
      const selection=window.getSelection();
      if(selection?.rangeCount&&!selection.isCollapsed&&selection.getRangeAt(0).intersectsNode(e.currentTarget)){
        selection.removeAllRanges();
      }
      const active=document.activeElement;
      if(active instanceof HTMLElement&&e.currentTarget.contains(active))active.blur();
    }
    e.currentTarget.setPointerCapture(e.pointerId);points.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const p=pointSummary();pan.current={view:viewRef.current,point:p.center,distance:p.distance,count:p.count};setDragging(true);
  }
  function movePan(e:ReactPointerEvent<HTMLElement>) {
    if(!points.current.has(e.pointerId)||!pan.current)return;
    if(e.pointerType==="mouse"&&e.buttons===0){endPan(e);return;}
    points.current.set(e.pointerId,{x:e.clientX,y:e.clientY});const p=pointSummary(),initial=pan.current;
    const rect=viewport.current!.getBoundingClientRect();const scale=p.count>1&&initial.distance?clamp(initial.view.scale*p.distance/initial.distance,Math.min(initial.view.scale,.3),1.8):initial.view.scale;
    const ratio=scale/initial.view.scale;
    if(Math.hypot(p.center.x-initial.point.x,p.center.y-initial.point.y)>4)suppressClickUntil.current=now()+350;
    setView({scale,x:p.center.x-rect.left-(initial.point.x-rect.left-initial.view.x)*ratio,y:p.center.y-rect.top-(initial.point.y-rect.top-initial.view.y)*ratio});
  }
  function endPan(e:ReactPointerEvent<HTMLElement>) {
    points.current.delete(e.pointerId);if(points.current.size){const p=pointSummary();pan.current={view:viewRef.current,point:p.center,distance:p.distance,count:p.count};}else{pan.current=null;setDragging(false);}
  }
  function touchStart(e:ReactPointerEvent<HTMLDivElement>){
    if(e.pointerType!=="touch")return;
    points.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(points.current.size<2)return;
    const g=gesture.current;
    if(g){setTargetZone(null);setReleaseZone("idle");g.element.classList.remove("is-dragging");g.element.style.left=`${g.origX}px`;g.element.style.top=`${g.origY}px`;releasePaper(g.element);gesture.current=null;}
    e.currentTarget.setPointerCapture(e.pointerId);
    const p=pointSummary();pan.current={view:viewRef.current,point:p.center,distance:p.distance,count:p.count};
    touchCamera.current=true;setDragging(true);e.preventDefault();e.stopPropagation();
  }
  function touchMove(e:ReactPointerEvent<HTMLDivElement>){
    if(e.pointerType==="touch"&&touchCamera.current){e.preventDefault();e.stopPropagation();movePan(e);}
  }
  function touchEnd(e:ReactPointerEvent<HTMLDivElement>){
    if(e.pointerType!=="touch")return;
    if(touchCamera.current){e.preventDefault();e.stopPropagation();endPan(e);suppressClickUntil.current=now()+350;if(!points.current.size)touchCamera.current=false;}
    else if(!pan.current)points.current.delete(e.pointerId);
  }
  function startTopEdge(e:ReactPointerEvent<HTMLElement>,item?:PaperItem){
    if(readIndex>=0||mini)return;
    if(!(e.target instanceof Element)||e.target.closest("button,input,textarea,a,[contenteditable=true]"))return;
    const paper=e.currentTarget,rect=paper.getBoundingClientRect(),matrix=new DOMMatrix(getComputedStyle(paper).transform);
    const dx=(e.clientX-rect.left-rect.width/2)/viewRef.current.scale,dy=(e.clientY-rect.top-rect.height/2)/viewRef.current.scale;
    const localY=paper.offsetHeight/2-dx*matrix.b+dy*matrix.a;
    // Test the whole top band in paper coordinates, including its bare left
    // and right corners, rather than depending on the child header's box.
    if(localY>=-22&&localY<=54&&!liftedPaperAt(plane.current,e.clientX,e.clientY))startPaper(e,item);
  }
  function startPaper(e:ReactPointerEvent<HTMLElement>,item?:PaperItem) {
    const layout=itemsRef.current.find(i=>i.kind==="layout"),position=item||(layout?.kind==="layout"?layout:{id:RECENT_LAYOUT_ID,x:56,y:62});
    if(e.button!==0 || !loaded || pendingRef.current.has(position.id) || gesture.current || zoneDrag.current)return;
    e.preventDefault();e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);
    const el=e.currentTarget.closest(".paper") as HTMLElement;
    gesture.current={id:position.id,startX:e.clientX,startY:e.clientY,origX:position.x,origY:position.y,element:el,moved:false,dx:0,dy:0,lastX:0,lastY:0,lastTime:performance.now()};setActivePaper(position.id);
  }
  function movePaper(e:ReactPointerEvent<HTMLElement>) {
    const g=gesture.current;if(!g)return;e.stopPropagation();
    const dx=(e.clientX-g.startX)/viewRef.current.scale,dy=(e.clientY-g.startY)/viewRef.current.scale;
    g.dx=clamp(g.origX+dx,-2800,5800)-g.origX;g.dy=clamp(g.origY+dy,-2800,5800)-g.origY;
    if(Math.abs(dx)+Math.abs(dy)>4){
      const timestamp=performance.now(),elapsed=Math.max(8,timestamp-g.lastTime);
      dragPaperMotion(g.element,(g.dx-g.lastX)/elapsed,(g.dy-g.lastY)/elapsed);
      g.lastX=g.dx;g.lastY=g.dy;g.lastTime=timestamp;
      const target=zoneUnderPointer(e,g.id),current=itemsRef.current.find(i=>i.id===g.id);
      const releasing=current?.kind==="paper"&&!!current.zone&&inRelease(e);
      if(spatial&&current?.kind==="paper"&&current.zone)setReleaseZone(releasing?"over":"available");
      setTargetZone(!releasing&&current?.kind==="paper"&&target&&target.name!==current.zone?target.name:null);
      g.moved=true;g.element.classList.add("is-dragging");g.element.style.left=`${g.origX+g.dx}px`;g.element.style.top=`${g.origY+g.dy}px`;
    }
  }
  async function endPaper(e:ReactPointerEvent<HTMLElement>,cancel=false) {
    const g=gesture.current;if(!g)return;e.stopPropagation();gesture.current=null;g.element.classList.remove("is-dragging");releasePaper(g.element);
    const item=itemsRef.current.find(i=>i.id===g.id);
    setTargetZone(null);setReleaseZone("idle");
    if(g.moved&&!cancel){
      if(item?.kind==="paper"&&item.zone&&inRelease(e)){
        g.element.style.left=item.x+"px";g.element.style.top=item.y+"px";
        const b=paperBounds({x:0,y:0},g.element.offsetWidth,g.element.offsetHeight,item.tilt);
        const at=findEmptyPosition(b,[...occupiedBounds(item.id),...frames.filter(f=>f.name!==item.zone||f.papers.length>1)],item);
        if(!at){setNotice({text:"没有足够空白位置，纸张已放回原处。"});return;}
        if(await zoneCommit([{before:item,after:{...paperData(item),...at,zone:""}}],"已移至未分区"))showDrop(at,g.element);
        return;
      }
      const target=zoneUnderPointer(e,g.id);
      if(item?.kind==="paper"&&target&&target.name!==item.zone){
        const at=placeInZone(item,target);
        g.element.style.left=item.x+"px";g.element.style.top=item.y+"px";
        if(!at){setNotice({text:"没有足够空白位置，纸张已放回原处。"});return;}
        const change={before:item,after:{...paperData(item),...at,zone:target.name}};
        if(await zoneCommit([change],"已加入「"+target.name+"」")){
          fold(target.name,false);
          showDrop(at,g.element);
        }
        return;
      }
      const payload:Paper|WallLayout=g.id===RECENT_LAYOUT_ID
        ?{id:RECENT_LAYOUT_ID,kind:"layout",title:"近期事项位置",createdAt:item?.createdAt??now(),archivedAt:null,x:g.origX+g.dx,y:g.origY+g.dy}
        :{...withoutServerFields(item!),x:g.origX+g.dx,y:g.origY+g.dy} as Paper;
      const result=await save(payload,item?.revision??0);if(result)return;
    }
    const restorePosition=()=>{if(gesture.current?.element===g.element)return;const latest=itemsRef.current.find(i=>i.id===g.id);const position=latest&&(latest.kind==="paper"||latest.kind==="layout")?latest:{x:g.origX,y:g.origY};g.element.style.left=`${position.x}px`;g.element.style.top=`${position.y}px`;};
    restorePosition();requestAnimationFrame(restorePosition);
  }
  function newPaper(seedTitle="",point?:Position){
    const rect=viewport.current!.getBoundingClientRect(),v=viewRef.current;
    const x=((point?point.x-rect.left:rect.width*.62)-v.x)/v.scale-152;
    const y=((point?point.y-rect.top:rect.height*.22)-v.y)/v.scale-(point?42:0);
    let seedFile:ReturnType<typeof editorDraft>|null|undefined;
    if(seedTitle&&accountId){
      try{
        const file=editorDraft(accountId,"new-paper",localStorage);
        if(!file.latest)file.write({title:seedTitle,note:"",zone:"",color:"linen",stages:emptySteps()});
        seedFile=file;
      }catch{seedFile=null;}
    }
    setEditor({mode:"paper",seedTitle,seedFile,at:{x:clamp(x,-2800,5700),y:clamp(y,-2800,5700)}});
  }
  async function submitEditor(data:Fields,original?:SavedContentItem,copy=false) {
    if(!editor)return false;
    const sourceTodo=data.converting&&original?.kind==="todo"&&!copy?original:undefined;
    if(copy||sourceTodo)original=undefined;
    let title=data.title;
    if(copy&&editor.original?.kind==="paper"&&title===editor.original.title){
      const used=new Set(itemsRef.current.map(i=>i.title));
      for(let n=1;used.has(title);n++){
        const suffix=" · 副本"+(n===1?"":" "+n);
        const stem=data.title.slice(0,120-suffix.length).replace(/[\uD800-\uDBFF]$/,"").trimEnd();
        title=stem+suffix;
      }
    }
    const base={id:original?.id||newId(),title,note:data.note,createdAt:original?.createdAt||now(),archivedAt:original?.archivedAt??null};
    const item:WallItem=editor.mode==="todo"&&!data.converting?{...base,kind:"todo"}:{...base,kind:"paper",...(data.zone||original?.kind==="paper"&&original.zone?{zone:data.zone}:{}),color:data.color,stages:data.stages,x:original?.kind==="paper"?original.x:editor.at?.x??460,y:original?.kind==="paper"?original.y:editor.at?.y??82,tilt:original?.kind==="paper"?original.tilt:paperTilt()};
    if(item.kind==="paper"&&item.zone&&spatial)fold(item.zone,false);
    if(original){
      if(item.kind==="paper"&&original.kind==="paper"&&item.zone&&item.zone!==original.zone){
        const frame=frames.find(z=>z.name===item.zone);
        if(frame)Object.assign(item,placeInZone(item,frame));
      }
      const result=await save(item,original.revision,original);
      if(result)setEditor(null);
      return !!result;
    }

    return placeInOrder(async()=>{
      const fresh=await refresh(true);if(!fresh)return false;flushSync(()=>setItems(fresh));
      let payload=item;
      if(item.kind==="paper"){
        const frame=frames.find(z=>z.name===item.zone);
        const preferred=frame?{...item,x:Math.max(...frame.boxes.map(b=>b.right))+48,y:frame.papers[0].y}:item;
        const at=await freePosition(preferred);if(!at){setNotice({text:"墙面没有足够空白，请先腾出一些位置。"});return false;}payload={...item,...at};}
      if(sourceTodo&&payload.kind==="paper"){
        if(!dataSource?.convertTodo)throw new Error("当前环境暂不支持转换。");
        ++readSeq.current;
        const next=await dataSource.convertTodo(sourceTodo,payload);
        acceptSnapshot(next);setEditor(null);setReading(null);focusPaper(payload);
        setNotice({text:"已转为计划，原事项已收入归档盒。"});
        return true;
      }
      const result=await save(payload,0);
      if(result){if(copy)setReading(null);setEditor(null);if(result.kind==="paper")focusPaper(result);else if(result.kind==="todo")await clearRecentSpace();return true;}return false;
    });
  }
  async function toggleStage(item:PaperItem,stageId:string){
    const stages=item.stages.map(s=>s.id===stageId?{...s,done:!s.done}:s);
    const result=await save({...withoutServerFields(item),stages} as Paper,item.revision);
    if(result&&!inFocus&&stages.every(s=>s.done))setNotice({text:"每一步都完成了，可以把这张纸收进归档。"});
    return !!result;
  }
  function exportData(){
    const blob=new Blob([JSON.stringify({app:"纸上",version:1,exportedAt:new Date().toISOString(),items:itemsRef.current},null,2)],{type:"application/json"});
    const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=`纸上备份-${new Date().toISOString().slice(0,10)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  const todos=items.filter((i):i is TodoItem=>i.kind==="todo"&&!i.archivedAt).sort((a,b)=>a.createdAt-b.createdAt);
  const papers=items.filter((i):i is PaperItem=>i.kind==="paper"&&!i.archivedAt).sort((a,b)=>a.createdAt-b.createdAt);
  const archived=items.filter((i):i is SavedContentItem=>i.kind!=="layout"&&i.archivedAt!==null).sort((a,b)=>(b.archivedAt||0)-(a.archivedAt||0));
  const recent=items.find(i=>i.kind==="layout");
  const activeIds=[RECENT_LAYOUT_ID,...papers.map(p=>p.id)];
  const readIndex=reading?activeIds.indexOf(reading):-1;
  const sheet=papers[readIndex-1];
  const zones=Array.from(new Set(papers.map(p=>p.zone).filter((value):value is string=>!!value)));
  const statusText=syncLabel||(sync==="loading"?"正在打开墙面":sync==="saving"?"正在保存":sync==="error"?"连接中断":"已同步");
  const camera=draft?.camera??view;
  const mini=!!view.overviewTop&&!draft;
  const onOverviewResize=useEffectEvent(()=>{if(window.innerWidth>=650)resetView();else fitAll();});
  useEffect(()=>{
    if(!view.overviewTop)return;
    const resize=()=>onOverviewResize();
    window.addEventListener("resize",resize);
    return()=>window.removeEventListener("resize",resize);
  },[view.overviewTop]);
  const inbox=(
        <section draggable={false} className={`paper recent-paper ${activePaper===RECENT_LAYOUT_ID?"is-front":""}`} style={{left:recent?.kind==="layout"?recent.x:56,top:recent?.kind==="layout"?recent.y:62}} aria-label="近期事项" onPointerDownCapture={e=>startTopEdge(e)} onPointerMove={movePaper} onPointerUp={e=>void endPaper(e)} onPointerCancel={e=>void endPaper(e,true)} onLostPointerCapture={e=>void endPaper(e,true)}>
          <span className="tape tape-recent" title="拖动胶带或纸张上沿移动位置"/><div className="paper-drag-handle recent-heading" title="拖动上沿或左右角移动近期事项" aria-label="移动近期事项"><span className="eyebrow">INBOX</span><button className="read-button" aria-label="聚焦近期事项" onClick={()=>openReader(RECENT_LAYOUT_ID)}><Scan size={17}/></button><span className="grip-dots" aria-hidden="true">⠿</span></div>
          <h1>近期事项<span className="tiny-star">✳</span></h1><p className="paper-subtitle">{todos.length?todos.length+" 件待办":"随手记下要做的事"}</p><div className="pencil-line"/>
          <div className="todo-scroll">
            {!loaded?<div className="empty-todos"><span className="empty-circle"/><p>{sync==="error"?"墙面还没打开":"正在取下防尘布…"}</p>{sync==="error"?<button className="text-button" onClick={()=>void refresh()}>重新连接</button>:null}</div>:todos.length===0?<div className="empty-todos"><span className="empty-circle"/><p>暂时没有挂心的事</p><small>把接下来想做的，写在下面。</small></div>:todos.map(item=><div className={`todo-row ${pending.has(item.id)?"is-busy":""}`} key={item.id}><button className="check-circle" aria-label={`完成并归档：${item.title}`} disabled={pending.has(item.id)} onClick={()=>void archive(item)}><Icon name="check" size={12}/></button><button className="todo-content" onClick={()=>setEditor({mode:"todo",original:item})} disabled={pending.has(item.id)}><span>{item.title}</span>{item.note?<small>{item.note}</small>:null}</button><button className="row-edit" aria-label={`编辑：${item.title}`} onClick={()=>setEditor({mode:"todo",original:item})}><Icon name="edit" size={14}/></button></div>)}
          </div>
          <form className="quick-add" onSubmit={addTodo}><Icon name="plus" size={17}/><input aria-label="添加近期事项" placeholder="添加一件小事…" maxLength={120} value={quickTodo} onChange={e=>setQuickTodo(e.target.value)} disabled={!loaded||quickBusy}/><button type="submit" aria-label="添加事项" disabled={!quickTodo.trim()||!loaded||quickBusy}><span>↵</span></button></form>{quickFailed&&<small role="alert">未能保存本机草稿，请先提交事项。</small>}
          <button className="paper-curl" type="button" aria-label="轻掀近期事项纸角" title="轻掀纸角，也可以直接拖拽纸面" onClick={e=>peelPaper(e.currentTarget.closest<HTMLElement>(".paper")!)}/>
        </section>
  );
  return <div className={`app-shell studio ${draft?"layout-preview":""}`}>
    <header className="topbar" inert={!!draft||arranging}
      onPointerDown={e=>{if(e.target===e.currentTarget&&!points.current.size)startPan(e);}}
      onPointerMove={movePan} onPointerUp={endPan} onPointerCancel={endPan}
      onLostPointerCapture={e=>{if(e.target===e.currentTarget&&points.current.has(e.pointerId))endPan(e);}}>
      <a className="brand" href={import.meta.env.BASE_URL||"/"} aria-label="纸上paperwall 首页"><PaperwallBrand/></a>
      <span className="brand-divider"/><span className="room-label">我的纸墙</span>
      <div className="topbar-right">
        {syncControl??<span className={`sync-status ${sync}`} aria-live="polite"><span/>{statusText}</span>}
        {help?.(()=>newPaper())}
        {accountControls}
        <button className="quiet-button archive-button" aria-label={"归档盒 "+archived.length} onClick={()=>setArchiveOpen(true)}><Icon name="archive"/><span>归档盒</span>{archived.length>0?<b>{archived.length}</b>:null}</button>
        <button className="primary add-paper" aria-label="贴一张纸" onClick={()=>newPaper()} disabled={!loaded}><Icon name="plus"/><span>贴一张纸</span></button>
      </div>
    </header>
    <main ref={viewport} inert={!!draft||arranging}
      onDragStartCapture={e=>{
        if(!(e.target as Element).closest("input,textarea,[contenteditable=true]"))e.preventDefault();
      }}
      onLostPointerCapture={e=>{
        // A paper or form control can release its own capture under the viewport.
        if(e.target===e.currentTarget&&e.pointerType==="mouse"&&points.current.has(e.pointerId))endPan(e);
      }}
      onDoubleClick={e=>{
        const el=e.target as Element;
        if(wallPanMode||el.closest("button,input,textarea")||draft||!loaded||now()<suppressClickUntil.current)return;
        const paper=el.closest<HTMLElement>(".paper");
        if(paper)openReader(paper.dataset.paperId||RECENT_LAYOUT_ID);
        else if(!mini&&!el.closest(".zone-frame")&&!gesture.current&&!zoneDrag.current)newPaper("",{x:e.clientX,y:e.clientY});
      }} className={`wall-viewport ${mini?"mini-wall":""} ${dragging?"is-panning":""} ${wallPanMode?"wall-pan-mode":""}`} aria-label="事项墙，可在空白处拖动" onPointerDownCapture={captureViewportDown} onPointerMoveCapture={touchMove} onPointerUpCapture={touchEnd} onPointerCancelCapture={touchEnd} onClickCapture={e=>{if(Date.now()<suppressClickUntil.current){e.preventDefault();e.stopPropagation();return;}
        const paper=(e.target as Element).closest<HTMLElement>(".paper");
        if(mini&&paper){e.preventDefault();e.stopPropagation();openReader(paper.dataset.paperId||RECENT_LAYOUT_ID);}}} onPointerDown={e=>startPan(e)} onPointerMove={movePan} onPointerUp={endPan} onPointerCancel={endPan}>
      <div ref={plane} className="wall-plane" style={{transform:`translate(${camera.x}px,${camera.y}px) scale(${camera.scale})`}}>
        <div className="wall-surface" style={wallSurfaceStyle(camera,view)} aria-hidden="true">
          <div className="wall-grain"/>
        </div>
        {spatial&&<ZoneLayer frames={frames} scale={camera.scale} hover={targetZone} dragging={zoneDrag}
          locked={!!draft||mini||wallPanMode||!!pending.size||!!gesture.current||zoneBusy}
          onMove={moveZone} onFocus={focusZone} onRename={setRename} onFold={fold}/>}
        {inbox}
        {papers.map((item,index)=><FlowPaperCard hidden={!!(spatial&&!draft&&item.zone&&folds.has(item.zone))} key={item.id} item={positions?.has(item.id)?{...item,...positions.get(item.id)}:item} index={index} onRead={()=>openReader(item.id)} active={activePaper===item.id} disabled={pending.has(item.id)} onStart={e=>startTopEdge(e,item)} onMove={movePaper} onEnd={(e,cancel)=>void endPaper(e,cancel)} onEdit={()=>setEditor({mode:"paper",original:item})} onToggle={id=>void toggleStage(item,id)} onArchive={()=>void archive(item)}/>)}
      </div>
    </main>
    {releaseZone!=="idle"&&<div ref={releaseRef} className={"zone-release "+releaseZone}>移出分区</div>}
    {mini?<section className="overview-list" style={{top:view.overviewTop}} aria-label="全览列表">
      <button onClick={()=>openReader(RECENT_LAYOUT_ID)}><i className="linen"/><span><b>近期事项</b><small>{todos[0]?.title||"暂无待办"}</small></span><em>{todos.length} 件</em><ChevronRight size={15}/></button>
      {papers.map(p=><button key={p.id} onClick={()=>openReader(p.id)}><i className={p.color}/><span><b>{p.title}</b><small>{p.stages.find(s=>!s.done)?.text||"全部完成"}</small></span><em>{p.stages.filter(s=>s.done).length} / {p.stages.length}</em><ChevronRight size={15}/></button>)}
    </section>:null}
    {draft?<div className="arrange-bar" role="status">
      <strong>{arranging?"保存位置中…":zonesEnabled?"按分区整理 · 预览":"整理纸墙 · 预览"}</strong>
      <button disabled={arranging} onClick={()=>setDraft(null)}>取消</button>
      <button className="primary" disabled={arranging} onClick={()=>void applyLayout()}>应用</button>
    </div>:<div className="wall-controls">
      <button className="toc-button" title="搜索或新建 · Ctrl K" aria-keyshortcuts="Control+k Meta+k" onClick={()=>setIndexOpen(true)} aria-haspopup="dialog"><BookOpen size={16}/>目录</button>
      <button className="fit-button now-open" onClick={()=>setInFocus(true)} aria-haspopup="dialog" disabled={!loaded} title="选择 1–3 张计划专注"><Focus size={16}/>此刻</button>
      <button aria-label="整理纸墙" className="fit-button arrange" disabled={!papers.length||arranging||!!pending.size} onClick={previewLayout} title={zonesEnabled?"按分区排列，先预览再应用":"整理纸墙，先预览再应用"}><LayoutGrid size={16}/><span>整理</span></button>
      {previousLayout.length?<button className="fit-button" aria-label="撤销整理" title="撤销上次整理" disabled={arranging} onClick={()=>void applyLayout(true)}><Undo2 size={16}/></button>:null}
      <span className="control-divider"/>
      <IconButton label="缩小墙面" name="minus" onClick={()=>zoom(1/1.15)}/>
      <span className="zoom-value">{Math.round(view.scale*100)}%</span>
      <IconButton label="放大墙面" name="plus" onClick={()=>zoom(1.15)}/>
      <span className="control-divider"/>
      <button type="button" className={`fit-button pan-button ${wallPanMode?"selected":""}`} aria-label="拖墙模式" aria-pressed={wallPanMode} title="从纸面拖动整面墙" onClick={()=>setWallPanMode(v=>!v)}><Icon name="move" size={16}/><span>拖墙</span></button>
      <IconButton label="回到近期事项" name="home" onClick={resetView}/>
      <button className="fit-button" title="查看全部纸张" onClick={fitAll}>全览</button>
    </div>}
    <footer className="bottom-bar"><span className="date-label">{date}</span><span className="gesture-hint">{wallPanMode?"拖动任意纸面移动墙面":frames.length?"拖纸入区　·　双击空白贴纸　·　Ctrl K 搜索":"双击聚焦　·　双击空白贴纸　·　Ctrl K 搜索"}</span><span>{papers.length} 张计划　/　{todos.length} 件待办</span></footer>
    {rename&&<RenameZone zone={rename} names={zones} busy={zoneBusy} close={()=>setRename(null)} save={renameZone}/>}
    {inFocus&&<FocusSession papers={papers} pending={pending} toggle={toggleStage} close={()=>setInFocus(false)} create={()=>{setInFocus(false);newPaper();}}/>}
    {indexOpen?<PaperIndex capture={captureTodo} create={title=>{setIndexOpen(false);newPaper(title);}} papers={papers} todos={todos} zones={zones} locate={openReader} close={()=>setIndexOpen(false)}/>:null}
    {readIndex>=0&&!editor?<Modal label="专注阅读" className="paper-reader" onClose={()=>setReading(null)}>
      <div className="reader-toolbar">
        <button aria-label="上一张" disabled={!papers.length} onClick={()=>stepReader(-1)}><ChevronLeft size={20}/></button>
        <span>{readIndex+1} / {activeIds.length}</span>
        <button aria-label="下一张" disabled={!papers.length} onClick={()=>stepReader(1)}><ChevronRight size={20}/></button>
        <button onClick={()=>setReading(null)} aria-label="返回纸墙">返回纸墙 <X size={17}/></button>
      </div>
      <div className="reader-scroll" ref={reader} key={reading}>
        {sheet?<FlowPaperCard item={sheet} index={readIndex-1} disabled={pending.has(sheet.id)}
           onEdit={()=>setEditor({mode:"paper",original:sheet})} onToggle={id=>void toggleStage(sheet,id)}
           onArchive={()=>void archive(sheet).then(ok=>{if(ok)setReading(null);})}/>:inbox}
      </div>
    </Modal>:null}
    {error?<div className="error-banner" role="alert"><span>{error}</span><button className="text-button" onClick={()=>void refresh()} disabled={pending.size>0}><Icon name="refresh" size={15}/>重试</button></div>:null}
    {notice?<div className="toast" role="status"><span className="toast-check"><Icon name="check" size={15}/></span>{notice.text}{notice.undo?<button onClick={()=>{notice.undo?.();setNotice(null);}}>撤销</button>:null}<IconButton name="close" label="关闭提示" onClick={()=>setNotice(null)}/></div>:null}
    {editor?<EditDialog canConvert={!!dataSource?.convertTodo} user={accountId} zonesEnabled={zonesEnabled} key={editor.original?.id||editor.mode} editor={editor} zones={zones} onClose={()=>setEditor(null)} onSubmit={submitEditor} onArchive={editor.original?()=>void archive(editor.original!).then(ok=>{if(ok)setEditor(null);}):undefined}/>:null}
    {archiveOpen?<ArchiveDialog items={archived} pending={pending} onClose={()=>setArchiveOpen(false)} onRestore={restore} onExport={exportData}/>:null}
  </div>;
}

function FlowPaperCard({item,hidden=false,index=0,onRead,active=false,disabled=false,onStart,onMove,onEnd,onEdit,onToggle,onArchive}:{item:Paper;hidden?:boolean;index?:number;onRead?:()=>void;active?:boolean;disabled?:boolean;onStart?:(e:ReactPointerEvent<HTMLElement>)=>void;onMove?:(e:ReactPointerEvent<HTMLElement>)=>void;onEnd?:(e:ReactPointerEvent<HTMLElement>,cancel:boolean)=>void;onEdit?:()=>void;onToggle?:(id:string)=>void;onArchive?:()=>void}) {
  const current=item.stages.findIndex(s=>!s.done),done=item.stages.filter(s=>s.done).length;
  return <section data-paper-id={item.id} inert={hidden} draggable={false} className={`paper flow-paper ${hidden?"zone-hidden":""} ${item.color} ${active?"is-front":""}`} style={{left:item.x,top:item.y,"--tilt":`${item.tilt}deg`} as React.CSSProperties} aria-label={`流程纸：${item.title}`} onPointerDownCapture={onStart} onPointerMove={onMove} onPointerUp={e=>onEnd?.(e,false)} onPointerCancel={e=>onEnd?.(e,true)} onLostPointerCapture={e=>onEnd?.(e,true)}>
          <span className="tape" title="拖动胶带或纸张上沿移动位置"/><div className="paper-drag-handle" title="拖动上沿或左右角移动这张纸"><span className="eyebrow">PLAN {String(index+1).padStart(2,"0")}</span>{item.zone?<span className="zone-name" title={item.zone}>{item.zone}</span>:null}<button type="button" className="read-button" aria-label={"聚焦"+item.title} onClick={onRead}><Scan size={17}/></button><span className="grip-dots" aria-hidden="true">⠿</span></div>
          <div className="flow-title-row"><h2>{item.title}</h2><IconButton name="edit" label={`编辑流程：${item.title}`} onClick={()=>onEdit?.()} disabled={disabled}/></div>
          {item.note?<p className="flow-note">{item.note}</p>:null}<div className="flow-progress"><span>{done===item.stages.length?"全部完成":"已完成 "+done+" / "+item.stages.length+" 步"}</span><strong>{Math.round(100*done/item.stages.length)}%</strong></div><div className="progress-track"><span style={{width:`${done/item.stages.length*100}%`}}/></div>
          <ol className="stage-list">{item.stages.map((stage,n)=><li className={`${stage.done?"stage-done":""} ${current===n?"stage-current":""}`} key={stage.id}><div className="stage-row"><button className={`check-circle ${stage.done?"checked":""}`} aria-label={`${stage.done?"撤销完成":"完成阶段"}：${stage.text}`} aria-pressed={stage.done} disabled={disabled} onClick={()=>onToggle?.(stage.id)}><Icon name="check" size={12}/></button><span>{stage.text}</span>{current===n?<b className="current-step">下一步</b>:null}</div>{n<item.stages.length-1?<span className="stage-arrow"><Icon name="arrow" size={21}/></span>:null}</li>)}</ol>
          <div className="flow-bottom"><span className="paper-number">{current<0?"已完成":done?"进行中":"待开始"}</span><button className="text-button" onClick={onArchive} disabled={disabled}><Icon name="archive" size={14}/>{done===item.stages.length?"完成，归档":"收进归档"}</button></div><button className="paper-curl" type="button" aria-label={`轻掀纸角：${item.title}`} title="轻掀纸角，也可以直接拖拽纸面" onClick={e=>peelPaper(e.currentTarget.closest<HTMLElement>(".paper")!)}/>
        </section>;
}

function RenameZone({zone,names,busy,close,save}:{zone:ZoneFrame;names:string[];busy:boolean;close:()=>void;save:(zone:ZoneFrame,name:string)=>Promise<void>}){
  const [value,setValue]=useState(zone.name);
  const name=value.trim(),duplicate=name!==zone.name&&names.includes(name);
  const blocked=!name||name===zone.name||duplicate||busy;
  return <Modal onClose={()=>{if(!busy)close();}} label="重命名分区" className="zone-rename">
    <form onSubmit={e=>{e.preventDefault();if(!blocked)void save(zone,name);}}>
      <label htmlFor="zone-title">重命名分区</label>
      <input id="zone-title" value={value} maxLength={24} required disabled={busy} onFocus={e=>e.target.select()} onChange={e=>setValue(e.target.value)}/>
      <p role="status">{duplicate?"已有同名分区，请换一个名称。":"将更新这 "+zone.papers.length+" 张纸，保留它们的位置和内容。"}</p>
      <footer><button type="button" disabled={busy} onClick={close}>取消</button><button className="primary" disabled={blocked}>{busy?"正在保存…":"保存名称"}</button></footer>
    </form>
  </Modal>;
}

function Modal({children,onClose,label,className=""}:{children:ReactNode;onClose:()=>void;label:string;className?:string}) {
  const ref=useRef<HTMLDivElement>(null);
  // Closing may depend on current state (for example, whether a save is pending).
  // Keep that callback fresh without restarting the dialog's focus lifecycle.
  const onCloseRef=useRef(onClose);
  useEffect(()=>{onCloseRef.current=onClose;},[onClose]);
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    const focusable=()=>ref.current?.querySelectorAll<HTMLElement>('button:not([disabled],[hidden]),select:not([disabled]),input:not([disabled]),textarea:not([disabled]),a[href],[tabindex="0"]');
    if(!ref.current?.contains(document.activeElement)){
      const initial=ref.current?.classList.contains("paper-reader")?ref.current.querySelector<HTMLElement>("[aria-label=返回纸墙]"):ref.current?.querySelector<HTMLElement>("input:not([disabled]),textarea:not([disabled])")||focusable()?.[0];
      if(initial?.getAttribute("type")==="search"&&window.innerWidth<650)focusable()?.[0]?.focus();else initial?.focus();
    }
    const handler=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!e.isComposing){e.preventDefault();onCloseRef.current();}if(e.key==="Tab"){const all=focusable();if(!all?.length)return;const first=all[0],last=all[all.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}};
    document.addEventListener("keydown",handler);return()=>{document.removeEventListener("keydown",handler);if(previous?.isConnected)previous.focus();};
  },[]);
  return <div className="modal-overlay" onPointerDown={e=>{if(e.target===e.currentTarget)onClose();}}><div ref={ref} className={`modal ${className}`} role="dialog" aria-modal="true" aria-label={label}>{children}</div></div>;
}
function EditDialog({user,editor,zones,zonesEnabled,onClose,onSubmit,onArchive,canConvert}:{canConvert:boolean;user?:string;editor:Editor;zonesEnabled:boolean;zones:string[];onClose:()=>void;onSubmit:(data:Fields,original?:SavedContentItem,copy?:boolean)=>Promise<boolean>;onArchive?:()=>void}) {
  const old=editor.original;
  const [blank]=useState<Fields>(()=>({
    title:old?.title||editor.seedTitle||"",note:old?.note||"",color:old?.kind==="paper"?old.color:"linen",
    zone:old?.kind==="paper"?old.zone||"":"",
    stages:old?.kind==="paper"?old.stages:emptySteps()
  }));
  const [busy,setBusy]=useState(false);const [validation,setValidation]=useState("");
  const busyRef=useRef(false);
  const recovery=useRecovery(user,old,blank,onClose,busy,editor.seedFile);
  const [keepDone,setKeepDone]=useState(false);
  const copyButton=useRef<HTMLButtonElement>(null);
  const {fields,set}=recovery;
  const {title,note,zone,color,stages}=fields;
  const plan=editor.mode==="paper"||!!fields.converting;
  const presetName=templates.find(t=>t.steps.length===stages.length&&t.steps.every((text,i)=>!stages[i].done&&stages[i].text===text))?.name;
  const hasSteps=stages.some(s=>s.text.trim());
  const close=()=>{if(!busyRef.current&&!recovery.failed)onClose();};
  async function submit(e:FormEvent){e.preventDefault();if(busyRef.current)return;const cleanStages=stages.filter(s=>s.text.trim()).map(s=>({...s,text:s.text.trim()}));if(!title.trim()){setValidation("先给这件事写个名字吧。");return;}if(plan&&!cleanStages.length){setValidation("至少写下一个阶段。");return;}setValidation("");busyRef.current=true;setBusy(true);try{const copy=(e.nativeEvent as SubmitEvent).submitter?.getAttribute("value")==="copy";
      const ok=await onSubmit({title:title.trim(),note:note.trim(),zone:zone.trim(),color,converting:fields.converting,
        stages:copy?duplicateSteps(cleanStages,keepDone):cleanStages},recovery.base,copy);
      if(ok)recovery.clear();
      else setValidation("未能保存。文字仍在这里，请核对最新版本。");}catch(e){setValidation(e instanceof Error?e.message:"保存失败，请重试。");}finally{busyRef.current=false;setBusy(false);}}
  return <Modal onClose={close} label={old?"编辑事项":"贴下一个新计划"} className="edit-modal"><div className="modal-header"><div><span className="eyebrow">PAPERWALL / EDIT</span><h2>{fields.converting?"转为计划":editor.mode==="todo"?"编辑这件小事":old?"整理这张纸":"贴下一个新计划"}</h2></div><IconButton label="关闭编辑" name="close" onClick={close} disabled={busy}/></div><form onSubmit={submit}>{recovery.banner}<div className="editor-body">
      {editor.seedTitle&&recovery.restored&&title!==editor.seedTitle&&<p className="stage-warning">已优先打开未完成的草稿。请先保存草稿，再从目录新建「{editor.seedTitle}」。</p>}<label className="field-label" htmlFor="item-title">{plan?"这件事叫什么？":"事项名称"}</label><input className="title-input" id="item-title" placeholder={plan?"例如，准备一次旅行":"写下想做的事"} value={title} onChange={e=>set({...fields,title:e.target.value})} maxLength={120} required disabled={busy}/><label className="field-label" htmlFor="item-note">留一句话 <span>可选</span></label><textarea id="item-note" className="note-input" placeholder="给这件事加一点说明…" value={note} onChange={e=>set({...fields,note:e.target.value})} maxLength={2000} rows={2} disabled={busy}/>
      {old?.kind==="todo"&&canConvert&&<div className="editor-tools">
        <button type="button" disabled={busy} onClick={()=>{set({...fields,converting:!fields.converting});setValidation("");}}>
          {fields.converting?"返回近期事项":"转为计划"}<ArrowRight size={14}/>
        </button>
        <span>{fields.converting?"确认转换后，原事项会收进归档盒":hasSteps?"仅保存事项将不保留计划步骤":"把这件事拆成几步"}</span>
      </div>}
      {old?.kind==="paper"&&<div className="editor-tools">
        <button type="button" disabled={busy} onClick={()=>copyButton.current?.click()}><Copy size={15}/>复制为新计划</button>
        {stages.some(s=>s.done)?<label><input type="checkbox" disabled={busy} checked={keepDone} onChange={e=>setKeepDone(e.target.checked)}/>保留完成进度</label>:<span>原计划保持不变</span>}
      </div>}
      {plan?<>{zonesEnabled&&<><label className="field-label" htmlFor="paper-zone">分区 <span>可选，输入新名称或选择已有分区</span></label>
        <input className="note-input zone-input" list="paper-zones" id="paper-zone" placeholder="例如，学习" value={zone} onChange={e=>set({...fields,zone:e.target.value})} maxLength={24} disabled={busy}/>
        <datalist id="paper-zones">{Array.from(new Set([...zones,"学习","工作","生活"])).map(z=><option key={z} value={z}/>)}</datalist></>}
        {(!old||fields.converting)&&(!hasSteps||presetName)&&<div className="editor-tools">
          <label htmlFor="stage-preset">从模板填入步骤</label>
          <select id="stage-preset" value={presetName||""} disabled={busy} onChange={e=>{
            const preset=templates.find(t=>t.name===e.target.value);
            set({...fields,stages:preset?insertLines([],0,preset.steps.join("\n")):emptySteps()});
          }}>
            <option value="">{presetName?"恢复空白步骤":"选择模板"}</option>
            {templates.map(t=><option key={t.name}>{t.name}</option>)}
          </select>
        </div>}
        <div className="field-label stage-label">计划步骤 <span>粘贴多行自动拆分 · 拖动手柄排序</span></div>
        <StageEditor stages={stages} setStages={next=>set({...fields,stages:next})} busy={busy}/>
<div className="paper-color-row"><span className="field-label">纸张颜色</span><div className="color-options">{paperColors.map(c=><button type="button" className={`color-swatch ${c.id} ${color===c.id?"selected":""}`} key={c.id} title={c.label} aria-label={`${c.label}纸张`} aria-pressed={color===c.id} disabled={busy} onClick={()=>set({...fields,color:c.id})}>{color===c.id?<Icon name="check" size={14}/>:null}</button>)}</div></div></>:null}
      </div>{validation?<p className="form-error editor-validation" role="alert">{validation}</p>:null}<div className="modal-footer">{old&&user&&recovery.dirty?null:onArchive?<button className="text-button archive-edit" type="button" onClick={onArchive} disabled={busy}><Icon name="archive" size={15}/>归档</button>:<span className="footer-note">计划可以随时修改。</span>}<div className="footer-buttons"><button type="button" className="quiet-button" onClick={close} disabled={busy||recovery.failed}>{user&&recovery.dirty?"保留草稿":"先放一放"}</button><button className="primary" type="submit" disabled={busy}>{busy?"正在保存…":fields.converting?"确认转换":old?"保存修改":"贴到墙上"}<Icon name={old?"check":"plus"} size={16}/></button></div>{old?.kind==="paper"?<button ref={copyButton} type="submit" value="copy" disabled={busy} hidden/>:old&&user&&recovery.dirty&&<button type="submit" className="text-button save-copy" value="copy" disabled={busy}>{fields.converting?"保留原件并新建":"另存为副本"}</button>}</div></form></Modal>;
}
function ArchiveDialog({items,pending,onClose,onRestore,onExport}:{items:SavedContentItem[];pending:Set<string>;onClose:()=>void;onRestore:(item:SavedContentItem)=>Promise<void>;onExport:()=>void}) {
  const [tab,setTab]=useState("all");const [query,setQuery]=useState("");
  const filtered=items.filter(i=>(tab==="all"||i.kind===tab)&&i.title.toLowerCase().includes(query.toLowerCase()));
  return <Modal onClose={onClose} label="归档盒" className="archive-modal"><div className="modal-header"><div><span className="eyebrow">GOOD THINGS, DONE</span><h2>归档盒<span className="heading-count">{items.length}</span></h2><p>做过的事，都好好收在这里。</p></div><IconButton label="关闭归档盒" name="close" onClick={onClose}/></div><div className="archive-tools"><div className="archive-tabs">{[{id:"all",label:"全部"},{id:"todo",label:"近期事项"},{id:"paper",label:"流程纸"}].map(t=><button key={t.id} className={tab===t.id?"selected":""} onClick={()=>setTab(t.id)}>{t.label}</button>)}</div><input className="archive-search" aria-label="搜索归档" placeholder="找一件事…" value={query} onChange={e=>setQuery(e.target.value)}/></div><div className="archive-list">{filtered.length===0?<div className="archive-empty"><Icon name="archive" size={34}/><h3>{query?"没有找到这件事":"这里还空着"}</h3><p>{query?"换个关键词再试试。":"完成的事项、收起的计划，会出现在这里。"}</p></div>:filtered.map(item=><div className="archive-item" key={item.id}><span className={`archive-item-icon ${item.kind==="paper"?item.color:"linen"}`}><Icon name={item.kind==="todo"?"check":"archive"} size={17}/></span><div className="archive-item-text"><h3>{item.title}</h3>{item.kind==="paper"?<p>{item.stages.map(s=>(s.done?"✓ ":"")+s.text).join(" → ")}</p>:item.note?<p>{item.note}</p>:null}<small>{item.kind==="todo"?"近期事项":"流程纸"}<i>·</i>{new Date(item.archivedAt!).toLocaleDateString("zh-CN")}{item.kind==="paper"?` · ${item.stages.filter(s=>s.done).length}/${item.stages.length} 步完成`:""}</small></div><button className="restore-button" onClick={()=>void onRestore(item)} disabled={pending.has(item.id)}><Icon name="undo" size={15}/><span>放回墙上</span></button></div>)}</div><div className="modal-footer"><span className="footer-note">归档会保留内容，随时可以恢复。</span><button className="text-button" onClick={onExport}><Icon name="download" size={15}/>导出备份</button></div></Modal>;
}

function PaperIndex({papers,todos,zones,locate,close,capture,create}:{capture:(s:string)=>Promise<boolean>;create:(s:string)=>void;papers:PaperItem[];todos:TodoItem[];zones:string[];locate:(id:string)=>void;close:()=>void}){
  const [query,setQuery]=useState(""),[zone,setZone]=useState<string|null>(null);
  const [saving,setSaving]=useState(false);
  const [failed,setFailed]=useState(false);
  async function record(){
    if(saving||!query.trim())return;
    setSaving(true);
    try{if(await capture(query.trim()))close();else setFailed(true);}
    finally{setSaving(false);}
  }
  const match=(value:string)=>value.toLowerCase().includes(query.trim().toLowerCase());
  const recent=zone===null&&(match("近期事项")||todos.some(t=>match(t.title)||match(t.note)));
  const plans=papers.filter(p=>(zone===null||(p.zone||"")===zone)&&(match(p.title)||match(p.note)||match(p.zone||"")||p.stages.some(s=>match(s.text))));
  return <Modal label="纸墙目录" onClose={()=>{if(!saving)close();}} className="toc">
    <div className="modal-header"><div><span className="eyebrow">PAPER INDEX</span><h2>纸墙目录</h2></div><IconButton disabled={saving} label="关闭目录" name="close" onClick={close}/></div>
    <div className="toc-search"><Search size={17}/><input type="search" aria-label="搜索纸墙" placeholder="搜索纸墙，或输入新事项" value={query} disabled={saving} maxLength={120}
      onKeyDown={e=>{
        if(e.key!=="Enter"||e.nativeEvent.isComposing)return;
        e.preventDefault();
        if(recent)locate(RECENT_LAYOUT_ID);
        else if(plans.length)locate(plans[0].id);
      }} onChange={e=>{setQuery(e.target.value);setFailed(false);}}/></div>
    {query.trim()&&<div className="index-create">
      <button disabled={saving} onClick={()=>void record()}><Icon name="plus" size={14}/>记到近期事项</button>
      <button disabled={saving} onClick={()=>create(query.trim())}>写成计划<ArrowRight size={14}/></button>
      {failed&&<small role="alert">未能保存，请稍后重试。</small>}
    </div>}
    {zones.length?<div className="toc-zones">{[null,...zones,...(papers.some(p=>!p.zone)?[""]:[])].map(z=><button key={z===null?"*":"z"+z} aria-pressed={zone===z} onClick={()=>setZone(z)}>{z===null?"全部":z||"未分区"}</button>)}</div>:null}
    <div className="toc-list" inert={saving}>
      {recent&&<button onClick={()=>locate(RECENT_LAYOUT_ID)}><i className="linen"/><span><b>近期事项</b><small>{todos.find(t=>match(t.title)||match(t.note))?.title||todos[0]?.title||"暂无待办"}</small></span><em>{todos.length} 件</em><Icon name="arrow"/></button>}
      {plans.map(p=>{
        const next=p.stages.find(s=>!s.done);
        return <button key={p.id} onClick={()=>locate(p.id)}><i className={p.color}/><span><b>{p.title}</b><small>{next?"下一步 · "+next.text:"已完成，待归档"}</small></span><em>{p.stages.filter(s=>s.done).length} / {p.stages.length}</em><Icon name="arrow"/></button>;
      })}
      {!recent&&!plans.length&&<p>没找到匹配的事项或阶段</p>}
    </div>
  </Modal>
}

function StageEditor({stages,setStages,busy}:{stages:Paper["stages"];setStages:(next:Paper["stages"])=>void;busy:boolean}){
  const host=useRef<HTMLDivElement>(null);
  const [drag,setDrag]=useState<{from:number;to:number}|null>(null);
  const [warning,setWarning]=useState("");
  function move(from:number,to:number){
    if(busy||from===to||to<0||to>=stages.length)return;
    const copy=stages.slice();const [stage]=copy.splice(from,1);
    copy.splice(to,0,stage);setStages(copy);
  }
  function insert(i:number){
    if(busy||stages.length>=30)return;
    const copy=stages.slice();copy.splice(i,0,{id:newId(),text:"",done:false});setStages(copy);
    requestAnimationFrame(()=>host.current?.querySelectorAll("input")[i]?.focus());
  }
  return <>{warning&&<p role="alert" className="stage-warning">{warning}</p>}<div ref={host} className="stage-editor">{stages.map((s,i)=>
    <div key={s.id} className={"stage-edit-row"+(drag?.from===i?" moving":"")+(drag?.to===i?" destination":"")}>
      <button type="button" className="reorder" disabled={busy} aria-label={"排序第"+(i+1)+"阶段"} title="拖动排序，也可用上下方向键"
        onKeyDown={e=>{if(e.key==="ArrowUp"||e.key==="ArrowDown"){e.preventDefault();move(i,i+(e.key==="ArrowUp"?-1:1));}}}
        onPointerDown={e=>{if(e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);setDrag({from:i,to:i});}}
        onPointerMove={e=>{
          if(!drag||!host.current)return;
          const panel=host.current.closest(".editor-body")!,rect=panel.getBoundingClientRect();
          if(e.clientY<rect.top+35)panel.scrollTop-=12;
          if(e.clientY>rect.bottom-35)panel.scrollTop+=12;
          const rows=Array.from(host.current.children);
          const n=rows.findIndex(node=>node.getBoundingClientRect().bottom>e.clientY);
          setDrag({...drag,to:n<0?rows.length-1:n});
        }}
        onPointerUp={()=>{if(drag)move(drag.from,drag.to);setDrag(null);}}
        onLostPointerCapture={()=>setDrag(null)} onPointerCancel={()=>setDrag(null)}><GripVertical size={16}/></button>
      <span className={"step-index"+(s.done?" is-complete":"")}>{s.done?<Icon name="check" size={12}/>:i+1}</span>
      <input aria-label={"第"+(i+1)+"阶段"} placeholder={i===0?"从哪一步开始？":"接下来做什么？"} value={s.text}
        onPaste={e=>{
          const text=e.clipboardData.getData("text/plain");
          setWarning("");
          if(!/[\r\n]/.test(text)){
            const field=e.currentTarget;
            const selected=(field.selectionEnd??0)-(field.selectionStart??0);
            if(s.text.length-selected+text.length<=300)return;
            e.preventDefault();setWarning("每一步最多 300 个字，请分行后再粘贴。");return;
          }
          e.preventDefault();
          try{
            const next=insertLines(stages,i,text);
            setStages(next);
            const focus=next.findIndex(row=>!stages.some(old=>old.id===row.id));
            requestAnimationFrame(()=>host.current?.querySelectorAll("input")[focus]?.focus());
          }catch(error){setWarning(error instanceof Error?error.message:"无法粘贴，请检查内容。");}
        }}
        onChange={e=>{setWarning("");setStages(stages.map(t=>t.id===s.id?{...t,text:e.target.value}:t));}}
        maxLength={300} disabled={busy}/>
      <IconButton name="plus" label={"在第"+(i+1)+"阶段后插入"} onClick={()=>insert(i+1)} disabled={busy||stages.length>=30}/>
      <IconButton name="close" label={"移除第"+(i+1)+"阶段"} onClick={()=>setStages(stages.filter(t=>t.id!==s.id))} disabled={busy||stages.length===1}/>
    </div>)}</div>
    <button type="button" className="text-button add-stage" onClick={()=>insert(stages.length)} disabled={busy||stages.length>=30}><Icon name="plus" size={16}/>再加一步</button></>;
}
