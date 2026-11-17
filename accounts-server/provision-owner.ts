import {readFileSync} from "node:fs";
import pg from "pg";
import {accountMail} from "./account-mail.ts";
import {createAccountApplication} from "./application.ts";
import {setOwnerPassword} from "./owner-account.ts";
import {accountRuntime} from "./runtime-config.ts";

// Email and password are supplied on stdin by the interactive server console.
// This command works with an empty database or resets the configured owner's password.
const runtime=accountRuntime(process.env);
if(runtime.stage!=="owner-only")throw new Error("Owner provisioning requires owner-only configuration.");
const [rawEmail,password,repeat,...extra]=readFileSync(0,"utf8").split("\n");
const email=rawEmail?.trim().toLowerCase();
if(!email||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!password||password!==repeat||password.length<12||password.length>128||extra.join("")!==""){
  throw new Error("Enter a valid email and the same password twice (12–128 characters).");
}

const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2});
const secret=process.env.BETTER_AUTH_SECRET!;
try{
  // Reuse the normal migrations without opening an HTTP listener.
  const controlled={stage:"controlled" as const,baseURL:runtime.baseURL,origin:runtime.origin,listenPort:runtime.listenPort};
  await createAccountApplication({runtime:controlled,pool,secret,mail:await accountMail(runtime.baseURL,pool,secret)});
  await setOwnerPassword(pool,runtime.ownerId,email,password);
  console.log("Owner password saved. Sign in at https://zhishangwall.cn/ after launch.");
}catch{
  console.error("Could not provision or reset the owner account. The existing account and wall were preserved.");
  process.exitCode=1;
}finally{await pool.end();}
