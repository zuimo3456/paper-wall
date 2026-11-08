import {createServer,type IncomingMessage,type ServerResponse} from "node:http";
import {readFileSync,existsSync,statSync} from "node:fs";
import {resolve,relative,isAbsolute,extname} from "node:path";
import {randomUUID} from "node:crypto";
import pg from "pg";
import {betterAuth,type BetterAuthOptions} from "better-auth";
import {getMigrations} from "better-auth/db/migration";
import {fromNodeHeaders} from "better-auth/node";
import {saveSchema} from "../lib/wall-model.ts";
import {accountMail} from "./account-mail.ts";

const baseURL=process.env.ACCOUNTS_URL||"http://127.0.0.1:5180";
const origin=new URL(baseURL).origin;
const secret=process.env.BETTER_AUTH_SECRET;
if(!secret||secret.length<32||!process.env.DATABASE_URL)throw new Error("Account server requires a database URL and a generated auth secret.");
// This milestone is a local-only account preview. Production needs a reviewed
// mail/verification policy, deployment migrations and HTTPS before opening.
if(process.env.NODE_ENV==="production")throw new Error("This account preview is not yet approved for public production deployment.");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:8,connectionTimeoutMillis:5000,query_timeout:10000});
const mail=await accountMail(baseURL,pool,secret);
const authOptions:BetterAuthOptions={
  appName:"纸上",baseURL,secret,database:pool,trustedOrigins:[origin],
  emailAndPassword:{enabled:true,minPasswordLength:10,maxPasswordLength:128,requireEmailVerification:true,autoSignIn:false,
    resetPasswordTokenExpiresIn:1800,revokeSessionsOnPasswordReset:true,
    sendResetPassword:async({user,url})=>{await mail.send("reset",user.email,url);}},
  emailVerification:{sendOnSignUp:true,sendOnSignIn:false,autoSignInAfterVerification:false,expiresIn:1800,
    sendVerificationEmail:async({user,url})=>{await mail.send("verify",user.email,url);}},
  user:{deleteUser:{enabled:true}},
  session:{expiresIn:60*60*24*30,updateAge:60*60*24},
  rateLimit:{enabled:true,storage:"database",window:60,max:100,customRules:{
    "/sign-in/email":{window:60,max:20},"/sign-up/email":{window:60,max:10},
    "/request-password-reset":{window:60,max:6},"/send-verification-email":{window:60,max:10}}},
  advanced:{cookiePrefix:"paper-accounts-preview",ipAddress:{ipAddressHeaders:["x-paper-client-ip"]}},
};
const migration=await getMigrations(authOptions);await migration.runMigrations();
const auth=betterAuth(authOptions);
await pool.query(`CREATE TABLE IF NOT EXISTS private_wall_items (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  id UUID NOT NULL, kind TEXT NOT NULL, payload JSONB NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), updated_at BIGINT NOT NULL,
  PRIMARY KEY(user_id,id));
  CREATE INDEX IF NOT EXISTS private_wall_updated ON private_wall_items(user_id,updated_at DESC);`);
const publicDir=resolve(process.env.ACCOUNTS_PUBLIC_DIR||"outputs/accounts-preview/public");
const common={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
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
  const url=new URL(req.url||"/",baseURL),method=req.method||"GET";
  const mutating=!["GET","HEAD","OPTIONS"].includes(method);
  if(mutating&&req.headers.origin!==origin){req.resume();json(res,403,{error:"请求来源不匹配，请从当前网站操作。"});return;}
  if(Number(req.headers["content-length"])>24000){req.resume();json(res,413,{error:"内容过长"});return;}
  const headers=fromNodeHeaders(req.headers);headers.set("x-paper-client-ip",req.socket.remoteAddress||"local");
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
    if(!session){json(res,401,{error:"请先登录，再打开自己的墙。"});return;}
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
  if(url.pathname==="/healthz"){await pool.query("SELECT 1");json(res,200,{ok:true,mode:"local-account-preview",emailMode:mail.mode,emailVerificationRequired:true});return;}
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
  const id=randomUUID();console.error("Account preview request failed",id,error instanceof Error?error.message:"unknown");
  if(!res.headersSent)json(res,error instanceof Error&&error.message==="PAYLOAD_TOO_LARGE"?413:503,{error:"暂时无法完成，请稍后重试。",requestId:id});else res.end();
});});
server.requestTimeout=15000;
const port=Number(new URL(baseURL).port||5180);server.listen(port,"127.0.0.1",()=>console.log(`Account preview ready: ${baseURL}`));
let closing=false;async function close(){if(closing)return;closing=true;server.close();server.closeIdleConnections();await pool.end();process.exit(0);}
process.on("SIGINT",()=>void close());process.on("SIGTERM",()=>void close());
