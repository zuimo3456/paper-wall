import type pg from "pg";
import {localMailbox} from "./local-mail.ts";
import {postgresMailBudget,sdkSesSender,sesAccountMail,sesStartupConfig,privateAuthMailCallback,type MailKind} from "./ses-mail.ts";

export type AccountMail={mode:"local-preview"|"disabled"|"ses";page:(pathname:string,remoteAddress:string|undefined)=>string|null;
  send:(kind:MailKind,to:string,url:string)=>Promise<void>};
export async function accountMail(baseURL:string,pool:pg.Pool,secret:string):Promise<AccountMail>{
  const mode=process.env.ACCOUNTS_MAIL_MODE||"local-preview";
  if(mode==="disabled"){
    if(process.env.NODE_ENV!=="production"||!["controlled","owner-only"].includes(process.env.ACCOUNTS_DEPLOYMENT_MODE||""))throw new Error("MAIL_DISABLED_MODE_REQUIRES_PRODUCTION_STAGE");
    return {mode:"disabled",page:()=>null,send:async()=>{throw new Error("MAIL_DISABLED_IN_CONTROLLED_STAGE");}};
  }
  if(mode==="local-preview"){
    const local=localMailbox(baseURL);
    return {mode:"local-preview" as const,page:local.page,
      send:async(kind:MailKind,to:string,url:string)=>{local.capture(kind,to,url);}};
  }
  if(mode!=="ses")throw new Error("MAIL_UNKNOWN_MODE");
  const {file,allowlist}=sesStartupConfig(baseURL,process.env);
  const ses=sesAccountMail({sender:await sdkSesSender(file),budget:await postgresMailBudget(pool),allowlist,budgetSecret:secret});
  return {...ses,send:privateAuthMailCallback(ses.send)};
}
