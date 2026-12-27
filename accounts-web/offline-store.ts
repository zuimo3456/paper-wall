import {eraseDrafts} from "../lib/editor-drafts.ts";
import type {SavedItem, WallItem} from "../lib/wall-model";

export type CachedUser = {id:string; name:string; email:string; emailVerified:boolean};
export type CachedRuntime = {stage:"local-preview"|"controlled"|"owner-only"|"beta-private"|"beta-community"; emailMode:"local-preview"|"disabled"|"ses"; accountOperationsEnabled:boolean; paperZones?:boolean; inviteOnly?:boolean; beta?:{limit:number;remaining:number;paused?:boolean;privateOnly?:boolean;community?:boolean}; icpNumber?:string};
export type CachedIdentity = {user:CachedUser; runtime:CachedRuntime};
export type Change = {afterPaper?:string; token:string; item:WallItem; base?:WallItem; baseRevision:number; localRevision:number; updatedAt:number};
export type Conflict = {token:string; local:WallItem; remote:SavedItem|null};
export type WallState = {version:1; items:SavedItem[]; changes:Record<string,Change>; conflicts:Record<string,Conflict>; lastSync:number; counter:number};
export const emptyWall = ():WallState => ({version:1,items:[],changes:{},conflicts:{},lastSync:0,counter:0});
export interface WallStore {
  read():Promise<WallState>;
  update(change:(state:WallState)=>void):Promise<WallState>;
}

let opened:Promise<IDBDatabase>|undefined;
function database():Promise<IDBDatabase>{
  if(!opened)opened=new Promise((resolve,reject)=>{
    const request=indexedDB.open("paper-wall-private-v1",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("records");
    request.onerror=()=>{opened=undefined;reject(new Error("无法打开本机存储，请检查浏览器是否允许保存数据。"));};
    request.onblocked=()=>{opened=undefined;reject(new Error("本机存储正在升级，请关闭其他纸上窗口后重试。"));};
    request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();opened=undefined;};resolve(db);};
  });
  return opened;
}
async function readRecord<T>(key:string):Promise<T|undefined>{
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("records","readonly"),request=tx.objectStore("records").get(key);
    tx.oncomplete=()=>resolve(request.result as T|undefined);
    tx.onabort=()=>reject(new Error("无法读取本机数据。"));
  });
}
async function updateRecord<T>(key:string,fallback:()=>T,change:(value:T)=>void):Promise<T>{
  const db=await database();
  return new Promise((resolve,reject)=>{
    // The read and write share one transaction: two windows cannot lose each other's edits.
    const tx=db.transaction("records","readwrite"),store=tx.objectStore("records"),request=store.get(key);
    let value:T;
    request.onsuccess=()=>{try{value=request.result??fallback();change(value);store.put(value,key);}catch{tx.abort();}};
    tx.oncomplete=()=>resolve(value);
    tx.onabort=()=>reject(new Error("本次未能保存到设备，请检查可用空间后重试。"));
  });
}
export function privateWallStore(userId:string):WallStore{
  const key=`wall:${userId}`;
  return {read:async()=>await readRecord<WallState>(key)??emptyWall(),update:change=>updateRecord(key,emptyWall,change)};
}
export const guideSeen=(id:string)=>readRecord<boolean>("guide:"+id);
export const finishGuide=(id:string)=>updateRecord("guide:"+id,()=>true,()=>{});
export type WallBackup={at:number;items:SavedItem[]};
export async function listBackups(id:string){return await readRecord<WallBackup[]>("backups:"+id)??[];}

// Read the committed wall and update its separate recovery ring atomically.
// A failed backup must never abort a wall save or recreate data after erasure.
export async function backUpWall(id:string,manual=false){
  const db=await database();
  return new Promise<WallBackup[]>((resolve,reject)=>{
    const tx=db.transaction("records","readwrite"),records=tx.objectStore("records");
    const wall=records.get("wall:"+id),key="backups:"+id,history=records.get(key);
    let result:WallBackup[]=[],reason="";
    history.onsuccess=()=>{
      const state=wall.result as WallState|undefined,now=Date.now();
      result=history.result??[];
      if(!manual&&result.some(b=>new Date(b.at).toDateString()===new Date(now).toDateString()))return;
      if(!state?.lastSync||Object.keys(state.changes).length||Object.keys(state.conflicts).length){
        reason="请等纸墙同步完成后再备份。";return;
      }
      const items=state.items.filter(i=>i.kind!=="layout");
      if(!items.length){reason="贴纸或记录待办后，就可以备份了。";return;}
      result=[{at:now,items},...result.slice(0,6)];
      records.put(result,key);
    };
    tx.oncomplete=()=>reason?reject(new Error(reason)):resolve(result);
    tx.onabort=()=>reject(new Error("本机备份未保存，请检查设备空间。"));
  });
}

export const readIdentity=()=>readRecord<CachedIdentity|null>("active-identity");
export async function rememberIdentity(identity:CachedIdentity|null){
  const safe=identity?{user:{id:identity.user.id,name:identity.user.name,email:identity.user.email,emailVerified:identity.user.emailVerified},runtime:identity.runtime}:null;
  const db=await database();await new Promise<void>((resolve,reject)=>{const tx=db.transaction("records","readwrite");tx.objectStore("records").put(safe,"active-identity");tx.oncomplete=()=>resolve();tx.onabort=()=>reject(new Error("无法保存设备登录信息。"));});
}
export async function erasePrivateWall(userId:string){
  try{eraseDrafts(userId);localStorage.removeItem("paperwall.folds.v1:"+encodeURIComponent(userId));}catch{/* IndexedDB cleanup must still run if storage is blocked. */}
  const db=await database();await new Promise<void>((resolve,reject)=>{const tx=db.transaction("records","readwrite"),store=tx.objectStore("records");store.delete(`wall:${userId}`);store.delete(`backups:${userId}`);store.delete(`guide:${userId}`);store.put(null,"active-identity");tx.oncomplete=()=>resolve();tx.onabort=()=>reject(new Error("无法清理本机数据。"));});
}
