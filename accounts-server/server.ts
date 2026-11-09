import pg from "pg";
import {resolve} from "node:path";
import {accountRuntime} from "./runtime-config.ts";
import {accountMail} from "./account-mail.ts";
import {createAccountApplication} from "./application.ts";

// Public activation remains blocked; production only supports the reviewed,
// read-only controlled stage. Validate before opening DB or credential files.
const runtime=accountRuntime(process.env);
const secret=process.env.BETTER_AUTH_SECRET!;
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:8,connectionTimeoutMillis:5000,query_timeout:10000});
const mail=await accountMail(runtime.baseURL,pool,secret);
const {server}=await createAccountApplication({runtime,pool,secret,mail,publicDir:resolve(process.env.ACCOUNTS_PUBLIC_DIR||"outputs/accounts-preview/public")});
server.listen(runtime.listenPort,"127.0.0.1",()=>console.log(`Account ${runtime.stage} ready on loopback port ${runtime.listenPort}`));
let closing=false;
async function close(){if(closing)return;closing=true;server.close();server.closeIdleConnections();await pool.end();process.exit(0);}
process.on("SIGINT",()=>void close());process.on("SIGTERM",()=>void close());
