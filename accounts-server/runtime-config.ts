import {isIP} from "node:net";
import type {IncomingHttpHeaders} from "node:http";

export const CONTROLLED_ORIGIN="https://zhishangwall.cn";
export const PRIVATE_BETA_ORIGIN="https://beta.zhishangwall.cn";
export const PRIVATE_BETA_DATABASE_URL="postgresql://paper-wall-beta@localhost/paper_wall_beta?host=/var/run/postgresql";
export const CONTROLLED_DATABASE_URL="postgresql://paper-wall@localhost/paper_wall?host=/var/run/postgresql";
export type AccountRuntime={baseURL:string;origin:string;listenPort:number}&(
  {stage:"local-preview"|"controlled"}|{stage:"owner-only";ownerId:string;icpNumber:string}|{stage:"beta-private"|"beta-community";ownerId:string;icpNumber:string}
);
export function accountRuntime(env:NodeJS.ProcessEnv):AccountRuntime{
  if(!env.BETTER_AUTH_SECRET||env.BETTER_AUTH_SECRET.length<32||!env.DATABASE_URL)throw new Error("Account server requires a database URL and a generated auth secret.");
  const stage=env.ACCOUNTS_DEPLOYMENT_MODE;
  if(env.NODE_ENV==="production"&&stage!=="controlled"&&stage!=="owner-only"&&stage!=="beta-private"&&stage!=="beta-community")throw new Error("This account preview is not yet approved for public production deployment.");
  if(stage&&stage!=="controlled"&&stage!=="owner-only"&&stage!=="beta-private"&&stage!=="beta-community")throw new Error("Unsupported account deployment mode.");
  const baseURL=env.ACCOUNTS_URL||"http://127.0.0.1:5180";
  const url=new URL(baseURL);
  if(stage==="beta-private"||stage==="beta-community"){
    const ownerId=env.BETA_OWNER_ID,icpNumber=env.ACCOUNTS_ICP_NUMBER;
    if(env.NODE_ENV!=="production"||baseURL!==PRIVATE_BETA_ORIGIN||env.DATABASE_URL!==PRIVATE_BETA_DATABASE_URL||env.ACCOUNTS_MAIL_MODE!=="disabled"||env.SES_DELIVERY_ENABLED==="1"||!ownerId||!/^[0-9a-f]{32}$/.test(ownerId)||!icpNumber||!/^辽ICP备[0-9]{8,}号-[1-9][0-9]*$/.test(icpNumber))throw new Error("Private Beta requires the isolated HTTPS host, PostgreSQL peer role, owner ID, disabled email and verified ICP.");
    return {stage,baseURL,origin:url.origin,listenPort:5190,ownerId,icpNumber};
  }
  if(stage==="controlled"||stage==="owner-only"){
    if(env.NODE_ENV!=="production"||baseURL!==CONTROLLED_ORIGIN||env.DATABASE_URL!==CONTROLLED_DATABASE_URL||env.ACCOUNTS_MAIL_MODE!=="disabled")throw new Error("Production startup requires the reviewed origin, local peer database and disabled mail.");
    if(env.SES_DELIVERY_ENABLED==="1")throw new Error("This deployment forbids real email delivery.");
    const base={baseURL,origin:url.origin,listenPort:5180};
    if(stage==="controlled")return {...base,stage};
    const ownerId=env.ACCOUNTS_OWNER_ID,icpNumber=env.ACCOUNTS_ICP_NUMBER;
    if(!ownerId||!/^[0-9a-f]{32}$/.test(ownerId)||!icpNumber||!/^辽ICP备[0-9]{8,}号-[1-9][0-9]*$/.test(icpNumber))throw new Error("Owner-only startup requires the provisioned owner ID and verified website ICP number.");
    return {...base,stage,ownerId,icpNumber};
  }
  if(url.protocol!=="http:"||!["127.0.0.1","localhost"].includes(url.hostname)||url.username||url.password||url.search||url.hash||url.pathname!=="/")throw new Error("The local account preview requires a loopback HTTP origin.");
  if(env.ACCOUNTS_MAIL_MODE&&env.ACCOUNTS_MAIL_MODE!=="local-preview")throw new Error("The local account preview cannot enable real email delivery.");
  const database=new URL(env.DATABASE_URL);
  if(!["postgres:","postgresql:"].includes(database.protocol)||!["127.0.0.1","localhost"].includes(database.hostname))throw new Error("The local account preview requires a loopback database.");
  return {stage:"local-preview",baseURL,origin:url.origin,listenPort:Number(url.port||5180)};
}
function loopback(address:string){const ip=address.replace(/^::ffff:/,"");return ip==="::1"||(isIP(ip)===4&&ip.startsWith("127."));}
export function acceptedHost(host:string|undefined,remoteAddress:string|undefined,localPort:number|undefined,runtime:AccountRuntime){
  if(host===new URL(runtime.baseURL).host)return true;
  return runtime.stage==="controlled"&&loopback(remoteAddress||"")&&["127.0.0.1","localhost","[::1]"].some(name=>host===`${name}:${localPort}`);
}
export function trustedClientIP(headers:IncomingHttpHeaders,remoteAddress:string|undefined,runtime:AccountRuntime){
  const remote=remoteAddress||"local";
  const supplied=headers["x-paper-client-ip"];
  // Nginx overwrites this header. Never trust X-Forwarded-For supplied by clients.
  if(runtime.stage!=="local-preview"&&loopback(remote)&&typeof supplied==="string"&&isIP(supplied))return supplied;
  return remote;
}
