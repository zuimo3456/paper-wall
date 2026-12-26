import assert from "node:assert/strict";
import {randomUUID as uuid} from "node:crypto";
import {emptyWall} from "../accounts-web/offline-store.ts";
import {OfflineWall} from "../accounts-web/offline-wall.ts";
import {duplicateSteps,insertLines,templates} from "../lib/focus-tools.ts";
import {withoutServerFields} from "../lib/wall-model.ts";
import {editorDraft} from "../lib/editor-drafts.ts";

const steps=insertLines([],0,"- [x] 分类\r\n- [ ] 备份\n\n3. 整理\n4、检查");
assert.deepEqual(steps.map(s=>s.text),["分类","备份","整理","检查"]);
assert.deepEqual(steps.map(s=>s.done),[true,false,false,false]);
const extended=insertLines(steps,1,"a\nb");
assert.equal(extended[1].id,steps[1].id);
assert.equal(extended[4].id,steps[2].id);
assert.throws(()=>insertLines(steps,1,"a\n".repeat(27)),/30/);
assert.throws(()=>insertLines([],0,"a".repeat(301)),/300/);
for(const keep of [true,false]){
  const copy=duplicateSteps(steps,keep);
  assert.equal(copy[0].done,keep);
  assert.equal(new Set([...steps,...copy].map(s=>s.id)).size,8);
}
for(const t of templates)assert.equal(insertLines([],0,t.steps.join("\n")).length,t.steps.length);
console.log("PASS list parsing, protected steps, limits, templates and independent copies");

const todo={kind:"todo",title:"整理资料",id:uuid(),note:"原始备注",createdAt:1,archivedAt:null};
const paper={...todo,id:uuid(),kind:"paper",x:280,y:120,color:"butter",tilt:1,zone:"学习",stages:steps};
const cache={setItem(k,v){this[k]=v;},getItem(k){return this[k];},removeItem(k){delete this[k];}};
editorDraft("test",todo.id,cache).write({title:todo.title,note:todo.note,zone:paper.zone,color:paper.color,stages:steps,converting:true},{...todo,revision:1,updatedAt:1});
const draft=editorDraft("test",todo.id,cache).latest;
assert.equal(draft.fields.converting,true);assert.equal(draft.base.id,todo.id);
assert.equal(editorDraft("other",todo.id,cache).latest,undefined);
let state=emptyWall(),online=false,accountId="local",transport;
const store={read:async()=>structuredClone(state),update:async fn=>{
  const copy=structuredClone(state);fn(copy);state=copy;return copy;
}};
if(process.argv.includes("--integration")){
  const {base,jar,registerVerified}=await import("./account-test-client.mjs");
  assert.equal(new URL(base).hostname,"127.0.0.1");
  assert.equal((await (await fetch(base+"/healthz")).json()).mode,"local-account-preview");
  const cookies=jar(),login=await registerVerified("focus-"+uuid()+"@example.invalid","专注测试",uuid(),cookies);
  accountId=login.data.user.id;
  transport=(path,init)=>fetch(base+path,{...init,headers:{...init.headers,Origin:base,Cookie:[...cookies].map(p=>p.join("=")).join("; ")}});
}else{
  const remote=new Map();
  transport=async(path,init)=>{
    if(path.endsWith("get-session"))return Response.json({user:{id:accountId,emailVerified:true}});
    if(init.method!=="PUT")return Response.json({items:[...remote.values()]});
    const {item,revision}=JSON.parse(init.body);
    if((remote.get(item.id)?.revision??0)!==revision)return Response.json({},{status:409});
    const saved={...item,revision:revision+1,updatedAt:Date.now()};
    remote.set(item.id,saved);return Response.json({item:saved});
  };
}
let interrupt=true;
const writes=[];
async function fetcher(path,init){
  const res=await transport(path,init);
  if(init.method==="PUT"){
    const {item}=JSON.parse(init.body);
    writes.push(item.id);
    if(interrupt){interrupt=false;throw new TypeError("lost response");}
  }
  return res;
}
const open=()=>new OfflineWall({store,accountId,broadcast:false,online:()=>online,fetcher});
let client=open();
const saved=await client.save(todo,0);
await assert.rejects(client.convertTodo({...saved,note:"旧稿"},paper),/已变化/);
assert.equal((await client.snapshot()).length,1);
await client.convertTodo(saved,paper);
await assert.rejects(client.convertTodo(saved,{...paper,id:uuid()}),/已变化/);
await client.sync();assert.equal(client.status.pending,2);client.close();
client=open();
const local=await client.read();
assert.equal(local.length,2);
assert.equal(local.find(i=>!i.archivedAt).note,todo.note);
assert.ok(local.find(i=>i.id===todo.id).archivedAt);
online=true;await client.sync();
assert.equal(client.status.pending,2);assert.deepEqual(writes,[paper.id]);
client.close();client=open();
const synced=await client.read();
assert.deepEqual(writes,[paper.id,todo.id]);
assert.equal(client.status.pending,0);
assert.equal(synced.length,2);
assert.deepEqual(withoutServerFields(synced.find(i=>i.kind==="paper")),paper);
console.log("PASS draft isolation, stale conversion, replay after offline restart and lost acknowledgement");
const other={...todo,id:uuid()};
await client.save(other,0);await client.sync();
const before=(await client.read()).find(i=>i.id===other.id);
online=false;await client.convertTodo(before,{...paper,id:uuid()});await client.sync();
const edit=await transport("/api/items",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({item:{...other,note:"另一端更新"},revision:before.revision})});
assert.equal(edit.status,200);
online=true;await client.sync();
assert.equal(client.status.conflicts.length,1);
const conflict=client.status.conflicts[0];
assert.equal(conflict.remote.note,"另一端更新");
assert.equal(conflict.remote.archivedAt,null);
await client.resolve(other.id,"remote",conflict.token);await client.sync();
assert.equal((await client.read()).find(i=>i.id===other.id).note,"另一端更新");
client.close();
console.log("PASS concurrent remote edit protected, new paper preserved, conflict resolved");
