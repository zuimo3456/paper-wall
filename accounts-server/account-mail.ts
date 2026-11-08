import type pg from "pg";
import {localMailbox} from "./local-mail.ts";
import {postgresMailBudget,sdkSesSender,sesAccountMail,sesStartupConfig,privateAuthMailCallback,type MailKind} from "./ses-mail.ts";

export async function accountMail(baseURL:string,pool:pg.Pool,secret:string){
  const mode=process.env.ACCOUNTS_MAIL_MODE||"local-preview";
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
