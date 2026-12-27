import pg from "pg";
import {resolve} from "node:path";
import {accountRuntime} from "./runtime-config.ts";
import type {AccountMail} from "./account-mail.ts";
import {createAccountApplication} from "./application.ts";
import {betaAdmin} from "./beta-admin.ts";
import {betaFeedback} from "./beta-feedback.ts";
import {installBetaCapacity,betaCapacity} from "./beta-capacity.ts";
const runtime=accountRuntime(process.env);
const privateOnly=runtime.stage==="beta-private";
if(!privateOnly&&runtime.stage!=="beta-community")throw Error("Only the private Beta configuration is accepted.");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:4,connectionTimeoutMillis:5000,query_timeout:10000});
const mail:AccountMail={mode:"disabled",page:()=>null,send:async()=>{throw Error("BETA_EMAIL_DISABLED");}};
const {server}=await createAccountApplication({runtime,pool,secret:process.env.BETTER_AUTH_SECRET!,mail,publicDir:resolve("public"),beta:{
  install:p=>installBetaCapacity(p,true),capacity:betaCapacity,admin:(p,a,s,c)=>betaAdmin(p,a,s,c,privateOnly),feedback:betaFeedback}});
server.listen(runtime.listenPort,"127.0.0.1",()=>console.log("Beta ready on loopback",runtime.stage));
let closing=false;
async function close(){if(closing)return;closing=true;server.close();server.closeIdleConnections();await pool.end();process.exit(0);}
process.on("SIGINT",()=>void close());process.on("SIGTERM",()=>void close());
