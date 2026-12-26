import assert from "node:assert/strict";
import {randomUUID as uuid} from "node:crypto";
import {OfflineWall} from "../accounts-web/offline-wall.ts";
import {emptyWall} from "../accounts-web/offline-store.ts";
import {zoneFrames,groupDelta,zoneAt,zoneUndo} from "../lib/wall-zones.ts";
import {arrangePapers} from "../lib/wall-layout.ts";
import {paperBounds,overlaps} from "../lib/paper-placement.ts";
import {withoutServerFields} from "../lib/wall-model.ts";

const create=(x,zone)=>({kind:"paper",id:uuid(),title:"分区测试",zone,x,y:80,tilt:1.5,createdAt:1,archivedAt:null,
  color:"linen",note:"",stages:[{id:uuid(),text:"步骤",done:false}],revision:1,updatedAt:1});
const a=create(100,"阅读"),b=create(490,"阅读"),c=create(950,"生活"),loose=create(-300,"");
const cards=[a,b,c,loose],dims=new Map(cards.map((p,i)=>[p.id,{width:304,height:330+i*50}]));
const frames=zoneFrames([...cards,{...c,archivedAt:5}],dims,new Set());
assert.equal(frames.length,2);assert.equal(frames[0].papers.length,2);
assert.equal(zoneAt(frames,{x:c.x+30,y:c.y+70},a.id).name,"生活");
assert.equal(zoneAt(frames,{x:-300,y:100},b.id),undefined);
const compact=zoneFrames(cards,dims,new Set(["阅读"]));
assert.equal(compact[0].bottom-compact[0].top,62);
assert.equal(compact[0].papers.length,2);
assert.equal(zoneAt(compact,{x:compact[0].left+12,y:compact[0].top+8},c.id).name,"阅读");
console.log("PASS grouping, folded hit targets, archive and unassigned exclusions");
assert.deepEqual(groupDelta([a,b],6500,-5000),{x:5510,y:-3080});
assert.deepEqual(groupDelta([a,b],-5000,9000),{x:-3100,y:5920});
const grouped=Array.from({length:14},(_,i)=>({...create(0,["A","B","C"][i%3]),width:304,height:290+(i%4)*44}));
for(const cols of [1,2,3,5]){
  const result=arrangePapers(grouped,paperBounds({x:56,y:60},326,370,0),cols);
  const zones=zoneFrames(grouped,new Map(grouped.map(p=>[p.id,p])),new Set(["B"]),new Map(result.moves.map(m=>[m.id,m.to])));
  for(const [i,z] of zones.entries()){
    assert.ok(!z.folded);
    for(const other of zones.slice(i+1))assert.ok(!overlaps(z,other,0));
  }
}
console.log("PASS shared delta clamps and non-overlapping group layouts at four widths");
let state=emptyWall();state.items=structuredClone(cards);
const store={read:async()=>structuredClone(state),update:async fn=>{const next=structuredClone(state);fn(next);state=next;return next;}};
let online=false,accountId="local",fetcher;
const cloud=new Map(cards.map(p=>[p.id,structuredClone(p)]));
if(process.argv.includes("--integration")){
  const {base,jar,registerVerified}=await import("./account-test-client.mjs");
  assert.equal((await (await fetch(base+"/healthz")).json()).mode,"local-account-preview");
  const cookies=jar(),login=await registerVerified("zones-"+uuid()+"@example.invalid","分区测试",uuid(),cookies);
  accountId=login.data.user.id;
  fetcher=(path,init)=>fetch(base+path,{...init,headers:{...init.headers,Origin:base,Cookie:[...cookies].map(p=>p.join("=")).join("; ")}});
  for(const card of cards){
    const response=await fetcher("/api/items",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({item:withoutServerFields(card),revision:0})});
    assert.equal(response.status,200);
  }
}else{
  fetcher=async(path,init)=>{
    if(path.endsWith("get-session"))return Response.json({user:{id:accountId,emailVerified:true}});
    if(init.method!=="PUT")return Response.json({items:[...cloud.values()]});
    const {item,revision}=JSON.parse(init.body);
    if(cloud.get(item.id)?.revision!==revision)return Response.json({},{status:409});
    const next={...item,revision:revision+1,updatedAt:Date.now()};
    cloud.set(item.id,next);return Response.json({item:next});
  };
}
const open=()=>new OfflineWall({store,accountId,broadcast:false,online:()=>online,fetcher});
let client=open();
const moves=[a,b].map(before=>({before,after:{...withoutServerFields(before),x:before.x+50}}));
await assert.rejects(client.saveBatch([moves[0],{...moves[1],before:{...b,revision:2}}]));
assert.equal(client.status.pending,0);assert.deepEqual(await client.snapshot(),cards);
await assert.rejects(client.saveBatch([moves[0],moves[0]]));assert.deepEqual(await client.snapshot(),cards);
await client.saveBatch(moves);await client.sync();
assert.equal(client.status.pending,2);client.close();
client=open();
const changed=await client.read();
assert.deepEqual(changed.map(p=>p.x),[150,540,950,-300]);
console.log("PASS atomic local group save, stale member refusal, duplicate guard and offline restart");
const rename=changed.slice(0,2).map(before=>({before,after:{...withoutServerFields(before),zone:"藏书"}}));
await client.saveBatch(rename);await client.sync();
const remote=await fetcher("/api/items",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({item:{...withoutServerFields(a),note:"另一端"},revision:1})});
assert.equal(remote.status,200);
online=true;await client.sync();
const result=await client.read();
assert.equal(client.status.pending,0);
assert.equal(result.find(p=>p.id===a.id).note,"另一端");
assert.equal(result.filter(p=>p.zone==="藏书").length,2);
assert.equal(result.find(p=>p.id===b.id).x,540);
assert.equal(result.find(p=>p.id===c.id).zone,"生活");
assert.equal(zoneUndo(moves,result),null);
const undo=zoneUndo(rename,result);assert.equal(undo.length,2);
await client.saveBatch(undo);await client.sync();
const restored=await client.read();
assert.equal(restored.filter(p=>p.zone==="阅读").length,2);
assert.equal(restored.find(p=>p.id===a.id).note,"另一端");
client.close();
console.log("PASS move + rename coalescing, concurrent remote edit, safe undo and reload");
