import {readFileSync,writeFileSync,mkdirSync,existsSync,cpSync} from "node:fs";
import {resolve,dirname,basename} from "node:path";
import {randomBytes} from "node:crypto";
import {spawn} from "node:child_process";
import pg from "pg";
const root=resolve(import.meta.dirname,"..");process.chdir(root);
// PostgreSQL's Windows tools require a directory encodable in the active
// system codepage; keep the local cluster outside this Chinese-named checkout.
const beta=process.argv.includes("--beta");
const origin=beta?"http://127.0.0.1:5190":"http://127.0.0.1:5180";
const database=beta?"paper_beta_020":"paper_accounts";
const data=resolve(process.env.LOCALAPPDATA||process.env.TEMP,"PaperWall",beta?"beta-020":"accounts-preview");mkdirSync(data,{recursive:true});
const keyFile=resolve(data,"local-secrets.json");
if(!existsSync(keyFile))writeFileSync(keyFile,JSON.stringify({password:randomBytes(32).toString("hex"),secret:randomBytes(48).toString("base64url")}),{mode:0o600});
const keys=JSON.parse(readFileSync(keyFile,"utf8")),port=beta?55490:Number(process.env.ACCOUNTS_DB_PORT||55432);
if(!beta&&!keys.mailPreviewKey){keys.mailPreviewKey=randomBytes(32).toString("hex");writeFileSync(keyFile,JSON.stringify(keys),{mode:0o600});}
const mailDir=resolve(data,"mail-preview"),mailPreviewURL=beta?undefined:`${origin}/__local-mail/${keys.mailPreviewKey}`;
const platform=process.platform==="win32"?"windows":process.platform;
const installed=await import(`@embedded-postgres/${platform}-${process.arch}`);
const runtime=resolve(data,"runtime-18.6.0-beta.19");
if(!existsSync(resolve(runtime,"bin",basename(installed.postgres))))cpSync(dirname(dirname(installed.postgres)),runtime,{recursive:true});
const bin=name=>resolve(runtime,"bin",basename(installed[name]));
const databaseDir=resolve(data,"postgres");
const run=(file,args)=>new Promise((resolve,reject)=>{const command=spawn(file,args,{cwd:data,windowsHide:true,env:{...process.env,LC_ALL:"C"}});let log="";command.stdout?.on("data",c=>log+=c);command.stderr?.on("data",c=>log+=c);command.on("error",reject);command.on("exit",code=>code===0?resolve():reject(new Error(`Local PostgreSQL command failed: ${log}`)));});
let started=false,child=null,stopPromise=null,postgresProcess=null;
function stop(){if(stopPromise)return stopPromise;stopPromise=(async()=>{if(child&&!child.killed)child.kill();if(started)await run(bin("pg_ctl"),["stop","-D",databaseDir,"-m","fast","-w"]);})();return stopPromise;}
process.on("SIGINT",()=>void stop().then(()=>process.exit(0)));process.on("SIGTERM",()=>void stop().then(()=>process.exit(0)));
process.stdin.on("data",chunk=>{if(String(chunk).trim()==="stop")void stop().then(()=>process.exit(0));});
try{
  if(!existsSync(resolve(data,"postgres/PG_VERSION"))){
    console.log("Preparing a local PostgreSQL cluster (first run only)…");
    const passwordFile=resolve(data,".init-password");writeFileSync(passwordFile,keys.password+"\n",{mode:0o600});
    try{await run(bin("initdb"),["-D",databaseDir,"--auth=scram-sha-256","--username=paper_preview",`--pwfile=${passwordFile}`,"--encoding=UTF8","--locale=C","--lc-messages=C"]);}finally{const {unlinkSync}=await import("node:fs");unlinkSync(passwordFile);}
  }
  postgresProcess=spawn(bin("postgres"),["-D",databaseDir,"-p",String(port),"-h","127.0.0.1","-c","max_connections=20","-c","shared_buffers=32MB","-c","lc_messages=C"],{cwd:data,windowsHide:true,env:{...process.env,LC_ALL:"C"}});
  await new Promise((resolve,reject)=>{let log="";const timer=setTimeout(()=>reject(new Error("Local PostgreSQL startup timed out")),20000);postgresProcess.stderr.on("data",c=>{log+=c;if(log.includes("database system is ready to accept connections")){clearTimeout(timer);resolve();}});postgresProcess.on("error",e=>{clearTimeout(timer);reject(e);});postgresProcess.on("exit",()=>{clearTimeout(timer);reject(new Error(log));});});started=true;
  const config={host:"127.0.0.1",port,user:"paper_preview",password:keys.password,database:"postgres"};
  const client=new pg.Client(config);await client.connect();
  if(!(await client.query("SELECT 1 FROM pg_database WHERE datname=$1",[database])).rowCount)await client.query("CREATE DATABASE "+database);await client.end();
  console.log("Local PostgreSQL ready; building the account preview…");
  const build=spawn(process.execPath,["node_modules/vite/bin/vite.js","build","--config","vite.accounts.config.ts",...(beta?["--outDir",resolve("outputs/beta-020/public")]:[])],{stdio:["ignore","inherit","inherit"],windowsHide:true});
  const result=await new Promise((resolve,reject)=>{build.on("exit",resolve);build.on("error",reject);});if(result!==0)throw new Error("Account preview build failed");
  const databaseURL=`postgresql://paper_preview:${encodeURIComponent(keys.password)}@127.0.0.1:${port}/${database}`;
  child=spawn(process.execPath,[beta?"accounts-server/beta-server.ts":"accounts-server/server.ts"],{stdio:["ignore","inherit","inherit"],windowsHide:true,env:{...process.env,NODE_ENV:"development",ACCOUNTS_DEPLOYMENT_MODE:"",ACCOUNTS_MAIL_MODE:"local-preview",SES_DELIVERY_ENABLED:"0",DATABASE_URL:databaseURL,BETTER_AUTH_SECRET:keys.secret,ACCOUNTS_URL:origin,ACCOUNTS_LOCAL_MAIL_DIR:mailDir,ACCOUNTS_LOCAL_MAIL_KEY:keys.mailPreviewKey}});
  writeFileSync(resolve(data,"running.json"),JSON.stringify({launcherPid:process.pid,serverPid:child.pid,databasePid:postgresProcess.pid,origin,mailPreviewURL,startedAt:new Date().toISOString()}));
  if(beta)console.log("Beta: email is a login identifier; verification and email recovery disabled.");
  child.on("error",error=>{console.error(error.message);void stop().then(()=>process.exit(1));});
  child.on("exit",code=>void stop().then(()=>process.exit(code||0)));
}catch(error){console.error(error instanceof Error?error.message:error);await stop();process.exitCode=1;}
