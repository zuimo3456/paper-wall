import {mkdirSync,readdirSync,readFileSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {randomUUID,timingSafeEqual} from "node:crypto";

type PreviewMail={kind:"verify"|"reset";to:string;url:string;createdAt:number};
const escape=(text:string)=>text.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
// This mailbox is a deliberately local test tool. It never sends real email and
// must not be usable on a public host or in a production process.
export function localMailbox(baseURL:string){
  const base=new URL(baseURL),directory=process.env.ACCOUNTS_LOCAL_MAIL_DIR,key=process.env.ACCOUNTS_LOCAL_MAIL_KEY;
  if(process.env.NODE_ENV==="production"||!["127.0.0.1","localhost"].includes(base.hostname)||!directory||!key||key.length<40){
    throw new Error("Local account mail preview requires loopback, a private directory and a random preview key; public mail is not configured.");
  }
  mkdirSync(directory,{recursive:true,mode:0o700});
  const prefix="/__local-mail/";
  return {
    capture(kind:PreviewMail["kind"],to:string,url:string){
      if(new URL(url).origin!==base.origin)throw new Error("Unexpected mail link origin");
      const mail:PreviewMail={kind,to,url,createdAt:Date.now()};
      writeFileSync(resolve(directory,`${mail.createdAt}-${randomUUID()}.json`),JSON.stringify(mail),{mode:0o600});
    },
    page(pathname:string,remoteAddress:string|undefined){
      if(!pathname.startsWith(prefix))return null;
      const supplied=Buffer.from(pathname.slice(prefix.length)),expected=Buffer.from(key);
      if(!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(remoteAddress||"")||supplied.length!==expected.length||!timingSafeEqual(supplied,expected))return "";
      const mails=readdirSync(directory).filter(name=>/^\d+-[a-f0-9-]+\.json$/.test(name)).sort().reverse().slice(0,40).map(name=>JSON.parse(readFileSync(resolve(directory,name),"utf8")) as PreviewMail);
      return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><title>纸上 · 本机验收邮件</title><style>body{max-width:760px;margin:40px auto;padding:0 24px;background:#e1e3d8;color:#444b37;font:16px/1.8 system-ui}article{padding:22px;background:#faf7ed;margin:20px 0;box-shadow:2px 5px 12px #0001}a{color:#965d47}small{color:#777}</style><h1>本机验收邮件</h1><p>这是仅限本机的测试信箱，没有向真实邮箱发信。正式服务将接入实际邮件投递。请只操作自己的测试账号；不要分享本页网址或邮件链接。</p><p><a href="">刷新邮件</a> · <a href="/">返回纸上</a></p>${mails.map(mail=>`<article><strong>${mail.kind==="verify"?"验证邮箱":"重设密码"}</strong><p>收件人：${escape(mail.to)}</p><p><a href="${escape(mail.url)}">${mail.kind==="verify"?"验证这个邮箱":"打开密码重设页"}</a></p><small>${escape(new Date(mail.createdAt).toLocaleString("zh-CN"))} · 链接30分钟有效</small></article>`).join("")||"<p>还没有邮件。先在纸上注册，或发送找回密码邮件，再刷新本页。</p>"}</html>`;
    }
  };
}
