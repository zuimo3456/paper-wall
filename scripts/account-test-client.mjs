import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
export const base=process.env.ACCOUNTS_TEST_URL||'http://127.0.0.1:5180';
if(!/^http:\/\/(127\.0\.0\.1|localhost):5180$/.test(base))throw new Error('Account tests only run on the named local preview.');
export const mailDir=resolve(process.env.LOCALAPPDATA,'PaperWall/accounts-preview/mail-preview');
export const jar=()=>new Map();
const anonymous=jar();
export async function request(path,{method='GET',body,cookies=anonymous,origin=base}={}){
  const headers={...(method==='GET'?{}:{'Content-Type':'application/json'}),...(origin?{Origin:origin}:{}),...(cookies.size?{Cookie:[...cookies].map(([k,v])=>`${k}=${v}`).join('; ')}:{})};
  const response=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  for(const cookie of response.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');cookies.set(pair.slice(0,i),pair.slice(i+1));}
  const data=await response.json();return {status:response.status,data,headers:response.headers};
}
export function latestMail(email,kind){
  const mail=readdirSync(mailDir).filter(name=>name.endsWith('.json')).map(name=>JSON.parse(readFileSync(resolve(mailDir,name),'utf8'))).filter(mail=>mail.to===email&&mail.kind===kind).sort((a,b)=>b.createdAt-a.createdAt)[0];
  assert.ok(mail,'expected captured mail for synthetic test account');return mail;
}
export async function verifyEmail(email){
  const response=await fetch(latestMail(email,'verify').url,{redirect:'manual'});assert.ok([200,302].includes(response.status));
  const target=response.headers.get('location');if(target)assert.ok(!new URL(target,base).searchParams.has('error'));
}
export async function registerVerified(email,name,password,cookies){
  const registration=await request('/api/auth/sign-up/email',{method:'POST',body:{name,email,password,callbackURL:base+'/account/verified'},cookies});
  assert.equal(registration.status,200,JSON.stringify(registration.data));assert.equal(registration.data.token,null);
  await verifyEmail(email);
  const login=await request('/api/auth/sign-in/email',{method:'POST',body:{email,password},cookies});assert.equal(login.status,200,JSON.stringify(login.data));return login;
}
