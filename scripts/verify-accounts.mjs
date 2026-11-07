import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {writeFileSync,mkdirSync} from 'node:fs';
const base=process.env.ACCOUNTS_TEST_URL||'http://127.0.0.1:5180';
if(!/^http:\/\/(127\.0\.0\.1|localhost):5180$/.test(base))throw new Error('Account tests only run on the named local preview.');
const health=await(await fetch(base+'/healthz')).json();assert.equal(health.mode,'local-account-preview');
const stamp=Date.now()+'-'+randomBytes(3).toString('hex'),password=randomBytes(20).toString('base64url');
function jar(){return new Map();}const a=jar(),a2=jar(),b=jar(),anonymous=jar();
async function request(path,{method='GET',body,cookies=anonymous,origin=base}={}){
  const headers={...(method==='GET'?{}:{'Content-Type':'application/json'}),...(origin?{Origin:origin}:{}),...(cookies.size?{Cookie:[...cookies].map(([k,v])=>`${k}=${v}`).join('; ')}:{})};
  const response=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  for(const cookie of response.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');cookies.set(pair.slice(0,i),pair.slice(i+1));}
  const data=await response.json();return {status:response.status,data,headers:response.headers};
}
let passed=0;async function check(name,fn){await fn();passed++;console.log('PASS '+name);}
const emailA=`qa-a-${stamp}@example.invalid`,emailB=`qa-b-${stamp}@example.invalid`;
let idA,idB;
await check('anonymous read cannot reveal records',async()=>{const r=await request('/api/items');assert.equal(r.status,401);assert.equal(r.data.items,undefined);});
await check('anonymous write is rejected',async()=>assert.equal((await request('/api/items',{method:'PUT',body:{}})).status,401));
await check('register A with a real server-side session',async()=>{const r=await request('/api/auth/sign-up/email',{method:'POST',body:{name:'验收A',email:emailA,password},cookies:a});assert.equal(r.status,200,JSON.stringify(r.data));idA=r.data.user.id;assert.ok(a.size);assert.ok(r.headers.getSetCookie().some(c=>/httponly/i.test(c)));});
await check('register B as a distinct account',async()=>{const r=await request('/api/auth/sign-up/email',{method:'POST',body:{name:'验收B',email:emailB,password},cookies:b});assert.equal(r.status,200,JSON.stringify(r.data));idB=r.data.user.id;assert.notEqual(idA,idB);});
await check('both new walls are empty',async()=>{for(const cookies of [a,b])assert.deepEqual((await request('/api/items',{cookies})).data.items,[]);});
const todo={id:randomUUID(),kind:'todo',title:'仅A可见的验收事项',note:'synthetic QA data',createdAt:Date.now(),archivedAt:null};
await check('A can save an item',async()=>{const r=await request('/api/items',{method:'PUT',cookies:a,body:{item:todo,revision:0}});assert.equal(r.status,200);assert.equal(r.data.item.revision,1);});
await check('B cannot list A data',async()=>assert.deepEqual((await request('/api/items',{cookies:b})).data.items,[]));
await check('B cannot update an A id even when its revision is known',async()=>{const r=await request('/api/items',{method:'PUT',cookies:b,body:{item:{...todo,title:'attempted overwrite'},revision:1}});assert.equal(r.status,409);assert.equal((await request('/api/items',{cookies:a})).data.items[0].title,todo.title);});
await check('client-supplied owner fields are rejected',async()=>assert.equal((await request('/api/items',{method:'PUT',cookies:b,body:{item:todo,revision:0,userId:idA}})).status,400));
await check('same material id can belong to separate private walls',async()=>{assert.equal((await request('/api/items',{method:'PUT',cookies:b,body:{item:{...todo,title:'仅B可见的验收事项'},revision:0}})).status,200);assert.equal((await request('/api/items',{cookies:a})).data.items[0].title,todo.title);assert.equal((await request('/api/items',{cookies:b})).data.items[0].title,'仅B可见的验收事项');});
const layout={id:'2ce1919e-cb47-4d06-b360-56c727511ca0',kind:'layout',title:'近期事项位置',createdAt:Date.now(),archivedAt:null,x:140,y:105};
await check('fixed recent-paper layout id is isolated per account',async()=>{for(const [cookies,x] of [[a,140],[b,700]])assert.equal((await request('/api/items',{method:'PUT',cookies,body:{item:{...layout,x},revision:0}})).status,200);for(const [cookies,x] of [[a,140],[b,700]])assert.equal((await request('/api/items',{cookies})).data.items.find(i=>i.kind==='layout').x,x);});
await check('second device logs into A and sees the same wall',async()=>{const r=await request('/api/auth/sign-in/email',{method:'POST',cookies:a2,body:{email:emailA,password}});assert.equal(r.status,200);assert.deepEqual((await request('/api/items',{cookies:a2})).data.items,(await request('/api/items',{cookies:a})).data.items);});
await check('simultaneous writes from two A sessions cannot silently overwrite',async()=>{const results=await Promise.all([a,a2].map((cookies,i)=>request('/api/items',{method:'PUT',cookies,body:{item:{...todo,title:`A并发更新${i}`},revision:1}})));assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);});
await check('foreign-origin cookie writes are rejected',async()=>assert.equal((await request('/api/items',{method:'PUT',cookies:a,origin:'https://untrusted.example',body:{item:todo,revision:2}})).status,403));
await check('origin-free cookie writes are rejected',async()=>assert.equal((await request('/api/items',{method:'PUT',cookies:a,origin:'',body:{item:todo,revision:2}})).status,403));
await check('incorrect password yields no session',async()=>{const c=jar(),r=await request('/api/auth/sign-in/email',{method:'POST',cookies:c,body:{email:emailA,password:password+'wrong'}});assert.equal(r.status,401);assert.equal((await request('/api/items',{cookies:c})).status,401);});
await check('duplicate registration cannot take over the account',async()=>{const c=jar();const r=await request('/api/auth/sign-up/email',{method:'POST',cookies:c,body:{name:'Duplicate',email:emailA,password:password+'other'}});assert.ok([400,422].includes(r.status));assert.equal((await request('/api/items',{cookies:c})).status,401);});
await check('sign-out revokes this session but keeps the other device signed in',async()=>{assert.equal((await request('/api/auth/sign-out',{method:'POST',body:{},cookies:a})).status,200);assert.equal((await request('/api/items',{cookies:a})).status,401);assert.equal((await request('/api/items',{cookies:a2})).status,200);});
await check('payload limit is enforced',async()=>assert.equal((await request('/api/items',{method:'PUT',cookies:a2,body:{large:'x'.repeat(25000)}})).status,413));
await check('account details persist in get-session',async()=>assert.equal((await request('/api/auth/get-session',{cookies:a2})).data.user.id,idA));
mkdirSync('outputs',{recursive:true});writeFileSync('outputs/accounts-test-persistence.json',JSON.stringify({base,emailA,emailB,password,cookieA:[...a2],cookieB:[...b],idA,idB,todoId:todo.id}));
console.log(JSON.stringify({passed,privateTestFixture:'outputs/accounts-test-persistence.json',mode:'local-only'}));
