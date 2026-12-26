import assert from "node:assert/strict";
import {randomUUID as id} from "node:crypto";
import {wallSurfaceStyle,zoomAt} from "../lib/wall-camera.ts";
import {OfflineWall} from "../accounts-web/offline-wall.ts";
import {emptyWall} from "../accounts-web/offline-store.ts";
import {syncLabel} from "../accounts-web/sync-label.ts";
import {editorDraft} from "../lib/editor-drafts.ts";
import {mergeChanges} from "../lib/wall-merge.ts";
import {withoutServerFields} from "../lib/wall-model.ts";

let passed=0;
async function check(title,run){await run();console.log("PASS",title);passed++;}
const paper={id:id(),title:"学习",kind:"paper",note:"原稿",color:"linen",zone:"A",createdAt:1,archivedAt:null,x:400,y:20,tilt:0,
  stages:[{id:id(),text:"一",done:false},{id:id(),text:"二",done:false}]};
const moved={...paper,x:815,y:68};
const tick=(p,i)=>({...p,stages:p.stages.map((s,n)=>n===i?{...s,done:true}:s)});
await check("position, zone and step merge in both directions",()=>{
  for(const [left,right] of [[moved,tick(paper,0)],[tick(paper,0),moved]]){
    assert.deepEqual(mergeChanges(paper,{...left,zone:""},right),{...tick(moved,0),zone:""});
  }
});
await check("separate steps, step renaming and reordering follow stable IDs",()=>{
  const mine=tick(paper,1),remote=tick(paper,0);
  mine.stages[1].text="第二";mine.stages.reverse();
  const result=mergeChanges(paper,mine,remote);
  assert.deepEqual(result.stages.map(s=>[s.text,s.done]),[["第二",true],["一",true]]);
});
await check("competing titles, zones, coordinates and edit/delete stay unresolved",()=>{
  for(const [a,b] of [[{title:"A"},{title:"B"}],[{zone:"B"},{zone:"C"}],[{x:1},{y:2}],[{stages:[paper.stages[1]]},tick(paper,0)]]){
    assert.equal(mergeChanges(paper,{...paper,...a},{...paper,...b}),null);
  }
});
await check("draft recovery, user separation and sibling window safety",()=>{
  class Storage {getItem(k){return this[k]??null}setItem(k,v){this[k]=v}removeItem(k){delete this[k]}}
  const storage=new Storage(),file=(u="a",key=paper.id)=>editorDraft(u,key,storage);
  const saved={...paper,revision:1,updatedAt:2};
  file().write({...paper,title:"未完成"},saved);
  assert.equal(file("b").latest,undefined);assert.equal(file("a","new-paper").latest,undefined);
  const early=file(),other=file();
  assert.equal(early.latest.fields.title,"未完成");assert.deepEqual(early.latest.base,saved);
  early.write({...paper,title:"窗口一"},saved);other.write({...paper,title:"窗口二"},saved);other.clear();
  assert.equal(file().latest.fields.title,"窗口一");early.clear();assert.equal(file().latest,undefined);
});
await check("sync failure overrides a previous success even without pending changes",()=>{
  const state={phase:"error",pending:0,conflicts:[],lastSync:5};
  assert.equal(syncLabel(state),"同步失败");assert.equal(syncLabel({...state,phase:"ready"}),"已同步");
});
function memory(){
  const state=emptyWall();
  return {read:async()=>structuredClone(state),update:async fn=>{fn(state);return structuredClone(state)}};
}
await check("legacy queues without a base keep both versions for manual review",async()=>{
  const store=memory();
  await store.update(s=>{s.changes[paper.id]={item:moved,baseRevision:1,token:id(),localRevision:-1,updatedAt:3};});
  let writes=0;
  const client=new OfflineWall({accountId:"a",store,broadcast:false,online:()=>true,fetcher:async(path,init)=>{
    if(init.method==="PUT")writes++;
    return path.endsWith("get-session")?Response.json({user:{id:"a",emailVerified:true}}):
      Response.json({items:[{...tick(paper,1),revision:2,updatedAt:4}]});
  }});
  await client.sync();
  assert.equal(writes,0);assert.equal(client.status.conflicts.length,1);
  assert.equal(client.status.conflicts[0].local.x,moved.x);
  assert.equal(client.status.conflicts[0].remote.stages[1].done,true);
  client.close();
});
await check("30% rapid panning keeps wall texture dimensions stable over 5000 samples",()=>{
  const origin={scale:.3,x:0,y:0};
  const initial=wallSurfaceStyle(origin,origin);
  for(let n=0;n<5000;n++){
    const at={scale:.3,x:Math.sin(n)*1800,y:Math.cos(n)*1700};
    const frame=wallSurfaceStyle(at,at);
    assert.equal(frame.width,initial.width);assert.equal(frame.height,initial.height);
    assert.equal(zoomAt(at,.9,{x:240,y:360}),at);
  }
});
async function exercise(fetcher,accountId){
  const store=memory();let online=true,fail=false,race;
  const client=new OfflineWall({accountId,store,online:()=>online,broadcast:false,fetcher:async(path,init)=>{
    if(fail)return Response.json({},{status:503});
    if(race&&init.method==="PUT"){const run=race;race=null;await run();}
    return fetcher(path,init);
  }});
  const other=async(item,revision)=>{
    const res=await fetcher("/api/items",{method:"PUT",headers:{"Content-Type":"application/json","X-Paper-Zones":"1"},body:JSON.stringify({item,revision})});
    assert.equal(res.status,200);
  };
  await other(paper,0);await client.read();
  await check("offline position + remote completion survive reconnect",async()=>{
    online=false;await client.save(moved,1);await client.sync();await other(tick(paper,0),1);
    online=true;await client.sync();assert.equal(client.status.pending,0);
    assert.deepEqual(withoutServerFields((await client.snapshot())[0]),tick(moved,0));
  });
  await check("409 after pull reconciles without overriding a newer remote field",async()=>{
    const baseline=tick(moved,0);
    race=()=>other({...baseline,zone:"B"},3);
    await client.save({...baseline,note:"新备注"},3);await client.sync();
    const [row]=await client.snapshot();assert.equal(row.zone,"B");assert.equal(row.note,"新备注");assert.equal(row.revision,5);
  });
  await check("stale recovered form merges metadata but rejects competing text",async()=>{
    const [original]=await client.snapshot();
    await other({...withoutServerFields(original),title:"另一端"},5);await client.read();
    await assert.rejects(client.save({...withoutServerFields(original),title:"冲突"},5,original),/变化/);
    await client.save({...withoutServerFields(original),color:"rose"},5,original);await client.sync();
    assert.equal((await client.snapshot())[0].title,"另一端");
  });
  await check("keep both is durable, copy has a distinct ID and cloud original stays unchanged",async()=>{
    const [base]=await client.snapshot();const item=withoutServerFields(base);
    online=false;await client.save({...item,title:"本机"},base.revision);await client.sync();
    await other({...item,title:"云端"},base.revision);online=true;await client.sync();
    const conflict=client.status.conflicts[0];assert.ok(conflict);
    await client.resolve(base.id,"both",conflict.token);await client.sync();
    const items=await client.read();assert.equal(items.length,2);assert.equal(client.status.pending,0);
    assert.equal(items.find(x=>x.id===base.id).title,"云端");
    assert.equal(items.find(x=>x.id!==base.id).title,"本机（副本）");
  });
  await check("error status and last successful sync recover after retry",async()=>{
    const t=client.status.lastSync;fail=true;await client.sync();assert.equal(syncLabel(client.status),"同步失败");assert.equal(client.status.lastSync,t);
    fail=false;await client.sync();assert.equal(syncLabel(client.status),"已同步");
  });
  client.close();
}
if(process.argv.includes("--integration")){
  const {base,jar,registerVerified}=await import("./account-test-client.mjs");
  assert.equal((await (await fetch(base+"/healthz")).json()).mode,"local-account-preview");
  const cookies=jar(),login=await registerVerified("merge-"+id()+"@example.invalid","本机验证",id(),cookies);
  const fetcher=(path,init)=>fetch(base+path,{...init,headers:{...init.headers,Origin:base,Cookie:[...cookies].map(p=>p.join("=")).join("; ")}});
  await exercise(fetcher,login.data.user.id);
}else{
  const cloud=new Map();
  await exercise(async(path,init)=>{
    if(path.endsWith("get-session"))return Response.json({user:{id:"a",emailVerified:true}});
    if(init.method!=="PUT")return Response.json({items:[...cloud.values()]});
    const {item,revision}=JSON.parse(init.body);
    if((cloud.get(item.id)?.revision??0)!==revision)return Response.json({},{status:409});
    const saved={...item,revision:revision+1,updatedAt:Date.now()};
    cloud.set(item.id,saved);return Response.json({item:saved});
  },"a");
}
console.log(passed+" checks passed");
