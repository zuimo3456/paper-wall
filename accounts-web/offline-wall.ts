import {itemSchema, withoutServerFields, type Paper, type SavedItem, type WallItem} from "../lib/wall-model.ts";
import {mergeChanges} from "../lib/wall-merge.ts";
import type {WallSource} from "../lib/wall-source";
import type {WallState, WallStore, Conflict} from "./offline-store";

export type SyncState = {phase:"ready"|"syncing"|"offline"|"conflict"|"error"|"unauthorized"; pending:number; conflicts:Conflict[]; message:string; lastSync:number};
type Fetcher=(input:string,init?:RequestInit)=>Promise<Response>;
export function projectedItems(state:WallState):SavedItem[]{
  const items=new Map(state.items.map(item=>[item.id,item]));
  for(const change of Object.values(state.changes))items.set(change.item.id,{...change.item,revision:change.localRevision,updatedAt:change.updatedAt});
  return [...items.values()];
}
function same(a:WallItem,b:WallItem){return JSON.stringify(itemSchema.parse(a))===JSON.stringify(itemSchema.parse(b));}
class SyncFailure extends Error {status:number; constructor(status:number,message:string){super(message);this.status=status;}}
export class OfflineWall implements WallSource {
  accountId:string;
  private store:WallStore;
  private readonly beta:boolean;
  private fetcher:Fetcher;
  private online:()=>boolean;
  private listeners=new Set<()=>void>();
  private running:Promise<void>|null=null;
  private closed=false;
  private broadcaster:BroadcastChannel|null=null;
  private lock:<T>(run:()=>Promise<T>)=>Promise<T>;
  status:SyncState={phase:"ready",pending:0,conflicts:[],message:"",lastSync:0};
  constructor(options:{accountId:string;store:WallStore;beta?:boolean;fetcher?:Fetcher;online?:()=>boolean;broadcast?:boolean;lock?:<T>(run:()=>Promise<T>)=>Promise<T>}){
    this.accountId=options.accountId;this.store=options.store;this.beta=options.beta===true;
    this.fetcher=options.fetcher??((input,init)=>fetch(input,init));
    this.online=options.online??(()=>navigator.onLine);
    this.lock=options.lock??(async run=>{
      if(typeof navigator!=="undefined"&&navigator.locks)return navigator.locks.request(`paper-wall-sync:${this.accountId}`,run);
      return run();
    });
    if(options.broadcast!==false&&typeof BroadcastChannel!=="undefined"){
      this.broadcaster=new BroadcastChannel(`paper-wall-cache:${this.accountId}`);
      this.broadcaster.onmessage=()=>{void this.updateStatus().catch(()=>{});};
    }
  }
  subscribe(listener:()=>void){this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};}
  close(){this.closed=true;this.broadcaster?.close();this.listeners.clear();}
  private emit(){if(!this.closed)for(const listener of this.listeners)listener();}
  private async updateStatus(phase=this.status.phase,message=this.status.message){
    const state=await this.store.read(),conflicts=Object.values(state.conflicts);
    this.status={phase:conflicts.length&&phase==="ready"?"conflict":phase,pending:Object.keys(state.changes).length,conflicts,message,lastSync:state.lastSync};this.emit();
  }
  async snapshot(){return projectedItems(await this.store.read());}
  async read(){await this.sync();return this.snapshot();}
  // Stage a complete group in one IndexedDB transaction. Transport remains
  // per item so older servers and offline conflict resolution still work.
  async saveBatch(changes:{before:SavedItem;after:WallItem}[]){
    const parsed=changes.map(({before,after})=>({before,item:itemSchema.parse(after)}));
    if(!parsed.length||new Set(parsed.map(x=>x.item.id)).size!==parsed.length)throw new Error("分区操作无效");
    let rejected=false;
    const result=await this.store.update(state=>{
      const current=new Map(projectedItems(state).map(p=>[p.id,p]));
      for(const {before,item} of parsed){
        const p=current.get(item.id);
        if(!p||p.id!==before.id||p.kind!=="paper"||item.kind!==p.kind||p.archivedAt!==null||
           state.conflicts[p.id]||p.revision!==before.revision||!same(withoutServerFields(p),withoutServerFields(before))){
          rejected=true;return;
        }
      }
      for(const {before,item} of parsed){
        const previous=state.changes[item.id];
        state.changes[item.id]={item,base:previous?previous.base:withoutServerFields(before),
          baseRevision:previous?.baseRevision??before.revision,token:crypto.randomUUID(),
          localRevision:--state.counter,updatedAt:Date.now()};
      }
    });
    if(rejected)throw new Error("分区内有纸张已变化或需要核对，本次操作未应用。");
    await this.updateStatus(this.online()?"ready":"offline","");
    this.broadcaster?.postMessage("changed");void this.sync();
    return projectedItems(result);
  }
  // One durable local transaction. The server keeps immutable item kinds,
  // so acknowledge the new plan before sending the archive operation.
  async convertTodo(before:SavedItem,paper:Paper){
    const item=itemSchema.parse(paper);
    if(item.kind!=="paper"||item.archivedAt!==null)throw new Error("计划格式有误。");
    let rejected=false;
    const result=await this.store.update(state=>{
      const items=projectedItems(state);
      const current=items.find(i=>i.id===before.id);
      if(current?.kind!=="todo"||current.archivedAt!==null||state.conflicts[current.id]||
         !same(withoutServerFields(current),withoutServerFields(before))||
         items.some(i=>i.id===item.id)||state.conflicts[item.id]){
        rejected=true;return;
      }
      const updatedAt=Date.now(),previous=state.changes[current.id];
      state.changes[item.id]={item,baseRevision:0,token:crypto.randomUUID(),updatedAt,localRevision:--state.counter};
      state.changes[current.id]={
        item:{...withoutServerFields(current),archivedAt:updatedAt},afterPaper:item.id,
        base:previous?previous.base:withoutServerFields(current),baseRevision:previous?.baseRevision??current.revision,
        token:crypto.randomUUID(),updatedAt,localRevision:--state.counter
      };
    });
    if(rejected)throw new Error("原事项已变化，请核对后再转为计划。");
    await this.updateStatus(this.online()?"ready":"offline","");
    this.broadcaster?.postMessage("changed");void this.sync();
    return projectedItems(result);
  }
  async save(input:WallItem,revision:number,original?:SavedItem):Promise<SavedItem>{
    let item=itemSchema.parse(input);
    let rejected="";
    const state=await this.store.update(state=>{
      const current=projectedItems(state).find(value=>value.id===item.id);
      if(state.conflicts[item.id]){rejected="这条事项在另一端也有修改，请先处理顶部的同步冲突。";return;}
      if((current?.revision??0)!==revision){
        const merged=current && original && original.revision===revision
          ? mergeChanges(withoutServerFields(original),item,withoutServerFields(current)) : null;
        if(!merged){rejected="这条事项刚刚发生变化，请核对新版本或把草稿另存为副本。";return;}
        item=merged;
      }
      const previous=state.changes[item.id];
      const base=previous?previous.base:current?withoutServerFields(current):undefined;
      state.changes[item.id]={item,base,token:crypto.randomUUID(),baseRevision:previous?.baseRevision??current?.revision??0,localRevision:--state.counter,updatedAt:Date.now()};
    });
    if(rejected)throw new Error(rejected);
    await this.updateStatus(this.online()?"ready":"offline","");this.broadcaster?.postMessage("changed");
    // Resolve only after the IndexedDB transaction commits, not after the network request.
    void this.sync();
    return projectedItems(state).find(value=>value.id===item.id)!;
  }
  private async api(path:string,init:RequestInit={}):Promise<Response>{
    const response=await this.fetcher(path,{...init,credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(12000),headers:{...init.headers,"X-Paper-Zones":"1","X-Paper-Account-Id":this.accountId}});
    if(response.status===401||response.status===403)throw new SyncFailure(401,"登录已失效，本机修改已保留；重新登录原账号后继续同步。");
    if(!response.ok&&response.status!==409)throw new SyncFailure(response.status,"同步暂未完成，本机修改已保留，请稍后重试。");
    return response;
  }
  async sync(manual=false):Promise<void>{
    if(this.closed)return;
    if(this.running)return this.running;
    this.running=this.lock(async()=>{
      if(this.closed)return;
      if(!this.online()){await this.updateStatus("offline","");return;}
      if(manual||!this.status.lastSync||this.status.pending||this.status.phase!=="ready")await this.updateStatus("syncing","");
      try{
        // A browser cookie can change in another window; never replay A's queue as B.
        const session=await (await this.api("/api/auth/get-session")).json() as {user?:{id:string;emailVerified:boolean}}|null;
        if(session?.user?.id!==this.accountId||(!this.beta&&!session.user.emailVerified))throw new SyncFailure(401,"登录账号已变化，请重新登录原账号。本机修改仍保留。");
        const pull=async()=>{
          const data=await(await this.api("/api/items")).json() as {items:SavedItem[]};
          if(!Array.isArray(data.items))throw new SyncFailure(502,"未收到完整纸墙，已保留本机版本。");
          await this.store.update(state=>{
            state.items=data.items;
            if(!Object.keys(state.changes).length&&!Object.keys(state.conflicts).length)state.lastSync=Date.now();
            for(const [id,conflict] of Object.entries(state.conflicts)){
              const latest=data.items.find(item=>item.id===id)??null;
              if(conflict.remote?.revision!==latest?.revision)conflict.token=crypto.randomUUID();
              conflict.remote=latest;
            }
          });
        };
        await pull();
        // Bound the work so typing continuously never blocks reading or account actions.
        for(let attempt=0;attempt<100&&!this.closed;attempt++){
          const state=await this.store.read();
          const change=Object.values(state.changes).find(value=>!state.conflicts[value.item.id]&&
            (!value.afterPaper||!state.changes[value.afterPaper]));
          if(!change)break;
          const remote=state.items.find(value=>value.id===change.item.id);
          if(remote&&same(change.item,withoutServerFields(remote))){await this.acknowledge(change.token,change.item.id,remote);continue;}
          if(remote && remote.revision!==change.baseRevision){
            await this.reconcile(change.item.id);
            continue;
          }
          const response=await this.api("/api/items",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({item:change.item,revision:change.baseRevision})});
          if(response.status===409){
            await pull();
            await this.reconcile(change.item.id);
          }else{
            const data=await response.json() as {item:SavedItem};await this.acknowledge(change.token,change.item.id,data.item);
          }
        }
        await this.updateStatus("ready","");this.broadcaster?.postMessage("changed");
      }catch(error){
        const phase=error instanceof SyncFailure?(error.status===401?"unauthorized":"error"):error instanceof TypeError||!this.online()?"offline":"error";
        await this.updateStatus(phase,error instanceof SyncFailure?error.message:phase==="error"?"同步没有完成，请检查连接或设备存储后重试。":"");
      }
    }).catch(()=>{
      this.status={...this.status,phase:"error",message:"无法读取本机数据，请检查设备空间与浏览器存储设置后重试。"};this.emit();
    }).finally(()=>{this.running=null;});
    return this.running;
  }
  private async reconcile(id:string){
    await this.store.update(state=>{
      const pending=state.changes[id];
      if(!pending || state.conflicts[id])return;
      const remote=state.items.find(x=>x.id===id)??null;
      if(remote && same(pending.item,withoutServerFields(remote))){delete state.changes[id];return;}
      // Pre-0.1.5 queued changes have no ancestor. Keep both, never infer it.
      const merged=!pending.afterPaper && pending.base && remote && remote.revision>pending.baseRevision
        ? mergeChanges(pending.base,pending.item,withoutServerFields(remote)) : null;
      if(!merged||!remote){
        state.conflicts[id]={token:crypto.randomUUID(),local:pending.item,remote};
        return;
      }
      pending.base=withoutServerFields(remote);
      pending.baseRevision=remote.revision;
      pending.item=merged;
      pending.localRevision=--state.counter;
      pending.token=crypto.randomUUID();
    });
  }
  private async acknowledge(token:string,id:string,saved:SavedItem){
    await this.store.update(state=>{
      state.items=[...state.items.filter(value=>value.id!==id),saved];
      const pending=state.changes[id];if(!pending)return;
      if(pending.token===token)delete state.changes[id];
      else {pending.baseRevision=saved.revision;pending.base=withoutServerFields(saved);}
      if(!Object.keys(state.changes).length&&!Object.keys(state.conflicts).length)state.lastSync=Date.now();
    });
  }
  async resolve(id:string,choice:"local"|"remote"|"both",token:string){
    let stale=false;
    await this.store.update(state=>{
      const conflict=state.conflicts[id];if(!conflict||conflict.token!==token){stale=true;return;}
      if(choice==="both"){
        const local=conflict.local;
        if(local.kind==="layout" || !conflict.remote)throw new Error("当前位置无法另存为副本。");
        const copy={...local,id:crypto.randomUUID(),createdAt:Date.now(),title:local.title.length<=116?local.title+"（副本）":local.title};
        if(copy.kind==="paper"){
          copy.x+=copy.x>5640?-340:340;
          copy.y+=copy.y>5950?-48:48;
        }
        state.changes[copy.id]={token:crypto.randomUUID(),item:copy,baseRevision:0,localRevision:--state.counter,updatedAt:Date.now()};
        delete state.changes[id];
      }else if(choice==="remote")delete state.changes[id];
      else{
        const change=state.changes[id];change.base=conflict.remote?withoutServerFields(conflict.remote):undefined;change.baseRevision=conflict.remote?.revision??0;change.token=crypto.randomUUID();
      }
      delete state.conflicts[id];
    });
    if(stale)throw new Error("冲突内容刚刚发生变化，请查看最新内容后再选择。");
    await this.updateStatus("ready","");this.broadcaster?.postMessage("changed");void this.sync();
  }
}
