import {itemSchema, withoutServerFields, type SavedItem, type WallItem} from "../lib/wall-model.ts";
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
  private fetcher:Fetcher;
  private online:()=>boolean;
  private listeners=new Set<()=>void>();
  private running:Promise<void>|null=null;
  private closed=false;
  private broadcaster:BroadcastChannel|null=null;
  private lock:<T>(run:()=>Promise<T>)=>Promise<T>;
  status:SyncState={phase:"ready",pending:0,conflicts:[],message:"",lastSync:0};
  constructor(options:{accountId:string;store:WallStore;fetcher?:Fetcher;online?:()=>boolean;broadcast?:boolean;lock?:<T>(run:()=>Promise<T>)=>Promise<T>}){
    this.accountId=options.accountId;this.store=options.store;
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
  async save(input:WallItem,revision:number):Promise<SavedItem>{
    const item=itemSchema.parse(input);
    let rejected="";
    const state=await this.store.update(state=>{
      const current=projectedItems(state).find(value=>value.id===item.id);
      if(state.conflicts[item.id]){rejected="这条事项在另一端也有修改，请先处理顶部的同步冲突。";return;}
      if((current?.revision??0)!==revision){rejected="这条事项刚刚发生变化，请关闭编辑框、重新打开后再修改。你的文字仍保留在编辑框中。";return;}
      const previous=state.changes[item.id];
      state.changes[item.id]={item,token:crypto.randomUUID(),baseRevision:previous?.baseRevision??current?.revision??0,localRevision:--state.counter,updatedAt:Date.now()};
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
  async sync():Promise<void>{
    if(this.closed)return;
    if(this.running)return this.running;
    this.running=this.lock(async()=>{
      if(this.closed)return;
      if(!this.online()){await this.updateStatus("offline","");return;}
      await this.updateStatus("syncing","");
      try{
        // A browser cookie can change in another window; never replay A's queue as B.
        const session=await (await this.api("/api/auth/get-session")).json() as {user?:{id:string;emailVerified:boolean}}|null;
        if(session?.user?.id!==this.accountId||!session.user.emailVerified)throw new SyncFailure(401,"登录账号已变化，请重新登录原账号。本机修改仍保留。");
        const pull=async()=>{
          const data=await(await this.api("/api/items")).json() as {items:SavedItem[]};
          await this.store.update(state=>{state.items=data.items;state.lastSync=Date.now();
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
          const change=Object.values(state.changes).find(value=>!state.conflicts[value.item.id]);
          if(!change)break;
          const remote=state.items.find(value=>value.id===change.item.id);
          if(remote&&same(change.item,withoutServerFields(remote))){await this.acknowledge(change.token,change.item.id,remote);continue;}
          const response=await this.api("/api/items",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({item:change.item,revision:change.baseRevision})});
          if(response.status===409){
            await pull();
            await this.store.update(latest=>{
              const pending=latest.changes[change.item.id];if(!pending)return;
              const other=latest.items.find(value=>value.id===change.item.id)??null;
              if(other&&same(pending.item,withoutServerFields(other))){delete latest.changes[change.item.id];return;}
              latest.conflicts[change.item.id]={token:pending.token,local:pending.item,remote:other};
            });
          }else{
            const data=await response.json() as {item:SavedItem};await this.acknowledge(change.token,change.item.id,data.item);
          }
        }
        await this.updateStatus("ready","");this.broadcaster?.postMessage("changed");
      }catch(error){
        const phase=error instanceof SyncFailure?(error.status===401?"unauthorized":"error"):"offline";
        await this.updateStatus(phase,error instanceof SyncFailure?error.message:"");
      }
    }).catch(()=>{
      this.status={...this.status,phase:"error",message:"无法读取本机存储，请检查设备空间与浏览器存储设置后重试。"};this.emit();
    }).finally(()=>{this.running=null;});
    return this.running;
  }
  private async acknowledge(token:string,id:string,saved:SavedItem){
    await this.store.update(state=>{
      state.items=[...state.items.filter(value=>value.id!==id),saved];state.lastSync=Date.now();
      const pending=state.changes[id];if(!pending)return;
      if(pending.token===token)delete state.changes[id];
      else pending.baseRevision=saved.revision;
    });
  }
  async resolve(id:string,choice:"local"|"remote",token:string){
    let stale=false;
    await this.store.update(state=>{
      const conflict=state.conflicts[id];if(!conflict||conflict.token!==token){stale=true;return;}
      if(choice==="remote")delete state.changes[id];
      else{
        const change=state.changes[id];change.baseRevision=conflict.remote?.revision??0;change.token=crypto.randomUUID();
      }
      delete state.conflicts[id];
    });
    if(stale)throw new Error("冲突内容刚刚发生变化，请查看最新内容后再选择。");
    await this.updateStatus("ready","");this.broadcaster?.postMessage("changed");void this.sync();
  }
}
