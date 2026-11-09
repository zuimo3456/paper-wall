// Disposable integration fixture, never part of the shipped application.
// Credentials/cookies remain in the parent process pipe; no real mail provider.
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {once} from 'node:events';

const [phase,database,candidate]=process.argv.slice(2);
if(!['seed','verify','different-signing-config'].includes(phase)||!/^paper_wall_recovery_(src|dst)_[a-f0-9]+$/.test(database))throw new Error('Unexpected disposable fixture scope');
const require=createRequire(resolve(candidate,'package.json')),pg=require('pg');
const {createAccountApplication}=await import(pathToFileURL(resolve(candidate,'accounts-server/application.ts')).href);
let input='';for await(const chunk of process.stdin)input+=chunk;
const previous=input?JSON.parse(input):null;
const state=previous||{secret:randomBytes(48).toString('base64url'),passwordA:randomBytes(24).toString('base64url'),passwordB:randomBytes(24).toString('base64url'),emailA:'qa-recovery-a-'+randomBytes(6).toString('hex')+'@example.invalid',emailB:'qa-recovery-b-'+randomBytes(6).toString('hex')+'@example.invalid'};
const secret=phase==='different-signing-config'?randomBytes(48).toString('base64url'):state.secret;
const base='http://127.0.0.1:5183',runtime={stage:'local-preview',baseURL:base,origin:base,listenPort:5183};
let config={host:'/var/run/postgresql',user:'paper-wall',database,max:4};
if(process.env.PAPER_QA_LOCAL==='1'){
  const local=JSON.parse(readFileSync(resolve(process.env.LOCALAPPDATA,'PaperWall/accounts-preview/local-secrets.json'),'utf8'));
  config={host:'127.0.0.1',port:55432,user:'paper_preview',password:local.password,database,max:4};
}
const pool=new pg.Pool(config),captured=new Map();
const mail={mode:'local-preview',page:()=>null,send:async(kind,to,url)=>{captured.set(to+':'+kind,url);}};
const {server}=await createAccountApplication({runtime,pool,secret,mail,publicDir:resolve(candidate,'public')});
const checks=[];
function verify(condition,name){if(!condition)throw new Error('Recovery fixture check failed: '+name);checks.push(name);}
function jar(values=[]){return new Map(values);}
async function request(path,{method='GET',body,cookies=jar()}={}){
  const response=await fetch(base+path,{method,redirect:'manual',headers:{Origin:base,...(body===undefined?{}:{'Content-Type':'application/json'}),...(cookies.size?{Cookie:[...cookies].map(([key,value])=>key+'='+value).join('; ')}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  for(const header of response.headers.getSetCookie()){const pair=header.split(';')[0],position=pair.indexOf('=');cookies.set(pair.slice(0,position),pair.slice(position+1));}
  const text=await response.text();let data;try{data=JSON.parse(text);}catch{data=null;}
  return {status:response.status,data,location:response.headers.get('location')};
}
async function login(email,password,cookies){return request('/api/auth/sign-in/email',{method:'POST',cookies,body:{email,password}});}
async function register(email,password,name,cookies){
  const result=await request('/api/auth/sign-up/email',{method:'POST',body:{email,password,name,callbackURL:base+'/account/verified'}});
  verify(result.status===200&&result.data.token===null,'register-without-auto-session-'+name);
  const url=captured.get(email+':verify');verify(!!url&&new URL(url).origin===base,'capture-only-verify-'+name);
  const response=await request(new URL(url).pathname+new URL(url).search);verify(response.status===302&&!new URL(response.location,base).searchParams.has('error'),'email-verification-'+name);
  verify((await login(email,password,cookies)).status===200,'initial-login-'+name);
}
async function items(cookies){const response=await request('/api/items',{cookies});verify(response.status===200,'private-wall-readable');return response.data.items.slice().sort((a,b)=>a.id.localeCompare(b.id));}
async function save(item,revision,cookies){const result=await request('/api/items',{method:'PUT',body:{item,revision},cookies});verify(result.status===200,'private-wall-write');return result.data.item;}
async function fingerprints(){
  const names=(await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(row=>row.tablename);
  verify(['user','account','session','verification','private_wall_items'].every(name=>names.includes(name)),'full-auth-schema-present');
  const result={};
  for(const name of names){if(!/^[a-zA-Z_]+$/.test(name))throw new Error('Unexpected fixture table name');const rows=await pool.query(`SELECT to_jsonb(t)::text AS value FROM "${name}" t ORDER BY to_jsonb(t)::text`);result[name]={rows:rows.rowCount,sha256:createHash('sha256').update(rows.rows.map(row=>row.value).join('\n')).digest('hex')};}
  return result;
}
async function compareWalls(a,b){
  verify(JSON.stringify(await items(a))===JSON.stringify(state.itemsA),'account-A-payloads-revisions-layout-archive-preserved');
  verify(JSON.stringify(await items(b))===JSON.stringify(state.itemsB),'account-B-payloads-and-isolation-preserved');
  const exported=await request('/api/export',{cookies:a});verify(exported.status===200&&JSON.stringify(exported.data.items.slice().sort((x,y)=>x.id.localeCompare(y.id)))===JSON.stringify(state.itemsA),'owner-only-export-preserved');
  const denied=await request('/api/items',{method:'PUT',cookies:b,body:{item:state.paperA,revision:1}});verify(denied.status===409,'B-cannot-overwrite-A-paper');
}
let result;
try{
  server.listen(5183,'127.0.0.1');await once(server,'listening');
  if(phase==='seed'){
    const a=jar(),b=jar();await register(state.emailA,state.passwordA,'合成账号A',a);await register(state.emailB,state.passwordB,'合成账号B',b);
    const now=Date.now(),id=randomUUID();
    state.todoA={id,kind:'todo',title:'合成A：恢复后保留',note:'仅用于隔离恢复演练',createdAt:now,archivedAt:null};
    await save(state.todoA,0,a);await save({...state.todoA,note:'第二版'},1,a);state.todoA.note='第三版：中文与版本号';await save(state.todoA,2,a);
    state.paperA={id:randomUUID(),kind:'paper',title:'合成阶段计划',note:'归档与纸张位置恢复',createdAt:now,archivedAt:now,color:'sage',x:380,y:140,tilt:-1.2,stages:[{id:randomUUID(),text:'第一阶段',done:true},{id:randomUUID(),text:'第二阶段',done:true}]};
    await save(state.paperA,0,a);
    const layout={id:'2ce1919e-cb47-4d06-b360-56c727511ca0',kind:'layout',title:'近期事项',createdAt:now,archivedAt:null,x:50,y:70};
    await save(layout,0,a);await save({...state.todoA,title:'合成B：相同ID独立记录',note:'只有B可见'},0,b);await save({...layout,x:900,y:300},0,b);
    state.itemsA=await items(a);state.itemsB=await items(b);
    verify(state.itemsA.length===3&&state.itemsB.length===2,'two-owners-five-private-items');
    verify(state.itemsA.find(item=>item.id===id).revision===3,'source-revision-three');
    await compareWalls(a,b);
    verify((await request('/api/auth/request-password-reset',{method:'POST',body:{email:state.emailB,redirectTo:base+'/account/reset'}})).status===200,'pending-reset-created-before-backup');
    state.pendingResetB=captured.get(state.emailB+':reset');verify(!!state.pendingResetB,'pending-reset-captured-in-memory');
    state.cookiesA=[...a];state.cookiesB=[...b];state.fingerprints=await fingerprints();
    verify(state.fingerprints.verification.rows>=1,'verification-record-included-in-backup');
    result={state,results:{phase,checks,tables:Object.fromEntries(Object.entries(state.fingerprints).map(([key,value])=>[key,value.rows])),realEmailSent:false}};
  }else if(phase==='verify'){
    const restored=await fingerprints();verify(JSON.stringify(restored)===JSON.stringify(state.fingerprints),'all-table-row-fingerprints-restored-exactly');
    const oldA=jar(state.cookiesA),oldB=jar(state.cookiesB);await compareWalls(oldA,oldB);
    const a=jar(),b=jar();verify((await login(state.emailA,state.passwordA,a)).status===200,'restored-password-A-login');verify((await login(state.emailB,state.passwordB,b)).status===200,'restored-password-B-login');
    await compareWalls(a,b);
    const pending=new URL(state.pendingResetB),callback=await request(pending.pathname+pending.search);
    verify(callback.status===302&&new URL(callback.location,base).pathname==='/account/reset','restored-pending-reset-token-opens');
    const token=new URL(callback.location,base).searchParams.get('token');
    const previousPassword=state.passwordB;state.passwordB=randomBytes(24).toString('base64url');
    verify((await request('/api/auth/reset-password',{method:'POST',body:{token,newPassword:state.passwordB}})).status===200,'restored-token-resets-password');
    verify((await request('/api/items',{cookies:oldB})).status===401&&(await request('/api/items',{cookies:b})).status===401,'reset-revokes-restored-B-sessions');
    verify((await login(state.emailB,previousPassword,jar())).status===401,'old-password-rejected-after-recovery-reset');
    verify((await request('/api/auth/reset-password',{method:'POST',body:{token,newPassword:previousPassword}})).status===400,'restored-reset-token-remains-single-use');
    const freshB=jar();verify((await login(state.emailB,state.passwordB,freshB)).status===200,'new-password-works-with-restored-data');
    await compareWalls(oldA,freshB);state.cookiesA=[...a];state.cookiesB=[...freshB];
    result={state,results:{phase,checks,tableFingerprintsMatched:true,realEmailSent:false}};
  }else{
    verify((await request('/api/items',{cookies:jar(state.cookiesA)})).status===401,'different-test-signing-config-rejects-A-cookie');
    verify((await request('/api/items',{cookies:jar(state.cookiesB)})).status===401,'different-test-signing-config-rejects-B-cookie');
    const a=jar(),b=jar();verify((await login(state.emailA,state.passwordA,a)).status===200,'fresh-login-A-with-different-test-config');verify((await login(state.emailB,state.passwordB,b)).status===200,'fresh-login-B-with-different-test-config');await compareWalls(a,b);
    result={results:{phase,checks,oldCookiesRejected:true,passwordsAndItemsPreserved:true,realEmailSent:false}};
  }
}finally{
  server.closeIdleConnections();await new Promise(resolve=>server.close(resolve));await pool.end();
}
// Parent captures this pipe privately. Never forward fixture state to a UI/log.
console.log('PAPER_RECOVERY_FIXTURE '+JSON.stringify(result));
