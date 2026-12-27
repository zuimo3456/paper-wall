import assert from "node:assert/strict";
import {randomUUID,randomBytes} from "node:crypto";
import {recoveryCopy,feedbackText} from "../accounts-web/support.ts";

const before={id:randomUUID(),kind:"paper",title:"标题".repeat(60),zone:"私人分区",archivedAt:null,note:"私人备注",color:"linen",x:1,y:1,tilt:1,
  createdAt:123,revision:5,updatedAt:400,stages:[{id:randomUUID(),done:true,text:"内部计划"}]};
const copy=recoveryCopy(before);
assert.ok(copy.archivedAt&&copy.id!==before.id&&copy.stages[0].id!==before.stages[0].id);
assert.equal(copy.title,before.title);
assert.equal(recoveryCopy({...before,title:"测试"}).title,"测试（恢复）");
assert.equal(copy.zone,before.zone);
assert.equal(before.archivedAt,null);
assert.throws(()=>recoveryCopy({...before,color:"bad"}));
const report=feedbackText("同步问题","重现步骤",false,{phase:"conflict",conflicts:[{local:before}],pending:1,message:before.note});
assert.equal(report,"同步问题\n重现步骤\n\npaperwall 0.1.8 · 网页\n同步状态 需核对 · 待同步 1 · 冲突 1");
assert.equal(feedbackText("建议","内容",true),"建议\n内容");
console.log("PASS restore identity, validation, original preservation and report allowlist");

if(process.argv.includes("--integration")){
  const {spawn,spawnSync}=await import("node:child_process");
  const {once}=await import("node:events");
  const {readFileSync}=await import("node:fs");
  const {join}=await import("node:path");
  const {setTimeout:pause}=await import("node:timers/promises");
  const {default:pg}=await import("pg");
  const {createAccountApplication}=await import("../accounts-server/application.ts");
  const {localInvitations}=await import("../accounts-server/local-invitations.ts");
  const {createServer}=await import("node:net");
  for(const port of [5180,55488,5198]){
    const probe=createServer().listen(port,"127.0.0.1");
    await once(probe,"listening");await new Promise(resolve=>probe.close(resolve));
  }
  const isolated=join(process.env.LOCALAPPDATA,"PaperWall","isolated-onboarding-018");
  const env={...process.env,LOCALAPPDATA:isolated,ACCOUNTS_DB_PORT:"55488",ACCOUNTS_TEST_URL:"http://127.0.0.1:5180"};
  const launcher=spawn(process.execPath,["scripts/dev-accounts.mjs"],{env,stdio:["pipe","ignore","pipe"],windowsHide:true});
  let diagnostic="";
  launcher.stderr.on("data",chunk=>{diagnostic+=chunk.toString().split(/\r?\n/).filter(line=>/initdb:|FATAL:|Permission denied|not found|cannot |failed to |does not exist|ENOENT|EPERM/i.test(line)&&!(/password|secret|__local-mail|postgresql:|token/i.test(line))).join(" ").slice(-450);});
  const done=once(launcher,"exit");
  let server,pool,admin;
  try{
    let live=false;
    for(let i=0;i<140&&!live;i++){
      if(launcher.exitCode!==null)throw Error("Isolated preview stopped "+diagnostic);
      await pause(250);
      try{live=(await (await fetch(env.ACCOUNTS_TEST_URL+"/healthz")).json()).mode==="local-account-preview";}catch{}
    }
    if(!live)throw Error("Isolated preview unavailable");
    const keys=JSON.parse(readFileSync(join(isolated,"PaperWall/accounts-preview/local-secrets.json"),"utf8"));
    const config={host:"127.0.0.1",user:"paper_preview",password:keys.password,port:55488};
    admin=new pg.Client({...config,database:"postgres"});await admin.connect();
    const database="paper_trial_"+randomBytes(6).toString("hex");
    await admin.query("CREATE DATABASE "+database);
    pool=new pg.Pool({...config,database});
    const {issue,revoke,gate}=await localInvitations(pool);
    const origin="http://127.0.0.1:5198";
    const runtime={stage:"local-preview",baseURL:origin,origin,listenPort:5198};
    const inbox=new Map(),accounts=[];
    const mail={mode:"local-preview",page:()=>null,send:async(kind,email,url)=>{
      assert.ok(kind==="verify"&&new URL(url).origin===origin);
      inbox.set(email,url);
    }};
    const options={runtime,pool,mail,secret:randomBytes(48).toString("hex"),inviteGate:gate};
    await assert.rejects(createAccountApplication({...options,runtime:{...runtime,stage:"owner-only"}}),/isolated/);
    ({server}=await createAccountApplication(options));
    server.listen(5198,"127.0.0.1");await once(server,"listening");
    assert.equal((await (await fetch(origin+"/api/runtime")).json()).inviteOnly,true);
    async function sign(inviteCode,name="guest",password=randomBytes(20).toString("hex")){
      const email=randomUUID()+"@example.invalid";
      const response=await fetch(origin+"/api/auth/sign-up/email",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
        body:JSON.stringify({name,email,password,inviteCode,callbackURL:origin+"/account/verified"})});
      if(response.ok)accounts.push({email,password});
      await response.text();return response.status;
    }
    assert.equal(await sign(),403);
    const revoked=await issue(1);await revoke(1);assert.equal(await sign(revoked),403);
    const old=await issue(1);await pool.query("UPDATE trial_seats SET expires_at=now() WHERE seat=1");
    assert.equal(await sign(old),403);
    const code=await issue(1);
    assert.ok([400,422].includes(await sign(code,"guest","x")));
    assert.deepEqual((await Promise.all([sign(code),sign(code)])).sort(),[200,403]);
    assert.equal(await sign(code),403);
    await assert.rejects(issue(1));
    for(let i=2;i<=5;i++)assert.equal(await sign(await issue(i)),200);
    await assert.rejects(issue(6));
    assert.equal((await pool.query('SELECT count(*) FROM "user"')).rows[0].count,"5");
    console.log("PASS real PostgreSQL and Better Auth: local gate only, expired/revoked/missing, retry, concurrent redemption, replay and five seats");
    async function login({email,password}){
      const verify=await fetch(inbox.get(email),{redirect:"manual"});
      assert.ok([200,302].includes(verify.status));
      const response=await fetch(origin+"/api/auth/sign-in/email",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify({email,password})});
      assert.equal(response.status,200);
      return response.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");
    }
    const a=await login(accounts[0]),b=await login(accounts[1]);
    const api=async(cookie,item)=>fetch(origin+"/api/items",{method:item?"PUT":"GET",
      headers:{Cookie:cookie,Origin:origin,"Content-Type":"application/json","X-Paper-Zones":"1"},
      body:item?JSON.stringify({item,revision:0}):undefined});
    assert.equal((await api(a,copy)).status,200);
    assert.deepEqual((await (await api(b)).json()).items,[]);
    const restored=(await (await api(a)).json()).items;
    assert.equal(restored.length,1);assert.equal(restored[0].zone,copy.zone);
    assert.equal(restored[0].archivedAt,copy.archivedAt);
    await new Promise(resolve=>server.close(resolve));await pool.end();pool=undefined;
    // Rehearse the local embedded cluster's snapshot restoration; no remote dumps.
    const target=database+"_restore";
    await admin.query("CREATE DATABASE "+target+" TEMPLATE "+database);
    pool=new pg.Pool({...config,database:target});
    assert.deepEqual((await pool.query("SELECT payload FROM private_wall_items")).rows,[{payload:copy}]);
    assert.equal((await pool.query("SELECT count(*) FROM trial_seats WHERE claimed_at IS NOT NULL")).rows[0].count,"5");
    console.log("PASS invitation verification, account isolation, recovery copy sync and separate PostgreSQL snapshot rehearsal");
    for(const name of ["verify-focus","verify-zones","verify-reliability","verify-offline-integration"]){
      const test=spawnSync(process.execPath,["scripts/"+name+".mjs","--integration"],{env,encoding:"utf8",windowsHide:true,timeout:90000});
      if(test.status!==0)throw Error(name+" failed "+test.stderr.match(/at file:.*\.mjs:\d+:\d+/)?.[0]);
      console.log("PASS "+name+" (isolated integration)");
    }
  }finally{
    if(server?.listening)await new Promise(resolve=>server.close(resolve));
    await pool?.end();await admin?.end();
    if(launcher.exitCode===null)launcher.stdin.end("stop\n");await done;
  }
}
