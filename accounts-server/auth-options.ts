import type pg from "pg";
import type {BetterAuthOptions} from "better-auth";
import type {AccountRuntime} from "./runtime-config.ts";
import type {AccountMail} from "./account-mail.ts";

export function accountAuthOptions(runtime:AccountRuntime,pool:pg.Pool,secret:string,mail:AccountMail):BetterAuthOptions{
  const ownerOnly=runtime.stage==="owner-only"||runtime.stage==="beta-private";
  const production=runtime.stage!=="local-preview";
  return {
    appName:"纸上",baseURL:runtime.baseURL,secret,database:pool,trustedOrigins:[runtime.origin],
    emailAndPassword:{enabled:true,disableSignUp:ownerOnly,minPasswordLength:10,maxPasswordLength:128,requireEmailVerification:true,autoSignIn:false,
      resetPasswordTokenExpiresIn:1800,revokeSessionsOnPasswordReset:true,
      sendResetPassword:async({user,url})=>{await mail.send("reset",user.email,url);}},
    emailVerification:{sendOnSignUp:true,sendOnSignIn:false,autoSignInAfterVerification:false,expiresIn:1800,
      sendVerificationEmail:async({user,url})=>{await mail.send("verify",user.email,url);}},
    user:{deleteUser:{enabled:!ownerOnly}},
    session:{expiresIn:60*60*24*30,updateAge:60*60*24},
    rateLimit:{enabled:true,storage:"database",window:60,max:100,customRules:{
      "/sign-in/email":{window:60,max:20},"/sign-up/email":{window:60,max:10},
      "/request-password-reset":{window:60,max:6},"/send-verification-email":{window:60,max:10}}},
    advanced:{cookiePrefix:production?"paper-wall":"paper-accounts-preview",
      useSecureCookies:production,ipAddress:{ipAddressHeaders:["x-paper-client-ip"]}},
    ...(production?{logger:{disabled:true}}:{}),
  };
}
