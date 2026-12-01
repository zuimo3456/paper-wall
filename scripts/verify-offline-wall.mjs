import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {OfflineWall} from '../accounts-web/offline-wall.ts';

const empty=()=>({version:1,items:[],changes:{},conflicts:{},lastSync:0,counter:0});
function memoryStore(){let state=empty(),chain=Promise.resolve();return {
  read:async()=>structuredClone(state),
  update:change=>{const operation=chain.then(()=>{const next=structuredClone(state);change(next);state=next;return structuredClone(state);});chain=operation.catch(()=>{});return operation;}
};}
const todo=(title='离线事项')=>({id:randomUUID(),kind:'todo',title,note:'保留原始内容',createdAt:Date.now(),archivedAt:null});
function environment(){
  const store=memoryStore(),cloud=new Map();let online=false,account='account-a',writes=0,failAfterWrite=false,rejectWrites=false,pauseWrite=null;
  const fetcher=async(path,init)=>{
    if(!online)throw new TypeError('Offline');
    if(path.endsWith('get-session'))return Response.json({user:{id:account,emailVerified:true}});
    if(init.headers['X-Paper-Account-Id']!==account)return Response.json({}, {status:401});
    if(init.method!=='PUT')return Response.json({items:[...cloud.values()]});
    writes++;if(rejectWrites)return Response.json({}, {status:400});
    const {item,revision}=JSON.parse(init.body),previous=cloud.get(item.id);
    if((previous?.revision??0)!==revision)return Response.json({}, {status:409});
    const saved={...item,revision:revision+1,updatedAt:Date.now()};cloud.set(item.id,saved);
    if(pauseWrite)await pauseWrite();
    if(failAfterWrite){failAfterWrite=false;throw new TypeError('Reply lost after commit');}
    return Response.json({item:saved});
  };
  const create=()=>new OfflineWall({accountId:'account-a',store,fetcher,online:()=>online,broadcast:false});
  return {store,cloud,create,setOnline:value=>{online=value;},setAccount:value=>{account=value;},failReply:()=>{failAfterWrite=true;},rejectWrites:()=>{rejectWrites=true;},pause:fn=>{pauseWrite=fn;},get writes(){return writes;}};
}
let passed=0;
async function check(name,run){await run();passed++;console.log('PASS '+name);}
await check('offline creation persists before returning; restart restores the same draft',async()=>{
  const env=environment(),a=env.create(),item=todo();await a.save(item,0);await a.sync();a.close();
  const b=env.create();assert.equal((await b.read())[0].title,item.title);assert.equal(b.status.pending,1);assert.equal(b.status.phase,'offline');b.close();
});
await check('offline edits coalesce and only the latest content is uploaded',async()=>{
  const env=environment(),a=env.create(),item=todo();const saved=await a.save(item,0);await a.save({...item,title:'最终内容'},saved.revision);await a.sync();env.setOnline(true);await a.sync();
  assert.equal(env.writes,1);assert.equal(env.cloud.get(item.id).title,'最终内容');assert.equal(a.status.pending,0);a.close();
});
await check('offline archive and paper coordinates survive reconnect',async()=>{
  const env=environment(),a=env.create(),item={...todo('流程'),kind:'paper',color:'sage',x:873,y:321,tilt:1.4,stages:[{id:randomUUID(),text:'第一阶段',done:true}]};
  const saved=await a.save(item,0);await a.save({...item,archivedAt:1234567},saved.revision);await a.sync();env.setOnline(true);await a.sync();assert.equal(env.cloud.get(item.id).x,873);assert.equal(env.cloud.get(item.id).archivedAt,1234567);a.close();
});
await check('a stale editor cannot overwrite a newer local edit',async()=>{
  const env=environment(),a=env.create(),item=todo(),saved=await a.save(item,0);await a.save({...item,title:'新稿'},saved.revision);
  await assert.rejects(()=>a.save({...item,title:'旧稿'},saved.revision),/刚刚发生变化/);assert.equal((await a.snapshot())[0].title,'新稿');a.close();
});
await check('remote conflict keeps both versions and allows other items to sync',async()=>{
  const env=environment(),a=env.create(),item=todo();env.cloud.set(item.id,{...item,revision:1,updatedAt:1});env.setOnline(true);await a.read();env.setOnline(false);
  await a.save({...item,title:'本机新稿'},1);await a.sync();env.cloud.set(item.id,{...item,title:'云端新稿',revision:2,updatedAt:2});await a.save(todo('不冲突的事项'),0);await a.sync();env.setOnline(true);await a.sync();
  assert.equal(a.status.conflicts.length,1);assert.equal(a.status.conflicts[0].local.title,'本机新稿');assert.equal(a.status.conflicts[0].remote.title,'云端新稿');assert.equal(env.cloud.size,2);assert.equal(env.cloud.get(item.id).title,'云端新稿');a.close();
});
await check('choosing local explicitly rebases onto the latest remote revision',async()=>{
  const env=environment(),a=env.create(),item=todo();await a.save(item,0);await a.sync();env.cloud.set(item.id,{...item,title:'云端',revision:1,updatedAt:1});env.setOnline(true);await a.sync();
  await a.resolve(item.id,'local',a.status.conflicts[0].token);await a.sync();assert.equal(env.cloud.get(item.id).title,item.title);assert.equal(env.cloud.get(item.id).revision,2);assert.equal(a.status.pending,0);a.close();
});
await check('choosing remote discards only the explicitly selected local draft',async()=>{
  const env=environment(),a=env.create(),item=todo();await a.save(item,0);await a.sync();env.cloud.set(item.id,{...item,title:'采用云端',revision:2,updatedAt:1});env.setOnline(true);await a.sync();const conflict=a.status.conflicts[0];
  await assert.rejects(()=>a.resolve(item.id,'remote','outdated-token'),/刚刚发生变化/);
  await a.resolve(item.id,'remote',conflict.token);await a.sync();assert.equal((await a.snapshot())[0].title,'采用云端');assert.equal(a.status.pending,0);a.close();
});
await check('a lost HTTP reply after server commit does not duplicate items or increment twice',async()=>{
  const env=environment(),a=env.create(),item=todo();await a.save(item,0);await a.sync();env.failReply();env.setOnline(true);await a.sync();assert.equal(a.status.pending,1);await a.sync();assert.equal(env.writes,1);assert.equal(env.cloud.size,1);assert.equal(a.status.pending,0);a.close();
});
await check('a newer cloud edit invalidates an older conflict decision',async()=>{
  const env=environment(),a=env.create(),item=todo();await a.save(item,0);await a.sync();env.cloud.set(item.id,{...item,title:'云端第一稿',revision:1,updatedAt:1});env.setOnline(true);await a.sync();
  const token=a.status.conflicts[0].token;env.cloud.set(item.id,{...item,title:'云端第二稿',revision:2,updatedAt:2});await a.sync();
  await assert.rejects(()=>a.resolve(item.id,'local',token),/刚刚发生变化/);assert.equal(env.cloud.get(item.id).title,'云端第二稿');assert.equal(a.status.pending,1);a.close();
});
await check('editing while an older upload is in flight preserves and rebases the newer edit',async()=>{
  const env=environment(),a=env.create(),item=todo();const first=await a.save(item,0);await a.sync();
  let release,arrived;const reached=new Promise(resolve=>{arrived=resolve;});const gate=new Promise(resolve=>{release=resolve;});let firstCall=true;
  env.pause(async()=>{if(firstCall){firstCall=false;arrived();await gate;}});env.setOnline(true);const syncing=a.sync();await reached;
  await a.save({...item,title:'上传过程中继续修改'},first.revision);release();await syncing;
  assert.equal(env.cloud.get(item.id).title,'上传过程中继续修改');assert.equal(env.cloud.get(item.id).revision,2);assert.equal(a.status.pending,0);a.close();
});
await check('two local windows using the same account retain independent queued items',async()=>{
  const env=environment(),a=env.create(),b=env.create();await Promise.all([a.save(todo('窗口A'),0),b.save(todo('窗口B'),0)]);await Promise.all([a.sync(),b.sync()]);assert.equal((await a.snapshot()).length,2);env.setOnline(true);await a.sync();assert.equal(env.cloud.size,2);a.close();b.close();
});
await check('a changed browser account cannot receive the previous account queue',async()=>{
  const env=environment(),a=env.create();await a.save(todo(),0);await a.sync();env.setAccount('account-b');env.setOnline(true);await a.sync();assert.equal(env.writes,0);assert.equal(a.status.phase,'unauthorized');assert.equal(a.status.pending,1);a.close();
});
await check('server validation failure leaves the local draft pending, never marked synced',async()=>{
  const env=environment(),a=env.create();await a.save(todo(),0);await a.sync();env.rejectWrites();env.setOnline(true);await a.sync();assert.equal(a.status.phase,'error');assert.equal(a.status.pending,1);assert.equal((await a.snapshot()).length,1);a.close();
});
await check('invalid local input is rejected before the durable queue is changed',async()=>{
  const env=environment(),a=env.create();await assert.rejects(()=>a.save({...todo(),title:''},0));assert.equal((await a.snapshot()).length,0);a.close();
});
console.log(JSON.stringify({passed,scope:'offline-core',cloudDataChanged:false,realEmailSent:false}));
