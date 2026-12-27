import assert from "node:assert/strict";
import {once} from "node:events";
import {randomBytes,randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import pg from "pg";
import {createAccountApplication} from "../accounts-server/application.ts";
import {betaAdmin} from "../accounts-server/beta-admin.ts";
import {betaFeedback} from "../accounts-server/beta-feedback.ts";
import {installBetaCapacity,betaCapacity} from "../accounts-server/beta-capacity.ts";

// Only the launcher’s isolated loopback cluster is accepted. Never exercise
// mutations against the preview users or their mailbox.
const health=await (await fetch("http://127.0.0.1:5190/healthz")).json();
assert.equal(health.mode,"local-beta-020");
const {password}=JSON.parse(readFileSync(join(process.env.LOCALAPPDATA,"PaperWall/beta-020/local-secrets.json"),"utf8"));
const config={host:"127.0.0.1",port:55490,user:"paper_preview",password};
const db="paper_beta_020_test_"+randomBytes(8).toString("hex");
const admin=new pg.Client({...config,database:"postgres"});
await admin.connect();
let pool,server,created=false;
try{
  await admin.query("CREATE DATABASE "+db);created=true;
  pool=new pg.Pool({...config,database:db,max:9});
  const origin="http://127.0.0.1:5191",runtime={origin,baseURL:origin,listenPort:5191,stage:"local-preview"};
  const mailbox=new Map();
  const mail={mode:"local-preview",page:()=>null,send:async(kind,to,url)=>{
    assert.ok(new URL(url).origin===origin);mailbox.set(kind+to,url);
  }};
  const options={pool,runtime,mail,secret:randomBytes(48).toString("hex"),beta:{install:installBetaCapacity,capacity:betaCapacity,admin:betaAdmin,feedback:betaFeedback}};
  await assert.rejects(createAccountApplication({...options,runtime:{...runtime,stage:"owner-only"}}),/dedicated local/);
  const app=await createAccountApplication(options);
  server=app.server;
  server.listen(5191,"127.0.0.1");await once(server,"listening");
  async function request(path,body,cookie="",method=body?"POST":"GET",actor=""){
    const r=await fetch(origin+path,{method,headers:{Origin:origin,Cookie:cookie,"X-Paper-Account-Id":actor,"Content-Type":"application/json","X-Paper-Zones":"1"},
      body:body?JSON.stringify(body):undefined,redirect:"manual"});
    return {status:r.status,data:await r.json().catch(()=>null),cookie:r.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ")};
  }
  const account=()=>({name:"Beta",email:randomUUID()+"@example.invalid",password:randomBytes(18).toString("hex")});
  const register=user=>request("/api/auth/sign-up/email",{...user,callbackURL:origin+"/account/verified"});
  const login=user=>request("/api/auth/sign-in/email",{email:user.email,password:user.password});
  const verify=async user=>{
    const url=mailbox.get("verify"+user.email);assert.ok(url);
    const r=await fetch(url,{redirect:"manual"});
    assert.ok([200,302].includes(r.status)&&!r.headers.get("location")?.includes("error="));
  };
  const remaining=async()=> (await request("/api/runtime")).data.beta.remaining;
  if(process.argv.includes("--distinct")){
    await checkDistinctWalls({auth:app.auth,origin,account,mailbox,remaining,request});
  }else if(process.argv.includes("--admin")){
    const make=async()=>{
      const u=account();
      assert.equal((await register(u)).status,200);
      await verify(u);
      const {cookie,data}=await login(u);
      return {id:data.user.id,cookie};
    };
    const a=await make(),b=await make(),c=await make();
    const pending=account();
    assert.equal((await register(pending)).status,200);
    const list=u=>request("/api/beta/admin",null,u?.cookie);
    const post=(u,cmd,actor=u.id)=>request("/api/beta/admin",cmd,u.cookie,"POST",actor);
    assert.equal((await list()).status,401);
    assert.equal((await list(a)).status,403);
    await pool.query("UPDATE beta_control SET owner_id=$1",[a.id]);
    const access=await request("/api/beta/access",null,a.cookie);
    assert.equal(access.data.owner,true);
    const info=(await list(a)).data;
    assert.equal(info.users.length,4);
    assert.equal(info.users.find(x=>x.id===a.id).role,"owner");
    const grant={type:"permissions",target:b.id,revision:0,rights:{registration:false,sessions:false}};
    assert.equal((await post(a,grant,b.id)).status,403);
    assert.equal((await post(b,grant)).status,403);
    assert.equal((await post(a,{...grant,target:a.id})).status,403);
    assert.equal((await post(a,{...grant,target:info.users.find(x=>!x.verified).id})).status,403);
    assert.equal((await post(a,grant)).status,200);
    const readonly=(await list(b)).data;
    assert.equal(readonly.events.length,0);
    assert.ok(readonly.users.find(x=>x.id===c.id).email.includes("***"));
    const pause={type:"registration",paused:true,revision:1};
    assert.equal((await post(b,pause)).status,403);
    assert.equal((await post(b,{...grant,target:c.id,revision:1})).status,403);
    assert.equal((await post(a,{...grant,revision:1,rights:{registration:true,sessions:true}})).status,200);
    assert.equal((await post(a,pause)).status,409);
    assert.equal((await post(b,{...pause,revision:2})).status,200);
    assert.equal((await register(account())).data.code,"BETA_PAUSED");
    await verify(pending);
    assert.equal((await login(pending)).status,200);
    assert.equal((await request("/api/items",null,c.cookie)).status,200);
    const logout={type:"logout",target:c.id,revision:3};
    assert.equal((await post(b,{...logout,target:a.id})).status,403);
    assert.equal((await post(b,logout)).status,200);
    assert.equal((await request("/api/items",null,c.cookie)).status,401);
    assert.equal((await post(a,{...grant,revision:4,rights:null})).status,200);
    assert.equal((await list(b)).status,403);
    assert.equal((await post(b,{...pause,paused:false,revision:5})).status,403);
    assert.equal((await post(a,{...pause,paused:false,revision:5})).status,200);
    assert.equal((await register(account())).status,200);
    assert.equal((await list(a)).data.events.length,6);
    console.log("PASS admin scopes, privacy, stale changes, registration, sessions, revocation and audit");
  }else if(process.argv.includes("--feedback")){
    const make=async()=>{const u=account();assert.equal((await register(u)).status,200);await verify(u);const {cookie,data}=await login(u);return {...u,id:data.user.id,cookie};};
    const owner=await make(),member=await make(),other=await make();
    await pool.query("UPDATE beta_control SET owner_id=$1",[owner.id]);
    const inbox=u=>request("/api/beta/feedback/inbox?page=1",null,u?.cookie,"GET",u?.id);
    const submit=(u,body,id=u?.id)=>request("/api/beta/feedback",body,u?.cookie,"POST",id);
    const importFile=(u,body)=>request("/api/beta/feedback/import",body,u?.cookie,"POST",u?.id);
    const content={id:randomUUID(),category:"同步问题",body:"<img src=x onerror=alert(1)>\n仅用户输入文本"};
    assert.equal((await submit(null,content)).status,401);
    assert.equal((await submit(member,content,other.id)).status,403);
    assert.equal((await submit(member,{...content,body:" "})).status,400);
    assert.equal((await submit(member,{...content,body:"a".repeat(1201)})).status,400);
    assert.equal((await submit(member,{...content,email:other.email})).status,400);
    assert.equal((await inbox(member)).status,403);
    assert.equal((await submit(member,content)).status,200);
    assert.equal((await submit(member,content)).status,200);
    assert.equal((await submit(member,{...content,body:"different"})).status,409);
    await pool.query("INSERT INTO beta_staff(user_id,granted_by,registration,sessions) VALUES($1,$2,true,true)",[other.id,owner.id]);
    assert.equal((await inbox(other)).status,403);
    const f={format:"paperwall-beta-feedback-v1",id:randomUUID(),name:"体验用户",email:"offline@example.invalid",category:"使用建议",body:"<script>alert(1)</script>",createdAt:new Date().toISOString()};
    assert.equal((await importFile(other,f)).status,403);
    assert.equal((await importFile(owner,{...f,unknown:true})).status,400);
    assert.equal((await importFile(owner,f)).status,200);
    assert.equal((await importFile(owner,f)).status,409);
    const result=await inbox(owner);assert.equal(result.status,200);assert.equal(result.data.total,2);
    const own=result.data.feedback.find(x=>x.source==="local"),fromFile=result.data.feedback.find(x=>x.source==="imported");
    assert.equal(own.email,member.email);assert.equal(own.body,content.body);assert.equal(fromFile.email,f.email);assert.equal(fromFile.body,f.body);
    assert.equal((await inbox(member)).status,403);
    for(let n=1;n<10;n++)assert.equal((await submit(member,{...content,id:randomUUID()})).status,200);
    assert.equal((await submit(member,{...content,id:randomUUID()})).status,429);
    await new Promise(done=>server.close(done));
    const restarted=await createAccountApplication(options);server=restarted.server;server.listen(5191,"127.0.0.1");await once(server,"listening");
    assert.equal((await inbox(owner)).data.total,11);
    assert.equal((await inbox(member)).status,403);
    assert.equal((await request("/api/auth/delete-user",{password:member.password,confirmation:"注销"},member.cookie)).status,200);
    assert.equal((await inbox(owner)).data.total,1);
    console.log("PASS feedback submission, idempotency, validation, owner-only inbox, imported identity and duplicate rejection, daily limits, restart, deletion, rendered text payload");
  }else await checkLifecycle();
  async function checkLifecycle(){
    const a=account(),b=account();
    assert.equal(await remaining(),50);
    assert.ok([400,422].includes((await register({...a,password:"short"})).status));
    assert.equal(await remaining(),50);
    assert.equal((await register(a)).status,200);
    assert.equal(await remaining(),49);
    assert.equal((await login(a)).data.code,"EMAIL_NOT_VERIFIED");
    assert.equal((await request("/api/items")).status,401);
    await verify(a);
    assert.equal((await request("/api/items")).status,401);
    const session=await login(a);assert.equal(session.status,200);
    assert.ok(session.cookie.startsWith("paper-beta-020."));
    assert.equal((await register(b)).status,200);
    await verify(b);
    const sb=await login(b);assert.equal(sb.status,200);
    const item={id:randomUUID(),kind:"todo",title:"仅合成账号 A 可见",createdAt:1,archivedAt:null,note:""};
    assert.equal((await request("/api/items",{item,revision:0},session.cookie,"PUT")).status,200);
    assert.equal((await request("/api/items",null,session.cookie)).data.items.length,1);
    assert.deepEqual((await request("/api/items",null,sb.cookie)).data.items,[]);
    console.log("PASS email verification, password login, private sessions and A/B data isolation");
    const late=account();assert.equal((await register(late)).status,200);
    await pool.query("UPDATE beta_seats SET reserved_until=now()-interval '1 second' WHERE reserved_until IS NOT NULL");
    assert.equal(await remaining(),48);
    // Fill with real table rows, without bypassing the registration rate limiter.
    const seed=async()=>pool.query(`INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt")
      VALUES ($1,'fixture',$2,true,now(),now())`,[randomUUID(),randomUUID()+"@example.invalid"]);
    await Promise.all(Array.from({length:47},seed));
    assert.equal(await remaining(),1);
    const race=[account(),account(),account()];
    const results=await Promise.all(race.map(register));
    const statuses=results.map(r=>r.status).sort();
    assert.deepEqual(statuses,[200,409,409]);
    assert.equal(results.filter(r=>r.data?.code==="BETA_FULL").length,2);
    const winner=race[results.findIndex(r=>r.status===200)];
    await verify(winner);
    assert.equal((await login(winner)).status,200);
    assert.equal(await remaining(),0);
    assert.equal((await register(account())).data.code,"BETA_FULL");
    await assert.rejects(seed(),/BETA_FULL/);
    const refused=await fetch(mailbox.get("verify"+late.email),{redirect:"manual"});
    assert.equal(refused.status,302);
    assert.ok(refused.headers.get("location")?.endsWith("/account/verified?error=BETA_FULL"));
    await assert.rejects(pool.query('UPDATE "user" SET "emailVerified"=true WHERE email=$1',[late.email]),/BETA_FULL/);
    assert.equal((await pool.query('SELECT count(*) FROM "user" WHERE "emailVerified"')).rows[0].count,"50");
    // Simulate the polling burst from 50 tabs sharing a network, without
    // changing the login or password-recovery throttles.
    const polls=await Promise.all(Array.from({length:50},async()=>{
      const current=await request("/api/auth/get-session",null,session.cookie);
      assert.ok(current.status===200&&current.data?.user?.email===a.email);
      return request("/api/items",null,session.cookie);
    }));
    assert.ok(polls.every(p=>p.status===200&&p.data.items[0]?.id===item.id));
    console.log("PASS 50 concurrent session and wall reads using one verified synthetic account");
    await installBetaCapacity(pool);
    assert.equal(await remaining(),0);
    console.log("PASS expiration, slot 50 contention, verified seats, database guard and restart");
    assert.equal((await login(a)).status,200);
    assert.equal((await request("/api/auth/request-password-reset",{email:a.email,redirectTo:origin+"/account/reset"})).status,200);
    const reset=mailbox.get("reset"+a.email);assert.ok(reset);
    const redirect=await fetch(reset,{redirect:"manual"});
    const token=new URL(redirect.headers.get("location"),origin).searchParams.get("token");assert.ok(token);
    const newPassword=randomBytes(24).toString("hex");
    assert.equal((await request("/api/auth/reset-password",{token,newPassword})).status,200);
    assert.equal((await request("/api/items",null,session.cookie)).status,401);
    assert.equal((await login({...a,password:newPassword})).status,200);
    assert.equal((await request("/api/auth/delete-user",{password:b.password,confirmation:"注销"},sb.cookie)).status,200);
    assert.equal(await remaining(),1);
    await verify(late);
    assert.equal(await remaining(),0);
    console.log("PASS password recovery at capacity, revoked old sessions, freed and reclaimed seat");
  }
}finally{
  if(server?.listening)await new Promise(resolve=>server.close(resolve));
  await pool?.end();
  if(created&&/^paper_beta_020_test_[0-9a-f]{16}$/.test(db))await admin.query("DROP DATABASE "+db);
  await admin.end();
}

// Fixture setup uses the local auth API in small batches. Only the session and
// wall operations below measure HTTP concurrency, not signup or mail delivery.
async function checkDistinctWalls({auth,origin,account,mailbox,remaining,request}){
  const walls=[];
  const id=randomUUID(); // identical paper IDs must remain independent across accounts
  async function prepare(n){
    const user=account(),headers=new Headers({Origin:origin});
    await auth.api.signUpEmail({headers,body:{...user,callbackURL:origin+"/account/verified"}});
    const url=new URL(mailbox.get("verify"+user.email));
    await auth.api.verifyEmail({headers,query:{token:url.searchParams.get("token")}});
    const response=await auth.api.signInEmail({headers,asResponse:true,body:{email:user.email,password:user.password}});
    assert.equal(response.status,200);
    const cookie=response.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");
    assert.ok(cookie.startsWith("paper-beta-020."));
    const item={id,kind:"paper",title:"合成纸页"+n,zone:"分区"+n,createdAt:1,archivedAt:null,note:"",
      color:"linen",x:n,y:0,tilt:0,stages:[{id:randomUUID(),text:"步骤"+n,done:false}]};
    return {cookie,item,email:user.email};
  }
  for(let i=0;i<50;i+=2)walls.push(...await Promise.all([prepare(i),prepare(i+1)]));
  assert.equal(await remaining(),0);
  assert.equal(new Set(walls.map(w=>w.cookie)).size,50);
  async function burst(label,operation){
    const results=await Promise.allSettled(walls.map(async wall=>{
      const start=performance.now();
      await operation(wall);
      return performance.now()-start;
    }));
    const errors=results.filter(r=>r.status==="rejected");
    if(errors.length)throw new Error(label+": "+errors.length+" failures",{cause:errors[0].reason});
    const times=results.map(r=>r.value).sort((a,b)=>a-b);
    console.log("PASS",label,"50/50 p95",Math.round(times[47]),"ms");
  }
  await burst("sessions",async({cookie,email})=>{
    const r=await request("/api/auth/get-session",null,cookie);
    assert.ok(r.status===200&&r.data?.user?.email===email);
  });
  for(const [revision,phase,archivedAt] of [[0,"create",null],[1,"archive",Date.now()],[2,"restore",null]]){
    await burst(phase,async({cookie,item})=>{
      const r=await request("/api/items",{item:{...item,archivedAt},revision},cookie,"PUT");
      assert.equal(r.status,200);
    });
    await burst("read after "+phase,async({cookie,item})=>{
      const r=await request("/api/items",null,cookie);
      assert.equal(r.status,200);
      assert.equal(r.data.items.length,1);
      const {updatedAt,...saved}=r.data.items[0];
      assert.ok(updatedAt>0);
      assert.deepEqual(saved,{...item,archivedAt,revision:revision+1});
    });
  }
}
