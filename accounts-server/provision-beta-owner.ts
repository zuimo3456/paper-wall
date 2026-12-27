import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import pg from "pg";
import {z} from "zod";
import {getMigrations} from "better-auth/db/migration";
import {accountRuntime} from "./runtime-config.ts";
import {accountAuthOptions} from "./auth-options.ts";
import {configureBetaAuth} from "./application.ts";
import {installBetaCapacity} from "./beta-capacity.ts";
import type {AccountMail} from "./account-mail.ts";
// One-time bootstrap, never a reset or identity replacement. The authorized
// existing Beta password hash arrives only via an encrypted, in-memory pipe.
const runtime=accountRuntime(process.env);
if(runtime.stage!=="beta-private")throw Error("Private Beta config required.");
const content=z.object({email:z.string().email().max(254),name:z.string().min(1).max(120),hash:z.string().regex(/^[a-f0-9]{32}:[a-f0-9]{128}$/)}).strict().safeParse(JSON.parse(readFileSync(0,"utf8")));
if(!content.success){console.error("Invalid private owner bootstrap input.");process.exit(1);}
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2});
const mail:AccountMail={mode:"disabled",page:()=>null,send:async()=>{throw Error("BETA_EMAIL_DISABLED");}};
let tx:pg.PoolClient|undefined,committed=false;
try{
  const {rows:[db]}=await pool.query("SELECT current_database() name,current_user identity,inet_server_addr() address");
  if(db.name!=="paper_wall_beta"||db.identity!=="paper-wall-beta"||db.address!==null)throw Error("Wrong database identity.");
  const options=accountAuthOptions(runtime,pool,process.env.BETTER_AUTH_SECRET!,mail);configureBetaAuth(options,true);
  await (await getMigrations(options)).runMigrations();await installBetaCapacity(pool,true);
  tx=await pool.connect();await tx.query("BEGIN");await tx.query('LOCK TABLE "user",account IN SHARE ROW EXCLUSIVE MODE');
  const {rows:[count]}=await tx.query('SELECT count(*)::int AS users FROM "user"');
  const {rows:[control]}=await tx.query("SELECT owner_id,paused FROM beta_control WHERE singleton FOR UPDATE");
  if(count.users!==0||control.owner_id!==null)throw Error("Refusing to replace any existing account.");
  const {email,name,hash}=content.data;
  await tx.query('INSERT INTO "user" (id,name,email,"emailVerified","createdAt","updatedAt") VALUES ($1,$2,$3,false,now(),now())',[runtime.ownerId,name,email.toLowerCase()]);
  await tx.query('INSERT INTO account (id,"accountId","providerId","userId",password,"createdAt","updatedAt") VALUES ($1,$2,\'credential\',$2,$3,now(),now())',[randomUUID(),runtime.ownerId,hash]);
  // No simulated email verification is carried into the cloud.
  await tx.query("UPDATE beta_control SET owner_id=$1,paused=true,revision=revision+1 WHERE singleton",[runtime.ownerId]);
  await tx.query("INSERT INTO beta_events(actor,subject,action) VALUES($1,$1,'初始化本人私有内测所有者（关闭注册）')",[runtime.ownerId]);
  await tx.query("COMMIT");committed=true;console.log("BETA_OWNER_CREATED registration=closed emailVerified=false credential=preserved noDataMigrated=true");
}catch{console.error("Private Beta provisioning failed; no existing account was changed.");process.exitCode=1;}
finally{if(tx){try{if(!committed)await tx.query("ROLLBACK");}finally{tx.release();}}await pool.end();}
