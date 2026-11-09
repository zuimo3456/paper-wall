// A local integration probe with its own disposable PG schema and injected
// pool. The shipped entry still requires the exact production peer DSN.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {once} from 'node:events';
import {request as rawHttpRequest} from 'node:http';
import pg from 'pg';
import {betterAuth} from 'better-auth';
import {accountRuntime,trustedClientIP,acceptedHost,CONTROLLED_DATABASE_URL,CONTROLLED_ORIGIN} from '../accounts-server/runtime-config.ts';
import {accountAuthOptions} from '../accounts-server/auth-options.ts';
import {createAccountApplication} from '../accounts-server/application.ts';
import {accountMail} from '../accounts-server/account-mail.ts';
import {parse as parsePgConnection} from 'pg-connection-string';

const secret=randomBytes(48).toString('base64url');
const env={NODE_ENV:'production',ACCOUNTS_DEPLOYMENT_MODE:'controlled',ACCOUNTS_URL:CONTROLLED_ORIGIN,DATABASE_URL:CONTROLLED_DATABASE_URL,ACCOUNTS_MAIL_MODE:'disabled',BETTER_AUTH_SECRET:secret};
const runtime=accountRuntime(env);
let passed=0;const checks=[];
async function check(name,fn){await fn();passed++;checks.push(name);console.log('PASS '+name);}
await check('controlled startup accepts only its reviewed configuration',()=>assert.deepEqual(runtime,{stage:'controlled',baseURL:CONTROLLED_ORIGIN,origin:CONTROLLED_ORIGIN,listenPort:5180}));
await check('reviewed DSN resolves to the peer socket and service role',()=>{const parsed=parsePgConnection(CONTROLLED_DATABASE_URL);assert.equal(parsed.host,'/var/run/postgresql');assert.equal(parsed.user,'paper-wall');assert.equal(parsed.database,'paper_wall');assert.ok(!parsed.password);});
for(const [name,change] of [
  ['public production',{ACCOUNTS_DEPLOYMENT_MODE:''}],['unknown stage',{ACCOUNTS_DEPLOYMENT_MODE:'public'}],
  ['foreign origin',{ACCOUNTS_URL:'https://evil.example'}],['plaintext domain',{ACCOUNTS_URL:'http://zhishangwall.cn'}],
  ['nonproduction controlled mode',{NODE_ENV:'development'}],['TCP database',{DATABASE_URL:'postgresql://paper-wall@127.0.0.1/paper_wall'}],
  ['wrong database role',{DATABASE_URL:CONTROLLED_DATABASE_URL.replace('paper-wall@','postgres@')}],
  ['real mail mode',{ACCOUNTS_MAIL_MODE:'ses'}],['local capture mode',{ACCOUNTS_MAIL_MODE:'local-preview'}],
  ['enabled SES switch',{SES_DELIVERY_ENABLED:'1'}],['missing secret',{BETTER_AUTH_SECRET:''}],
])await check('startup rejects '+name,()=>assert.throws(()=>accountRuntime({...env,...change})));
await check('local preview cannot enable SES or use a remote origin',()=>{
  const local={NODE_ENV:'development',BETTER_AUTH_SECRET:secret,DATABASE_URL:'postgresql://test:test@127.0.0.1/test'};
  assert.throws(()=>accountRuntime({...local,ACCOUNTS_MAIL_MODE:'ses'}));
  assert.throws(()=>accountRuntime({...local,ACCOUNTS_URL:CONTROLLED_ORIGIN}));
});
await check('proxy client IP accepted only from the loopback peer',()=>{assert.equal(trustedClientIP({'x-paper-client-ip':'203.0.113.5'},'127.0.0.1',runtime),'203.0.113.5');assert.equal(trustedClientIP({'x-paper-client-ip':'203.0.113.5'},'198.51.100.2',runtime),'198.51.100.2');});
await check('spoofed forwarded chain or malformed client IP is ignored',()=>{for(const input of ['203.0.113.5, 198.51.100.2','bad', ['203.0.113.5']])assert.equal(trustedClientIP({'x-paper-client-ip':input,'x-forwarded-for':'203.0.113.8'},'127.0.0.1',runtime),'127.0.0.1');});
await check('host check rejects unexpected and nonlocal loopback aliases',()=>{assert.equal(acceptedHost('evil.example','127.0.0.1',5180,runtime),false);assert.equal(acceptedHost('127.0.0.1:5180','198.51.100.2',5180,runtime),false);assert.equal(acceptedHost('127.0.0.1:5180','127.0.0.1',5180,runtime),true);});

const keys=JSON.parse(readFileSync(resolve(process.env.LOCALAPPDATA,'PaperWall/accounts-preview/local-secrets.json'),'utf8'));
const config={host:'127.0.0.1',port:55432,user:'paper_preview',password:keys.password,database:'paper_accounts',max:4};
const admin=new pg.Pool(config),schema='controlled_qa_'+randomBytes(8).toString('hex');
await admin.query(`CREATE SCHEMA "${schema}"`);
const pool=new pg.Pool({...config,options:`-c search_path=${schema}`});
let server,mailCalls=0;
const disabledMail={mode:'disabled',page:()=>null,send:async()=>{mailCalls++;throw new Error('No delivery in controlled test');}};
try{
  await check('disabled mail initialization never opens a credential file',async()=>{
    const names=['NODE_ENV','ACCOUNTS_DEPLOYMENT_MODE','ACCOUNTS_MAIL_MODE','SES_CREDENTIALS_FILE'],previous=Object.fromEntries(names.map(name=>[name,process.env[name]]));
    try{
      Object.assign(process.env,{NODE_ENV:'production',ACCOUNTS_DEPLOYMENT_MODE:'controlled',ACCOUNTS_MAIL_MODE:'disabled',SES_CREDENTIALS_FILE:resolve('outputs/does-not-exist-private-key.json')});
      const mail=await accountMail(CONTROLLED_ORIGIN,pool,secret);assert.equal(mail.mode,'disabled');assert.equal(mail.page('/__local-mail/anything','127.0.0.1'),null);await assert.rejects(()=>mail.send('verify','qa@example.invalid','not-a-live-link'),/MAIL_DISABLED_IN_CONTROLLED_STAGE/);
    }finally{for(const name of names){if(previous[name]===undefined)delete process.env[name];else process.env[name]=previous[name];}}
  });
  ({server}=await createAccountApplication({runtime,pool,secret,mail:disabledMail,publicDir:resolve('outputs/accounts-preview/public')}));
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base=`http://127.0.0.1:${server.address().port}`;
  const request=(path,options={})=>fetch(base+path,{...options,headers:{Origin:CONTROLLED_ORIGIN,...options.headers}});
  await check('controlled application starts on loopback and reports disabled email',async()=>{assert.equal(server.address().address,'127.0.0.1');const health=await(await request('/healthz')).json();assert.equal(health.mode,'controlled-candidate');assert.equal(health.emailMode,'disabled');});
  await check('runtime endpoint exposes only nonsensitive mode metadata',async()=>assert.deepEqual(await(await request('/api/runtime')).json(),{stage:'controlled',emailMode:'disabled',accountOperationsEnabled:false}));
  await check('controlled session endpoint is empty without consulting credentials',async()=>assert.equal(await(await request('/api/auth/get-session')).json(),null));
  for(const route of ['/api/auth/sign-up/email','/api/auth/sign-in/email','/api/auth/sign-out','/api/auth/send-verification-email','/api/auth/request-password-reset','/api/auth/reset-password','/api/auth/delete-user']){
    await check('controlled HTTP blocks '+route,async()=>{const response=await request(route,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(response.status,503);assert.equal((await response.json()).code,'CONTROLLED_MODE');});
  }
  for(const route of ['/api/items','/api/export','/api/auth/verify-email?token=synthetic','/api/auth/reset-password/synthetic?callbackURL=/account/reset'])await check('controlled GET blocks '+route,async()=>assert.equal((await request(route)).status,503));
  await check('controlled PUT blocks wall mutations',async()=>assert.equal((await request('/api/items',{method:'PUT',body:'{}'})).status,503));
  await check('foreign-origin mutations are rejected before controlled handling',async()=>assert.equal((await request('/api/auth/sign-up/email',{method:'POST',headers:{Origin:'https://evil.example'},body:'{}'})).status,403));
  await check('unexpected Host is refused',async()=>{const status=await new Promise((resolve,reject)=>{const req=rawHttpRequest(base+'/api/runtime',{headers:{Host:'evil.example'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end();});assert.equal(status,403);});
  await check('local mailbox cannot be served from controlled mode',async()=>assert.equal((await request('/__local-mail/not-a-capability')).status,404));
  await check('readiness page and security headers are served without auth UI execution',async()=>{const response=await request('/');assert.equal(response.status,200);assert.ok((await response.text()).includes('<div id="root">'));assert.equal(response.headers.get('x-frame-options'),'DENY');assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.equal(response.headers.get('referrer-policy'),'no-referrer');});
  await check('controlled requests create no users or wall records and call no mailer',async()=>{assert.equal((await pool.query('SELECT count(*)::int n FROM "user"')).rows[0].n,0);assert.equal((await pool.query('SELECT count(*)::int n FROM private_wall_items')).rows[0].n,0);assert.equal(mailCalls,0);});

  await check('production auth config emits secure HttpOnly same-site cookies',async()=>{
    // Fixture auth is not exposed by the controlled HTTP wrapper. It tests the
    // same production cookie settings against a synthetic local-only account.
    const fixture=betterAuth(accountAuthOptions(runtime,pool,secret,{...disabledMail,send:async()=>{}}));
    const email='qa-cookie@example.invalid',password=randomBytes(24).toString('base64url');
    const make=(path,body)=>new Request(CONTROLLED_ORIGIN+'/api/auth/'+path,{method:'POST',headers:{Origin:CONTROLLED_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const signup=await fixture.handler(make('sign-up/email',{email,password,name:'合成cookie验收',callbackURL:CONTROLLED_ORIGIN+'/account/verified'}));assert.equal(signup.status,200);
    await pool.query('UPDATE "user" SET "emailVerified"=true WHERE email=$1',[email]);
    const login=await fixture.handler(make('sign-in/email',{email,password}));assert.equal(login.status,200);
    const cookie=login.headers.getSetCookie().find(value=>value.includes('session_token='));assert.ok(cookie);
    assert.match(cookie,/__Secure-paper-wall\.session_token=/);assert.match(cookie,/; Secure/i);assert.match(cookie,/; HttpOnly/i);assert.match(cookie,/; SameSite=Lax/i);assert.ok(!/; Domain=/i.test(cookie));
  });
  const report={passed,checks,mode:'controlled-application-local-loopback',database:'disposable-local-schema',realEmailSent:false,cloudCredentialsRead:false,cloudDataChanged:false,publicDeploymentEnabled:false};
  mkdirSync('outputs',{recursive:true});writeFileSync('outputs/controlled-candidate-test-report.json',JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({...report,checks:undefined}));
}finally{
  if(server){server.closeIdleConnections();await new Promise(resolve=>server.close(resolve));}
  await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();
}
