import {createHmac,randomUUID} from "node:crypto";
import {readFile,stat} from "node:fs/promises";
import {isAbsolute,relative,sep} from "node:path";
import type pg from "pg";
import {z} from "zod";

export type MailKind="verify"|"reset";
export const SES_CONFIG={origin:"https://zhishangwall.cn",region:"ap-guangzhou",
  from:"纸上 <no-reply@notify.zhishangwall.cn>",
  templates:{verify:68971,reset:68972},
  subjects:{verify:"验证你的纸上账号邮箱",reset:"重设你的纸上账号密码"}} as const;
export const MAIL_LIMITS={daily:20,pilotTotal:100,recipientDaily:5,cooldownSeconds:60} as const;
export class MailError extends Error {
  readonly code:string;
  constructor(code:string){super(code);this.name="MailError";this.code=code;}
}
function fail(code:string):never{throw new MailError(code);}
function recipientAddress(value:string){
  if(value!==value.trim()||/[\r\n]/.test(value))fail("MAIL_INVALID_RECIPIENT");
  const email=value.toLowerCase();
  if(!z.string().email().max(254).safeParse(email).success)fail("MAIL_INVALID_RECIPIENT");
  return email;
}
export function validatedMail(kind:MailKind,to:string,rawURL:string){
  if(kind!=="verify"&&kind!=="reset")fail("MAIL_INVALID_KIND");
  const recipient=recipientAddress(to);
  if(rawURL.length>8192||/[\s<>"'\\]/.test(rawURL))fail("MAIL_INVALID_LINK");
  let url:URL;try{url=new URL(rawURL);}catch{fail("MAIL_INVALID_LINK");}
  if(url.origin!==SES_CONFIG.origin||url.username||url.password||url.hash)fail("MAIL_INVALID_LINK");
  const allowed=kind==="verify"?["token","callbackURL"]:["callbackURL"];
  for(const key of url.searchParams.keys())if(!allowed.includes(key)||url.searchParams.getAll(key).length!==1)fail("MAIL_INVALID_LINK");
  if(kind==="verify"){
    if(url.pathname!=="/api/auth/verify-email"||!url.searchParams.get("token")?.match(/^[A-Za-z0-9_.-]{20,4096}$/))fail("MAIL_INVALID_LINK");
  }else if(!/^\/api\/auth\/reset-password\/[A-Za-z0-9_-]{20,256}$/.test(url.pathname))fail("MAIL_INVALID_LINK");
  const callback=url.searchParams.get("callbackURL");
  if(!callback||/[\s<>"'\\]/.test(callback))fail("MAIL_INVALID_CALLBACK");
  let target:URL;try{target=new URL(callback,SES_CONFIG.origin);}catch{fail("MAIL_INVALID_CALLBACK");}
  if(target.origin!==SES_CONFIG.origin||target.username||target.password||target.search||target.hash||target.pathname!==(kind==="verify"?"/account/verified":"/account/reset"))fail("MAIL_INVALID_CALLBACK");
  // SES audits the static link prefix and requires a literal slash after the
  // domain. The template owns that slash; its variable is a relative path.
  return {recipient,actionPath:url.pathname.slice(1)+url.search};
}
export type SesRequest={FromEmailAddress:string;Destination:string[];Subject:string;
  Template:{TemplateID:number;TemplateData:string};TriggerType:1;Unsubscribe:"0"};
export type SesSender=(request:SesRequest)=>Promise<{MessageId?:string}>;
export type MailBudget={reserve:(recipientHash:string,fingerprint:string,kind:MailKind)=>Promise<string>;
  finish:(id:string,status:"accepted"|"failed")=>Promise<void>};

// Public auth responses must not reveal whether an account exists when its
// recipient is denied, the budget is exhausted, or the provider is unavailable.
export function privateAuthMailCallback(send:(kind:MailKind,to:string,url:string)=>Promise<void>,
  report:()=>void=()=>console.warn("Account email not delivered; inspect private mail budget and provider status")){
  return async(kind:MailKind,to:string,url:string)=>{try{await send(kind,to,url);}catch{report();}};
}

// Reserve before network I/O. Failed/ambiguous attempts remain charged to the
// application budget. No automatic retry can duplicate a provider-accepted mail.
export async function postgresMailBudget(pool:pg.Pool):Promise<MailBudget>{
  await pool.query(`CREATE TABLE IF NOT EXISTS account_mail_attempts (
    id UUID PRIMARY KEY, recipient_hash TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK(kind IN ('verify','reset')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status TEXT NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','accepted','failed')));
    CREATE INDEX IF NOT EXISTS account_mail_recipient_time ON account_mail_attempts(recipient_hash,created_at);`);
  return {
    async reserve(recipientHash,fingerprint,kind){
      const client=await pool.connect();
      try{
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('paper-wall:ses-mail-budget:v1',0))");
        const result=await client.query(`SELECT count(*)::int AS total,
          count(*) FILTER (WHERE timezone('Asia/Shanghai',created_at)::date=timezone('Asia/Shanghai',CURRENT_TIMESTAMP)::date)::int AS daily,
          count(*) FILTER (WHERE recipient_hash=$1 AND created_at>CURRENT_TIMESTAMP-INTERVAL '24 hours')::int AS recipient_daily,
          count(*) FILTER (WHERE recipient_hash=$1 AND created_at>CURRENT_TIMESTAMP-INTERVAL '60 seconds')::int AS cooldown,
          count(*) FILTER (WHERE fingerprint=$2)::int AS duplicate FROM account_mail_attempts`,[recipientHash,fingerprint]);
        const counts=result.rows[0];
        if(counts.duplicate)fail("MAIL_DUPLICATE");
        if(counts.total>=MAIL_LIMITS.pilotTotal||counts.daily>=MAIL_LIMITS.daily)fail("MAIL_BUDGET_EXHAUSTED");
        if(counts.cooldown||counts.recipient_daily>=MAIL_LIMITS.recipientDaily)fail("MAIL_RECIPIENT_LIMIT");
        const id=randomUUID();
        await client.query("INSERT INTO account_mail_attempts(id,recipient_hash,fingerprint,kind) VALUES($1,$2,$3,$4)",[id,recipientHash,fingerprint,kind]);
        await client.query("COMMIT");return id;
      }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
    },
    async finish(id,status){await pool.query("UPDATE account_mail_attempts SET status=$1 WHERE id=$2 AND status='reserved'",[status,id]);},
  };
}
export function sesAccountMail(options:{sender:SesSender;budget:MailBudget;allowlist:string[];budgetSecret:string}){
  if(options.budgetSecret.length<32)fail("MAIL_BUDGET_SECRET_REQUIRED");
  if(!options.allowlist.length||options.allowlist.length>3)fail("MAIL_TEST_ALLOWLIST_REQUIRED");
  const allowed=new Set(options.allowlist.map(recipientAddress));
  const digest=(input:string)=>createHmac("sha256",options.budgetSecret).update(input).digest("hex");
  return {
    mode:"ses" as const,
    page:()=>null,
    async send(kind:MailKind,to:string,url:string){
      const {recipient,actionPath}=validatedMail(kind,to,url);
      if(!allowed.has(recipient))fail("MAIL_RECIPIENT_NOT_ALLOWED");
      const id=await options.budget.reserve(digest("recipient:"+recipient),digest("message:"+kind+":"+recipient+":"+actionPath),kind);
      try{
        const result=await options.sender({FromEmailAddress:SES_CONFIG.from,Destination:[recipient],Subject:SES_CONFIG.subjects[kind],
          Template:{TemplateID:SES_CONFIG.templates[kind],TemplateData:JSON.stringify({action_path:actionPath})},TriggerType:1,Unsubscribe:"0"});
        if(!result.MessageId)fail("MAIL_PROVIDER_UNCONFIRMED");
      }catch{
        // Provider messages may contain addresses, tokens or request signatures.
        // Store only an outcome; expose no raw SDK exception or automatic retry.
        await options.budget.finish(id,"failed").catch(()=>{});
        fail("MAIL_DELIVERY_UNCONFIRMED");
      }
      await options.budget.finish(id,"accepted");
    },
  };
}
export function sesStartupConfig(baseURL:string,env:NodeJS.ProcessEnv){
  if(baseURL!==SES_CONFIG.origin||env.SES_DELIVERY_ENABLED!=="1"||env.SES_TEMPLATES_APPROVED!=="1")fail("MAIL_SES_ACTIVATION_NOT_APPROVED");
  const file=env.SES_CREDENTIALS_FILE;
  if(!file||!isAbsolute(file))fail("MAIL_PRIVATE_CREDENTIAL_FILE_REQUIRED");
  const pathFromCode=relative(process.cwd(),file);
  if(!isAbsolute(pathFromCode)&&pathFromCode!==".."&&!pathFromCode.startsWith(".."+sep))fail("MAIL_PRIVATE_CREDENTIAL_FILE_REQUIRED");
  const allowlist=(env.SES_TEST_RECIPIENTS||"").split(",").filter(Boolean);
  if(!allowlist.length||allowlist.length>3)fail("MAIL_TEST_ALLOWLIST_REQUIRED");
  allowlist.forEach(recipientAddress);
  return {file,allowlist};
}
export async function sdkSesSender(file:string):Promise<SesSender>{
  const info=await stat(file);
  if(!info.isFile()||info.size>4096||(process.platform!=="win32"&&(info.mode&0o077)!==0))fail("MAIL_PRIVATE_CREDENTIAL_FILE_REQUIRED");
  let credentials:{secretId:string;secretKey:string;token?:string};
  try{credentials=z.object({secretId:z.string().min(10),secretKey:z.string().min(10),token:z.string().min(1).optional()}).strict().parse(JSON.parse(await readFile(file,"utf8")));}
  catch{fail("MAIL_INVALID_CREDENTIAL_FILE");}
  const {ses}=await import("tencentcloud-sdk-nodejs-ses");
  const client=new ses.v20201002.Client({credential:credentials,region:SES_CONFIG.region,
    profile:{signMethod:"TC3-HMAC-SHA256",httpProfile:{endpoint:"ses.tencentcloudapi.com",protocol:"https://",reqTimeout:8,reqMethod:"POST"}}});
  return request=>client.SendEmail(request);
}
