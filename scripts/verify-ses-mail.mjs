// No SES credentials, real network sender or cloud resources are used here.
// Database fixtures live in a fresh named schema on the loopback preview only.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import pg from 'pg';
import {betterAuth} from 'better-auth';
import {getMigrations} from 'better-auth/db/migration';
import {MAIL_LIMITS,SES_CONFIG,validatedMail,sesAccountMail,postgresMailBudget,sesStartupConfig,privateAuthMailCallback} from '../accounts-server/ses-mail.ts';

const localData=resolve(process.env.LOCALAPPDATA,'PaperWall/accounts-preview');
const keys=JSON.parse(readFileSync(resolve(localData,'local-secrets.json'),'utf8'));
const config={host:'127.0.0.1',port:55432,user:'paper_preview',password:keys.password,database:'paper_accounts',max:4};
const admin=new pg.Pool(config),schema='ses_qa_'+randomBytes(8).toString('hex');
await admin.query(`CREATE SCHEMA "${schema}"`);
const pool=new pg.Pool({...config,options:`-c search_path=${schema}`});
const otherPool=new pg.Pool({...config,options:`-c search_path=${schema}`});
const to='qa-ses@example.invalid',secret=randomBytes(32).toString('hex'),token='synthetic_test_token_1234567890';
const origin=SES_CONFIG.origin;
const link=(kind='verify',value=token)=>kind==='verify'
  ?`${origin}/api/auth/verify-email?token=${value}&callbackURL=${encodeURIComponent(origin+'/account/verified')}`
  :`${origin}/api/auth/reset-password/${value}?callbackURL=${encodeURIComponent(origin+'/account/reset')}`;
let passed=0;const checks=[];
async function check(name,fn){await fn();checks.push(name);passed++;console.log('PASS '+name);}
const rejectsCode=(fn,code)=>assert.rejects(fn,error=>error.code===code);
const throwsCode=(fn,code)=>assert.throws(fn,error=>error.code===code);
try{
  await check('real Better Auth verification/reset URLs match the fixed-domain templates',async()=>{
    const captured=[];
    const opts={appName:'纸上测试',baseURL:origin,secret,database:pool,trustedOrigins:[origin],
      emailAndPassword:{enabled:true,requireEmailVerification:true,sendResetPassword:async({url})=>{captured.push({kind:'reset',url});}},
      emailVerification:{sendOnSignUp:true,sendVerificationEmail:async({url})=>{captured.push({kind:'verify',url});}}};
    await (await getMigrations(opts)).runMigrations();
    const auth=betterAuth(opts),headers=new Headers({Origin:origin});
    await auth.api.signUpEmail({headers,body:{name:'合成邮件验收',email:to,password:randomBytes(24).toString('base64url'),callbackURL:origin+'/account/verified'}});
    await auth.api.requestPasswordReset({headers,body:{email:to,redirectTo:origin+'/account/reset'}});
    assert.deepEqual(captured.map(mail=>mail.kind).sort(),['reset','verify']);
    for(const mail of captured)assert.equal(validatedMail(mail.kind,to,mail.url).recipient,to);
    await check('failed delivery does not reveal a known email through reset response',async()=>{
      let notices=0;
      const send=privateAuthMailCallback(async()=>{throw new Error('private provider response');},()=>{notices++;});
      const failAuth=betterAuth({...opts,emailAndPassword:{...opts.emailAndPassword,sendResetPassword:async({user,url})=>{await send('reset',user.email,url);}}});
      const known=await failAuth.api.requestPasswordReset({headers,body:{email:to,redirectTo:origin+'/account/reset'}});
      const unknown=await failAuth.api.requestPasswordReset({headers,body:{email:'not-registered@example.invalid',redirectTo:origin+'/account/reset'}});
      assert.deepEqual(known,unknown);assert.equal(notices,1);
    });
  });
  await check('normal verification URL retains encoded callback and token',()=>assert.equal(validatedMail('verify',to,link()).actionPath,new URL(link()).pathname.slice(1)+new URL(link()).search));
  await check('auditable fixed slash plus relative variable renders the exact auth URL',()=>{for(const kind of ['verify','reset']){const path=validatedMail(kind,to,link(kind)).actionPath;assert.ok(path.startsWith('api/auth/'));assert.equal(origin+'/'+path,link(kind));const template=readFileSync(`accounts-server/email-templates/${kind==='verify'?'verify-email':'reset-password'}.txt`,'utf8');assert.ok(template.includes(origin+'/{{action_path}}'));assert.ok(template.replaceAll('{{action_path}}',path).includes(link(kind)));}});
  await check('normal password reset URL is accepted',()=>assert.equal(validatedMail('reset',to,link('reset')).recipient,to));
  for(const [name,url] of [
    ['foreign origin',link().replace(origin,'https://evil.example')],
    ['userinfo',link().replace('https://','https://attacker@')],
    ['plaintext HTTP',link().replace('https:','http:')],
    ['fragment',link()+'#extra'],
    ['unknown path',link().replace('/verify-email','/sign-in/email')],
    ['duplicate token',link()+'&token=another_token'],
    ['unknown parameter',link()+'&redirect=https://evil.example'],
    ['missing token',link().replace(`token=${token}&`,'')],
    ['invalid token characters',link('verify','bad%0Atoken')],
    ['raw attribute injection',link()+`" onmouseover="test`],
  ])await check('rejects '+name,()=>throwsCode(()=>validatedMail('verify',to,url),'MAIL_INVALID_LINK'));
  for(const callback of ['https://evil.example/account/verified','//evil.example/account/verified',origin+'/account/verified?next=evil',origin+'/account/reset','https://attacker@zhishangwall.cn/account/verified']){
    await check('rejects unsafe or mismatched callback '+checks.length,()=>{const url=new URL(link());url.searchParams.set('callbackURL',callback);throwsCode(()=>validatedMail('verify',to,url.href),'MAIL_INVALID_CALLBACK');});
  }
  await check('verification token cannot be used with reset template',()=>throwsCode(()=>validatedMail('reset',to,link()),'MAIL_INVALID_LINK'));
  await check('no multiple recipients or header injection',()=>{for(const bad of [to+',other@example.invalid',to+'\r\nBcc: x@example.invalid',' '+to])throwsCode(()=>validatedMail('verify',bad,link()),'MAIL_INVALID_RECIPIENT');});
  await check('SES refuses activation with no explicit switch or approval',()=>throwsCode(()=>sesStartupConfig(origin,{}),'MAIL_SES_ACTIVATION_NOT_APPROVED'));
  await check('SES refuses alternate deployment origin',()=>throwsCode(()=>sesStartupConfig('http://127.0.0.1:5180',{SES_DELIVERY_ENABLED:'1',SES_TEMPLATES_APPROVED:'1'}),'MAIL_SES_ACTIVATION_NOT_APPROVED'));
  await check('SES refuses credentials inside the repository',()=>throwsCode(()=>sesStartupConfig(origin,{SES_DELIVERY_ENABLED:'1',SES_TEMPLATES_APPROVED:'1',SES_CREDENTIALS_FILE:resolve('secret.json')}),'MAIL_PRIVATE_CREDENTIAL_FILE_REQUIRED'));
  await check('a dot-prefixed file inside the repository is not mistaken for its parent',()=>throwsCode(()=>sesStartupConfig(origin,{SES_DELIVERY_ENABLED:'1',SES_TEMPLATES_APPROVED:'1',SES_CREDENTIALS_FILE:resolve('..secrets.json')}),'MAIL_PRIVATE_CREDENTIAL_FILE_REQUIRED'));
  await check('SES requires an explicit small recipient allowlist',()=>throwsCode(()=>sesAccountMail({sender:async()=>({}),budget:{},allowlist:[],budgetSecret:secret}),'MAIL_TEST_ALLOWLIST_REQUIRED'));

  const budget=await postgresMailBudget(pool),secondBudget=await postgresMailBudget(otherPool);
  const clear=()=>pool.query('TRUNCATE account_mail_attempts');
  let sent=[];
  const mail=sesAccountMail({sender:async request=>{sent.push(request);return {MessageId:'mock-provider-id'};},budget,allowlist:[to],budgetSecret:secret});
  await check('unapproved recipient makes no provider call or budget reservation',async()=>{await rejectsCode(()=>mail.send('verify','someone@example.invalid',link()),'MAIL_RECIPIENT_NOT_ALLOWED');assert.equal(sent.length,0);assert.equal((await pool.query('SELECT count(*)::int n FROM account_mail_attempts')).rows[0].n,0);});
  await check('one-recipient triggered request fixes sender, template, subject and variables',async()=>{await mail.send('verify',to,link());assert.equal(sent.length,1);assert.deepEqual(sent[0],{FromEmailAddress:SES_CONFIG.from,Destination:[to],Subject:SES_CONFIG.subjects.verify,Template:{TemplateID:68971,TemplateData:JSON.stringify({action_path:validatedMail('verify',to,link()).actionPath})},TriggerType:1,Unsubscribe:'0'});});
  await check('ledger stores hashes/outcome without recipient, URL or token',async()=>{const rows=(await pool.query('SELECT * FROM account_mail_attempts')).rows;assert.equal(rows[0].status,'accepted');const text=JSON.stringify(rows);for(const privateValue of [to,token,origin])assert.ok(!text.includes(privateValue));});
  await check('repeating a hook cannot send the same token twice',async()=>{await rejectsCode(()=>mail.send('verify',to,link()),'MAIL_DUPLICATE');assert.equal(sent.length,1);});
  await check('verify and reset share the same recipient cooldown',async()=>{await rejectsCode(()=>mail.send('reset',to,link('reset')),'MAIL_RECIPIENT_LIMIT');assert.equal(sent.length,1);});
  await clear();
  await check('provider failures are redacted and reserve budget without retry',async()=>{
    let calls=0;const failed=sesAccountMail({sender:async()=>{calls++;throw new Error('private:'+to+':'+token);},budget,allowlist:[to],budgetSecret:secret});
    await rejectsCode(()=>failed.send('reset',to,link('reset')),'MAIL_DELIVERY_UNCONFIRMED');
    assert.equal(calls,1);assert.equal((await pool.query('SELECT status FROM account_mail_attempts')).rows[0].status,'failed');
    await rejectsCode(()=>failed.send('reset',to,link('reset')),'MAIL_DUPLICATE');assert.equal(calls,1);
  });
  await clear();
  await check('missing provider acknowledgement consumes budget and is not treated as sent',async()=>{const noAck=sesAccountMail({sender:async()=>({}),budget,allowlist:[to],budgetSecret:secret});await rejectsCode(()=>noAck.send('verify',to,link()),'MAIL_DELIVERY_UNCONFIRMED');assert.equal((await pool.query('SELECT status FROM account_mail_attempts')).rows[0].status,'failed');});
  await clear();
  await check('two independent pools cannot race past the global daily cap',async()=>{
    const results=await Promise.allSettled(Array.from({length:40},(_,i)=>(i%2?budget:secondBudget).reserve('hash-'+i,'fingerprint-'+i,'verify')));
    assert.equal(results.filter(result=>result.status==='fulfilled').length,MAIL_LIMITS.daily);
    assert.ok(results.filter(result=>result.status==='rejected').every(result=>result.reason.code==='MAIL_BUDGET_EXHAUSTED'));
  });
  await clear();
  await check('five attempts per recipient in rolling 24 hours survive restarts',async()=>{
    await pool.query(`INSERT INTO account_mail_attempts(id,recipient_hash,fingerprint,kind,created_at) SELECT gen_random_uuid(),'recipient',n::text,'verify',CURRENT_TIMESTAMP-INTERVAL '2 hours' FROM generate_series(1,5) n`);
    await rejectsCode(()=>secondBudget.reserve('recipient','sixth','reset'),'MAIL_RECIPIENT_LIMIT');
  });
  await clear();
  await check('pilot lifetime budget cannot be reset by rolling the date',async()=>{
    await pool.query(`INSERT INTO account_mail_attempts(id,recipient_hash,fingerprint,kind,created_at) SELECT gen_random_uuid(),'r-'||n,n::text,'verify',CURRENT_TIMESTAMP-INTERVAL '3 days' FROM generate_series(1,100) n`);
    await rejectsCode(()=>secondBudget.reserve('new','next','reset'),'MAIL_BUDGET_EXHAUSTED');
  });
  await clear();
  await check('daily boundary is Asia/Shanghai instead of process timezone',async()=>{
    await pool.query(`INSERT INTO account_mail_attempts(id,recipient_hash,fingerprint,kind,created_at) SELECT gen_random_uuid(),'old-'||n,n::text,'verify',date_trunc('day',CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai'-INTERVAL '1 second' FROM generate_series(1,20) n`);
    await budget.reserve('today','today-fingerprint','verify');
    assert.equal((await pool.query('SELECT count(*)::int n FROM account_mail_attempts')).rows[0].n,21);
  });
  await clear();
  await check('database reservation failure prevents provider calls',async()=>{
    const offline=sesAccountMail({sender:async()=>{throw new Error('must not call provider');},budget:{reserve:async()=>{throw new Error('database unavailable');},finish:async()=>{}},allowlist:[to],budgetSecret:secret});
    await assert.rejects(()=>offline.send('verify',to,link()),/database unavailable/);
  });
  await check('draft CAM policy grants only SendEmail from the example address',()=>{const policy=JSON.parse(readFileSync('deploy/ses-send-only-policy.example.json','utf8'));assert.deepEqual(policy.statement,[{effect:'allow',action:['ses:SendEmail'],resource:['*'],condition:{ip_equal:{'qcs:ip':['192.0.2.1/32']}}}]);});
  const report={passed,checks,mode:'mock-provider-local-database',realEmailSent:false,cloudApiCalled:false,credentialsCreated:false,limits:MAIL_LIMITS};
  mkdirSync('outputs',{recursive:true});writeFileSync('outputs/ses-mail-test-report.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({...report,checks:undefined}));
}finally{
  await Promise.all([pool.end(),otherPool.end()]);
  // schema is random ASCII generated above; only this run's disposable fixtures.
  await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();
}
