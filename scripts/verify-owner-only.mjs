import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import pg from 'pg';
import {createAccountApplication} from '../accounts-server/application.ts';
import {setOwnerPassword} from '../accounts-server/owner-account.ts';
import {accountRuntime,CONTROLLED_DATABASE_URL,CONTROLLED_ORIGIN} from '../accounts-server/runtime-config.ts';

const secret=randomBytes(48).toString('base64url');
const ownerId=randomBytes(16).toString('hex');
const icpNumber='辽ICP备2026027770号-1';
const env={NODE_ENV:'production',ACCOUNTS_DEPLOYMENT_MODE:'owner-only',ACCOUNTS_URL:CONTROLLED_ORIGIN,
  DATABASE_URL:CONTROLLED_DATABASE_URL,ACCOUNTS_MAIL_MODE:'disabled',BETTER_AUTH_SECRET:secret,
  ACCOUNTS_OWNER_ID:ownerId,ACCOUNTS_ICP_NUMBER:icpNumber};
assert.equal(accountRuntime(env).stage,'owner-only');
for(const fields of [{ACCOUNTS_OWNER_ID:''},{ACCOUNTS_ICP_NUMBER:''},{SES_DELIVERY_ENABLED:'1'},
  {ACCOUNTS_MAIL_MODE:'local-preview'},{ACCOUNTS_URL:'http://zhishangwall.cn'},{DATABASE_URL:'postgres://wrong@localhost/wrong'}]){
  assert.throws(()=>accountRuntime({...env,...fields}));
}

const {password}=JSON.parse(readFileSync(resolve(process.env.LOCALAPPDATA,'PaperWall/accounts-preview/local-secrets.json'),'utf8'));
const config={host:'127.0.0.1',port:55432,user:'paper_preview',password,database:'paper_accounts',max:2};
const admin=new pg.Pool(config);
const schema=`owner_qa_${randomBytes(8).toString('hex')}`;
const pool=new pg.Pool({...config,options:`-c search_path=${schema}`});
const origin='http://localhost:5184';
const runtime={...accountRuntime(env),baseURL:origin,origin,listenPort:5184};
const mail={mode:'disabled',page:()=>null,send:async()=>assert.fail('No mail may be sent from owner-only mode')};
const settings={pool,secret,mail};
const email='owner-preview@example.invalid';
const initialPassword=randomBytes(24).toString('base64url');
const preview=process.argv.includes('--preview');
let server;
try{
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await createAccountApplication({...settings,runtime:{...runtime,stage:'controlled'}});
  await assert.rejects(()=>createAccountApplication({...settings,runtime}),/sole owner account/);
  await setOwnerPassword(pool,ownerId,email,initialPassword);
  ({server}=await createAccountApplication({...settings,runtime}));
  server.listen(5184,'127.0.0.1');
  await once(server,'listening');

  const request=(path,{method='GET',body,cookie}={})=>fetch(origin+path,{method,
    headers:{Origin:origin,...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  const login=(pass,account=email)=>request('/api/auth/sign-in/email',{method:'POST',body:{email:account,password:pass}});
  const sessionCookie=response=>response.headers.getSetCookie().find(value=>value.includes('session_token='))?.split(';')[0];
  const first=await login(initialPassword);
  const second=await login(initialPassword);
  assert.equal(first.status,200);
  assert.equal(second.status,200);
  const cookieA=sessionCookie(first),cookieB=sessionCookie(second);
  assert.ok(cookieA&&cookieB&&cookieA!==cookieB);
  const attributes=first.headers.getSetCookie().find(value=>value.startsWith(cookieA)).split('; ').slice(1);
  assert.ok(['Secure','HttpOnly','SameSite=Lax'].every(value=>attributes.includes(value)));
  assert.equal((await (await request('/api/auth/get-session',{cookie:cookieB})).json()).user.id,ownerId);
  assert.equal((await login(initialPassword,'other@example.invalid')).status,401);
  for(const route of ['sign-up/email','send-verification-email','request-password-reset','reset-password','delete-user']){
    assert.equal((await request(`/api/auth/${route}`,{method:'POST',body:{email,password:initialPassword}})).status,404);
  }
  for(const route of ['/api/items','/api/export'])assert.equal((await request(route)).status,401);
  const runtimeInfo=await (await request('/api/runtime')).json();
  assert.equal(runtimeInfo.icpNumber,icpNumber);
  assert.equal(runtimeInfo.paperZones,true);

  const item={id:randomUUID(),title:'测试事项',kind:'todo',note:'',createdAt:Date.now(),archivedAt:null};
  assert.equal((await request('/api/items',{method:'PUT',cookie:cookieA,body:{item,revision:0}})).status,200);
  assert.equal((await (await request('/api/items',{cookie:cookieB})).json()).items[0].title,item.title);
  const archived={...item,archivedAt:Date.now()};
  assert.equal((await request('/api/items',{method:'PUT',cookie:cookieB,body:{item:archived,revision:1}})).status,200);
  assert.equal((await request('/api/items',{method:'PUT',cookie:cookieA,body:{item,revision:1}})).status,409);
  const nextPassword=randomBytes(24).toString('base64url');
  await setOwnerPassword(pool,ownerId,email,nextPassword);
  assert.equal((await request('/api/items',{cookie:cookieA})).status,401);
  assert.equal((await request('/api/items',{cookie:cookieB})).status,401);
  assert.equal((await login(initialPassword)).status,401);
  const updated=await login(nextPassword);
  assert.equal(updated.status,200);
  const exported=await (await request('/api/export',{cookie:sessionCookie(updated)})).json();
  assert.equal(exported.items[0].archivedAt,archived.archivedAt);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM "user"')).rows[0].n,1);
  console.log('PASS owner-only startup, cookies, exclusive login, registration refusal, two-session sync, archive, conflict, password recovery and export');
  if(preview){
    const testPassword='OwnerPreview2026-local';
    await setOwnerPassword(pool,ownerId,email,testPassword);
    console.log(`Local synthetic preview ready: ${origin}/`);
    await new Promise(resolve=>{
      process.once('SIGINT',resolve);
      process.once('SIGTERM',resolve);
      process.stdin.on('data',chunk=>{if(String(chunk).trim()==='stop')resolve();});
    });
    process.stdin.pause();
  }
}finally{
  if(server){server.closeIdleConnections();await new Promise(resolve=>server.close(resolve));}
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
