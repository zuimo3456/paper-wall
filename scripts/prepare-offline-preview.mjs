const previewPassword=process.env.PAPERWALL_PREVIEW_PASSWORD;
if(!previewPassword)throw Error("Set PAPERWALL_PREVIEW_PASSWORD for the isolated test account.");
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {base,jar,registerVerified,request} from './account-test-client.mjs';
const email='offline-preview@example.invalid',password=previewPassword,cookies=jar();
let login=await request('/api/auth/sign-in/email',{method:'POST',cookies,body:{email,password}});
if(login.status!==200)login=await registerVerified(email,'离线核验',password,cookies);
assert.equal(login.status,200);
const contents=await request('/api/items',{cookies});
if(!contents.data.items.length){
  const item={id:randomUUID(),kind:'paper',title:'四端首版 · 本机核验',note:'这是本机合成测试数据。试着断网后修改，再联网同步。',color:'linen',x:460,y:82,tilt:1.2,createdAt:Date.now(),archivedAt:null,stages:[{id:randomUUID(),text:'离线也能记录',done:false},{id:randomUUID(),text:'联网后继续同步',done:false}]};
  assert.equal((await request('/api/items',{method:'PUT',cookies,body:{item,revision:0}})).status,200);
}
console.log('Synthetic offline preview is ready at '+base+'/');
