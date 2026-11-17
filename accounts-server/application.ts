import {createServer,type IncomingMessage,type ServerResponse} from "node:http";
import {readFileSync,existsSync,statSync} from "node:fs";
import {resolve,relative,isAbsolute,extname} from "node:path";
import {randomUUID} from "node:crypto";
import type pg from "pg";
import {betterAuth} from "better-auth";
import {getMigrations} from "better-auth/db/migration";
import {fromNodeHeaders} from "better-auth/node";
import {saveSchema} from "../lib/wall-model.ts";

import {accountAuthOptions} from "./auth-options.ts";
import {trustedClientIP,acceptedHost,type AccountRuntime} from "./runtime-config.ts";
import type {AccountMail} from "./account-mail.ts";

export async function createAccountApplication(options:{runtime:AccountRuntime;pool:pg.Pool;secret:string;mail:AccountMail;publicDir?:string}){
const {runtime,pool,secret,mail}=options;
const {baseURL,origin}=runtime;
const authOptions=accountAuthOptions(runtime,pool,secret,mail);
const migration=await getMigrations(authOptions);await migration.runMigrations();
const auth=betterAuth(authOptions);
const owner=runtime.stage==="owner-only"?await pool.query<{email:string}>(
  `SELECT u.email FROM "user" u JOIN account a ON a."userId"=u.id
   WHERE u.id=$1 AND u."emailVerified" AND a."providerId"='credential' AND a.password IS NOT NULL
   AND (SELECT count(*) FROM "user")=1`,[runtime.ownerId]):null;
if(owner&&owner.rowCount!==1)throw new Error("The sole owner account must be provisioned before startup.");
await pool.query(`CREATE TABLE IF NOT EXISTS private_wall_items (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  id UUID NOT NULL, kind TEXT NOT NULL, payload JSONB NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), updated_at BIGINT NOT NULL,
  PRIMARY KEY(user_id,id));
  CREATE INDEX IF NOT EXISTS private_wall_updated ON private_wall_items(user_id,updated_at DESC);`);
const publicDir=resolve(options.publicDir||"outputs/accounts-preview/public");
const common={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",
  "X-Frame-Options":"DENY","Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"};
function json(res:ServerResponse,status:number,data:unknown){res.writeHead(status,{...common,"Content-Type":"application/json; charset=utf-8"});res.end(JSON.stringify(data));}
async function readBody(req:IncomingMessage,limit=24000):Promise<Buffer>{
  const chunks:Buffer[]=[];let size=0,tooLarge=false;
  for await(const chunk of req){size+=chunk.length;if(size>limit)tooLarge=true;else chunks.push(Buffer.from(chunk));}
  if(tooLarge)throw new Error("PAYLOAD_TOO_LARGE");return Buffer.concat(chunks);
}
async function respond(res:ServerResponse,response:Response){
  res.statusCode=response.status;
  response.headers.forEach((value,key)=>{if(key!=="set-cookie")res.setHeader(key,value);});
  const cookies=response.headers.getSetCookie();if(cookies.length)res.setHeader("Set-Cookie",cookies);
  for(const [key,value] of Object.entries(common))res.setHeader(key,value);
  res.end(Buffer.from(await response.arrayBuffer()));
}
async function handle(req:IncomingMessage,res:ServerResponse){
  if(!acceptedHost(req.headers.host,req.socket.remoteAddress,req.socket.localPort,runtime)){req.resume();json(res,403,{error:"请求主机不匹配"});return;}
  const rawPath=req.url||"/";
  if(!rawPath.startsWith("/")||rawPath.startsWith("//")||rawPath.includes("\\")){req.resume();json(res,400,{error:"请求路径无效"});return;}
  const url=new URL(rawPath,baseURL),method=req.method||"GET";
  if(url.origin!==origin){req.resume();json(res,400,{error:"请求路径无效"});return;}
  const mutating=!["GET","HEAD","OPTIONS"].includes(method);
  if(mutating&&req.headers.origin!==origin){req.resume();json(res,403,{error:"请求来源不匹配，请从当前网站操作。"});return;}
  if(Number(req.headers["content-length"])>24000){req.resume();json(res,413,{error:"内容过长"});return;}
  if(runtime.stage==="controlled"){
    const safeRead=["GET","HEAD"].includes(method);
    if(safeRead&&url.pathname==="/api/auth/get-session"){json(res,200,null);return;}
    if(!safeRead||(url.pathname.startsWith("/api/")&&url.pathname!=="/api/runtime")){
      req.resume();json(res,503,{code:"CONTROLLED_MODE",error:"当前仅开放页面检查，账号与事项操作暂未开放。"});return;
    }
  }
  if(url.pathname==="/api/runtime"){
    if(!["GET","HEAD"].includes(method)){json(res,405,{error:"不支持此请求方式"});return;}
    json(res,200,{stage:runtime.stage,emailMode:mail.mode,accountOperationsEnabled:runtime.stage!=="controlled",
      ...(runtime.stage==="owner-only"?{icpNumber:runtime.icpNumber}:{})});return;
  }
  const headers=fromNodeHeaders(req.headers);headers.set("x-paper-client-ip",trustedClientIP(req.headers,req.socket.remoteAddress,runtime));
  if(url.pathname.startsWith("/__local-mail/")){
    const html=mail.page(url.pathname,req.socket.remoteAddress);
    if(method!=="GET"||!html){json(res,404,{error:"页面不存在"});return;}
    res.writeHead(200,{...common,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"});res.end(html);return;
  }
  if(url.pathname.startsWith("/api/auth/")){
    const endpoint=url.pathname.slice("/api/auth/".length);
    const allowed=method==="GET"?["get-session","verify-email"].includes(endpoint)||/^reset-password\/[A-Za-z0-9_-]+$/.test(endpoint)
      :method==="POST"&&["sign-up/email","sign-in/email","sign-out","send-verification-email","request-password-reset","reset-password","delete-user"].includes(endpoint);
    if(!allowed){json(res,404,{error:"接口不存在"});return;}
    const body=method==="POST"?await readBody(req):undefined;
    if(runtime.stage==="owner-only"){
      if(endpoint==="get-session"){
        const response=await auth.handler(new Request(url,{method,headers}));
        if(response.ok){
          const session=await response.clone().json() as {user?:{id:string;emailVerified:boolean}}|null;
          if(session&&!(session.user?.id===runtime.ownerId&&session.user.emailVerified)){json(res,200,null);return;}
        }
        await respond(res,response);return;
      }
      if(endpoint!=="sign-in/email"&&endpoint!=="sign-out"){json(res,404,{error:"接口不存在"});return;}
      if(endpoint==="sign-in/email"){
        let email:unknown;
        try{email=JSON.parse(body!.toString("utf8"))?.email;}catch{json(res,400,{error:"无法识别提交内容"});return;}
        if(typeof email!=="string"||email.toLowerCase()!==owner?.rows[0].email){json(res,401,{code:"INVALID_EMAIL_OR_PASSWORD",error:"邮箱或密码不正确"});return;}
      }
    }
    if(endpoint==="delete-user"){
      let input;try{input=JSON.parse(body!.toString("utf8"));}catch{json(res,400,{error:"无法识别提交内容"});return;}
      if(typeof input?.password!=="string"||!input.password||input.confirmation!=="注销"){
        json(res,400,{code:"DELETE_CONFIRMATION_REQUIRED",error:"请填写当前密码，并输入“注销”确认。"});return;
      }
    }
    await respond(res,await auth.handler(new Request(url,{method,headers,...(body?{body:new Uint8Array(body)}:{})})));return;
  }
  if(url.pathname==="/api/items"||url.pathname==="/api/export"){
    const session=await auth.api.getSession({headers});
    if(!session||(runtime.stage==="owner-only"&&session.user.id!==runtime.ownerId)){json(res,401,{error:"请先登录，再打开自己的墙。"});return;}
    if(!session.user.emailVerified){json(res,403,{error:"请先验证邮箱，再打开自己的墙。"});return;}
    const userId=session.user.id;
    if(method==="GET"){
      const rows=await pool.query("SELECT payload,revision,updated_at FROM private_wall_items WHERE user_id=$1 ORDER BY updated_at DESC,id",[userId]);
      const items=rows.rows.map(row=>({...row.payload,revision:row.revision,updatedAt:Number(row.updated_at)}));
      if(url.pathname==="/api/export"){
        res.writeHead(200,{...common,"Content-Type":"application/json; charset=utf-8","Content-Disposition":`attachment; filename="paper-wall-${new Date().toISOString().slice(0,10)}.json"`});
        res.end(JSON.stringify({format:"paper-wall-export-v1",exportedAt:new Date().toISOString(),items},null,2));return;
      }
      json(res,200,{items});return;
    }
    if(method!=="PUT"||url.pathname==="/api/export"){json(res,405,{error:"不支持此请求方式"});return;}
    let parsed;try{parsed=saveSchema.safeParse(JSON.parse((await readBody(req)).toString("utf8")));}catch(e){if(e instanceof Error&&e.message==="PAYLOAD_TOO_LARGE")throw e;json(res,400,{error:"无法识别提交内容"});return;}
    if(!parsed.success){json(res,400,{error:"请检查名称、阶段内容与长度"});return;}
    const {item,revision}=parsed.data,updatedAt=Date.now();
    // Ownership comes exclusively from the validated session, never from input.
    const result=revision===0
      ?await pool.query("INSERT INTO private_wall_items(user_id,id,kind,payload,revision,updated_at) VALUES($1,$2,$3,$4,1,$5) ON CONFLICT DO NOTHING RETURNING revision",[userId,item.id,item.kind,JSON.stringify(item),updatedAt])
      :await pool.query("UPDATE private_wall_items SET payload=$1,revision=revision+1,updated_at=$2 WHERE user_id=$3 AND id=$4 AND kind=$5 AND revision=$6 RETURNING revision",[JSON.stringify(item),updatedAt,userId,item.id,item.kind,revision]);
    if(!result.rowCount){json(res,409,{error:"内容已更新或不属于当前账号，请刷新后重试。"});return;}
    json(res,200,{item:{...item,revision:result.rows[0].revision,updatedAt}});return;
  }
  if(url.pathname==="/healthz"){await pool.query("SELECT 1");json(res,200,{ok:true,mode:runtime.stage==="controlled"?"controlled-candidate":runtime.stage==="owner-only"?"owner-only":"local-account-preview",emailMode:mail.mode,emailVerificationRequired:true});return;}
  if(url.pathname.startsWith("/api/")){json(res,404,{error:"接口不存在"});return;}
  if(!["GET","HEAD"].includes(method)){json(res,405,{error:"不支持此请求方式"});return;}
  let pathname;try{pathname=decodeURIComponent(url.pathname);}catch{json(res,400,{error:"路径无效"});return;}
  let file=resolve(publicDir,"."+pathname);const inside=relative(publicDir,file);
  if(inside.startsWith("..")||isAbsolute(inside)){json(res,403,{error:"路径无效"});return;}
  if(existsSync(file)&&statSync(file).isDirectory())file=resolve(file,"index.html");
  if(!existsSync(file)||!statSync(file).isFile()){
    if(extname(pathname)){json(res,404,{error:"文件不存在"});return;}file=resolve(publicDir,"index.html");
  }
  if(!existsSync(file)){json(res,503,{error:"请先构建账号版前端"});return;}
  const types:Record<string,string>={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".woff2":"font/woff2"};
  res.writeHead(200,{...common,"Content-Type":types[extname(file)]||"application/octet-stream"});res.end(method==="HEAD"?undefined:readFileSync(file));
}
const server=createServer((req,res)=>{void handle(req,res).catch(error=>{
  const id=randomUUID();console.error("Account request failed",id,runtime.stage!=="local-preview"?"request-error":error instanceof Error?error.message:"unknown");
  if(!res.headersSent)json(res,error instanceof Error&&error.message==="PAYLOAD_TOO_LARGE"?413:503,{error:"暂时无法完成，请稍后重试。",requestId:id});else res.end();
});});
server.requestTimeout=15000;
return {server,auth};
}
