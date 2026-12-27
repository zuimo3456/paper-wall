import pg from "pg";
import {resolve} from "node:path";
import {accountRuntime} from "./runtime-config.ts";
import type {AccountMail} from "./account-mail.ts";
import {createAccountApplication} from "./application.ts";
import {betaAdmin} from "./beta-admin.ts";
import {betaFeedback} from "./beta-feedback.ts";
import {installBetaCapacity,betaCapacity} from "./beta-capacity.ts";

const runtime=accountRuntime(process.env);
const db=new URL(process.env.DATABASE_URL!);
if(runtime.stage!=="local-preview"||runtime.origin!=="http://127.0.0.1:5190"||
   db.host!=="127.0.0.1:55490"||db.pathname!=="/paper_beta_020"||db.search||
   process.env.ACCOUNTS_MAIL_MODE!=="local-preview"||process.env.SES_DELIVERY_ENABLED!=="0"){
  throw new Error("Only the isolated local Beta launcher is supported");
}
const secret=process.env.BETTER_AUTH_SECRET!;
const pool=new pg.Pool({connectionString:db.href,max:10,connectionTimeoutMillis:5000,query_timeout:10000});
const mail:AccountMail={mode:"disabled",page:()=>null,send:async()=>{throw Error("BETA_EMAIL_DISABLED");}};
const {server}=await createAccountApplication({runtime,pool,secret,mail,publicDir:resolve("outputs/beta-020/public"),
  beta:{install:installBetaCapacity,capacity:betaCapacity,admin:betaAdmin,feedback:betaFeedback}});
server.listen(runtime.listenPort,"127.0.0.1",()=>console.log("paperwall 0.2.0 Beta · http://127.0.0.1:5190/"));
async function close(){server.close();server.closeIdleConnections();await pool.end();process.exit(0);}
process.on("SIGINT",()=>void close());process.on("SIGTERM",()=>void close());
