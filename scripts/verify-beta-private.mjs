import {join as localPath} from "node:path";
import assert from "node:assert/strict";
import {request as httpRequest} from "node:http";
import {randomBytes,randomUUID} from "node:crypto";
import {once} from "node:events";
import {readFileSync} from "node:fs";
import pg from "pg";
import {getMigrations} from "better-auth/db/migration";
import {hashPassword} from "better-auth/crypto";
import {accountRuntime,PRIVATE_BETA_DATABASE_URL,PRIVATE_BETA_ORIGIN} from "../accounts-server/runtime-config.ts";
import {accountAuthOptions} from "../accounts-server/auth-options.ts";
import {configureBetaAuth,createAccountApplication} from "../accounts-server/application.ts";
import {installBetaCapacity,betaCapacity} from "../accounts-server/beta-capacity.ts";
import {betaAdmin} from "../accounts-server/beta-admin.ts";
import {OfflineWall} from "../accounts-web/offline-wall.ts";
import {betaFeedback} from "../accounts-server/beta-feedback.ts";
const ownerId=randomBytes(16).toString("hex"),secret=randomBytes(48).toString("hex"),origin=PRIVATE_BETA_ORIGIN;
const env={NODE_ENV:"production",ACCOUNTS_DEPLOYMENT_MODE:"beta-private",ACCOUNTS_URL:origin,DATABASE_URL:PRIVATE_BETA_DATABASE_URL,ACCOUNTS_MAIL_MODE:"disabled",BETTER_AUTH_SECRET:secret,BETA_OWNER_ID:ownerId,ACCOUNTS_ICP_NUMBER:"辽ICP备2026027770号-1"};
const runtime=accountRuntime(env);assert.equal(runtime.stage,"beta-private");
for(const change of [{ACCOUNTS_URL:"https://zhishangwall.cn"},{DATABASE_URL:"postgresql://paper-wall@localhost/paper_wall?host=/var/run/postgresql"},{NODE_ENV:"development"},{ACCOUNTS_MAIL_MODE:"local-preview"},{SES_DELIVERY_ENABLED:"1"},{BETA_OWNER_ID:"bad"}])assert.throws(()=>accountRuntime({...env,...change}));
const health=await (await fetch("http://127.0.0.1:5190/healthz")).json();assert.equal(health.mode,"local-beta-020");
const {password}=JSON.parse(readFileSync(localPath(process.env.LOCALAPPDATA,"PaperWall/beta-020/local-secrets.json"),"utf8"));const config={host:"127.0.0.1",port:55490,user:"paper_preview",password};const db="paper_beta_020_test_"+randomBytes(8).toString("hex");
const admin=new pg.Client({...config,database:"postgres"});await admin.connect();let pool,server,created=false;
try{
  await admin.query("CREATE DATABASE "+db);created=true;pool=new pg.Pool({...config,database:db});
  // The peer-only production install must never accept this TCP test database.
  await assert.rejects(installBetaCapacity(pool,true),/Dedicated local Beta or isolated private peer/);
  process.env.NODE_ENV="production";const mail={mode:"disabled",page:()=>null,send:async()=>{throw Error("Unexpected email");}};
  const options=accountAuthOptions(runtime,pool,secret,mail);configureBetaAuth(options,true);await(await getMigrations(options)).runMigrations();await installBetaCapacity(pool);
  const fixture={name:"Synthetic owner",email:"owner-"+randomUUID()+"@example.invalid",password:randomBytes(18).toString("hex")};
  const hash=await hashPassword(fixture.password);
  await pool.query('INSERT INTO "user" (id,name,email,"emailVerified","createdAt","updatedAt") VALUES ($1,$2,$3,false,now(),now())',[ownerId,fixture.name,fixture.email]);
  await pool.query('INSERT INTO account (id,"accountId","providerId","userId",password,"createdAt","updatedAt") VALUES ($1,$2,\'credential\',$2,$3,now(),now())',[randomUUID(),ownerId,hash]);
  await pool.query("UPDATE beta_control SET owner_id=$1,paused=true",[ownerId]);
  const {server:s}=await createAccountApplication({runtime,pool,secret,mail,beta:{install:installBetaCapacity,capacity:betaCapacity,admin:(p,a,s,c)=>betaAdmin(p,a,s,c,true),feedback:betaFeedback}});server=s;server.listen(5191,"127.0.0.1");await once(server,"listening");
  const request=(path,method="GET",body,cookie="",accountId="")=>new Promise((done,reject)=>{const payload=body?JSON.stringify(body):undefined;const req=httpRequest({host:"127.0.0.1",port:5191,path,method,headers:{Host:"beta.zhishangwall.cn",Origin:origin,Cookie:cookie,"X-Paper-Account-Id":accountId,"Content-Type":"application/json",...(payload?{"Content-Length":Buffer.byteLength(payload)}:{})}},res=>{let text="";res.on("data",c=>text+=c);res.on("end",()=>{let data;try{data=JSON.parse(text)}catch{data=null}done({status:res.statusCode,data,cookies:res.headers["set-cookie"]||[]});});});req.on("error",reject);req.end(payload);});
  const info=await request("/api/runtime");assert.equal(info.status,200);assert.equal(info.data.stage,"beta-private");assert.equal(info.data.beta.privateOnly,true);assert.equal(info.data.beta.paused,true);
  assert.equal((await request("/api/auth/sign-up/email","POST",{email:"no@example.invalid",name:"no",password:fixture.password})).status,404);
  assert.equal((await request("/api/auth/request-password-reset","POST",{email:fixture.email})).status,404);
  assert.equal((await request("/api/beta/feedback/inbox?page=1")).status,401);
  const bad=await request("/api/auth/sign-in/email","POST",{email:"bad@example.invalid",password:fixture.password});assert.equal(bad.status,401);
  const login=await request("/api/auth/sign-in/email","POST",{email:fixture.email,password:fixture.password});assert.equal(login.status,200);assert.equal(login.data.user.emailVerified,false);
  const token=login.cookies.find(s=>s.startsWith("__Secure-paper-beta-020.session_token="));assert.ok(token&&token.includes("Secure")&&token.includes("HttpOnly"));const cookie=token.split(";")[0];
  assert.equal((await request("/api/auth/get-session","GET",undefined,cookie)).data.user.id,ownerId);
  const directory=await request("/api/beta/admin","GET",undefined,cookie);assert.equal(directory.data.privateOnly,true);assert.equal(directory.data.users.length,1);
  assert.equal((await request("/api/beta/admin","POST",{type:"registration",paused:false,revision:directory.data.revision},cookie,ownerId)).status,403);
  assert.equal((await request("/api/beta/feedback","POST",{id:randomUUID(),category:"使用建议",body:"Synthetic feedback"},cookie,ownerId)).status,200);
  assert.equal((await request("/api/beta/feedback/inbox?page=1","GET",undefined,cookie,ownerId)).data.total,1);
  assert.equal((await request("/api/items","GET",undefined,cookie,ownerId)).data.items.length,0);
  assert.equal((await request("/api/auth/delete-user","POST",{password:fixture.password,confirmation:"注销"},cookie)).status,404);
  assert.equal((await request("/__local-mail/old")).status,404);
  console.log("PASS private Beta strict production runtime, peer guard, closed registration, secure scoped cookie, password owner authentication without verification, private feedback, no mail/reset/deletion");
  // Upgrade in place, preserving the original owner's session and feedback.
  await new Promise(done=>server.close(done));
  const community=accountRuntime({...env,ACCOUNTS_DEPLOYMENT_MODE:"beta-community"});
  const start=async()=>{
    ({server}=await createAccountApplication({runtime:community,pool,secret,mail,beta:{
      install:installBetaCapacity,capacity:betaCapacity,admin:betaAdmin,feedback:betaFeedback}}));
    server.listen(5191,"127.0.0.1");await once(server,"listening");
  };
  await start();
  const runtimeState=async()=> (await request("/api/runtime")).data.beta;
  assert.deepEqual(await runtimeState(),{limit:50,remaining:49,paused:true,community:true});
  const signup=()=>request("/api/auth/sign-up/email","POST",{name:"Synthetic tester",email:randomUUID()+"@example.invalid",password:randomBytes(24).toString("hex")});
  assert.equal((await signup()).data.code,"BETA_PAUSED");
  const toggle=async paused=>{
    const current=await request("/api/beta/admin","GET",undefined,cookie);
    assert.equal(current.status,200);
    assert.equal((await request("/api/beta/admin","POST",{type:"registration",paused,revision:current.data.revision},cookie,ownerId)).status,200);
  };
  await toggle(false);
  assert.equal((await request("/api/auth/delete-user","POST",{password:fixture.password,confirmation:"注销"},cookie)).status,403);
  const member=await signup();assert.equal(member.status,200);
  const memberId=member.data.user.id;
  assert.equal(member.data.user.emailVerified,false);
  const mc=member.cookies.find(s=>s.startsWith("__Secure-paper-beta-020.session_token=")).split(";")[0];
  // Exercise the actual offline queue too. A valid Beta session is not
  // proof of mailbox ownership. Non-Beta clients still require verification.
  function wall(id,cookie,beta){
    let state={version:1,items:[],changes:{},conflicts:{},lastSync:0,counter:0};
    return new OfflineWall({accountId:id,beta,broadcast:false,online:()=>true,
      store:{read:async()=>structuredClone(state),update:async edit=>{
        const draft=structuredClone(state);edit(draft);state=draft;return structuredClone(state);
      }},
      fetcher:async(path,init)=>{
        const r=await request(path,init.method||"GET",init.body?JSON.parse(init.body):undefined,cookie,id);
        return Response.json(r.data,{status:r.status});
      }});
  }
  const author=wall(memberId,mc,true),other=wall(ownerId,cookie,true);
  const regular=wall(memberId,mc,false),switched=wall(memberId,cookie,true);
  await regular.sync();assert.equal(regular.status.phase,"unauthorized");
  await switched.sync();assert.equal(switched.status.phase,"unauthorized");
  await author.sync();assert.equal(author.status.phase,"ready");
  const card={id:randomUUID(),kind:"todo",note:"",createdAt:1,archivedAt:null,title:"Beta feedback test"};
  await author.save(card,0);await author.sync();assert.equal(author.status.pending,0);
  const secondDevice=wall(memberId,mc,true);await secondDevice.sync();
  assert.equal((await secondDevice.read())[0]?.title,card.title);
  await other.sync();assert.equal(other.status.phase,"ready");assert.equal((await other.read()).length,0);
  for(const w of [author,other,regular,switched,secondDevice])w.close();
  console.log("PASS unverified Beta session, queue upload, separate device read, owner isolation, wrong-user and non-Beta blocks");
  const inbox="/api/beta/feedback/inbox?page=1";
  assert.equal((await request(inbox,"GET",undefined,mc,memberId)).status,403);
  assert.equal((await request("/api/beta/admin","GET",undefined,mc)).status,403);
  assert.equal((await request("/api/beta/feedback","POST",{id:randomUUID(),category:"使用建议",body:"Beta 022"},mc,memberId)).status,200);
  assert.equal((await request(inbox,"GET",undefined,cookie,ownerId)).data.total,2);
  await pool.query(`INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt")
    SELECT 'test-'||i,'fixture','test-'||i||'@example.invalid',false,now(),now() FROM generate_series(1,47) i`);
  assert.equal((await runtimeState()).remaining,1);
  const race=await Promise.all([signup(),signup(),signup()]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409,409]);
  assert.equal((await signup()).data.code,"BETA_FULL");
  await new Promise(done=>server.close(done));await start();
  assert.equal((await runtimeState()).remaining,0);
  assert.equal((await request("/api/items","GET",undefined,mc,memberId)).status,200);
  assert.equal((await request(inbox,"GET",undefined,cookie,ownerId)).data.total,2);
  await toggle(true);
  assert.equal((await signup()).data.code,"BETA_PAUSED");
  assert.equal((await request("/api/auth/request-password-reset","POST",{email:fixture.email})).status,404);
  console.log("PASS community upgrade, 49 open seats, no email, auto-login, owner-only feedback, 50th race, restart, pause");
}finally{if(server?.listening)await new Promise(done=>server.close(done));await pool?.end();if(created&&/^paper_beta_020_test_[0-9a-f]{16}$/.test(db))await admin.query("DROP DATABASE "+db);await admin.end();}
