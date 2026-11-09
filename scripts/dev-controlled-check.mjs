// Local UI inspection only. Never packaged or used to bypass production DSN
// checks: the application gets a disposable local schema via dependency injection.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {accountRuntime,CONTROLLED_ORIGIN,CONTROLLED_DATABASE_URL} from '../accounts-server/runtime-config.ts';
import {createAccountApplication} from '../accounts-server/application.ts';
const keys=JSON.parse(readFileSync(resolve(process.env.LOCALAPPDATA,'PaperWall/accounts-preview/local-secrets.json'),'utf8'));
const config={host:'127.0.0.1',port:55432,user:'paper_preview',password:keys.password,database:'paper_accounts',max:4};
const schema='controlled_ui_'+randomBytes(8).toString('hex'),admin=new pg.Pool(config);await admin.query(`CREATE SCHEMA "${schema}"`);
const pool=new pg.Pool({...config,options:`-c search_path=${schema}`}),secret=randomBytes(48).toString('base64url');
const runtime=accountRuntime({NODE_ENV:'production',ACCOUNTS_DEPLOYMENT_MODE:'controlled',ACCOUNTS_URL:CONTROLLED_ORIGIN,DATABASE_URL:CONTROLLED_DATABASE_URL,ACCOUNTS_MAIL_MODE:'disabled',BETTER_AUTH_SECRET:secret});
const {server}=await createAccountApplication({runtime,pool,secret,mail:{mode:'disabled',page:()=>null,send:async()=>{throw new Error('Controlled UI must never send mail');}},publicDir:resolve('outputs/accounts-preview/public')});
let stopping=false;async function stop(){if(stopping)return;stopping=true;server.closeIdleConnections();await new Promise(resolve=>server.close(resolve));await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();process.exit(0);}
server.on('error',error=>{console.error('Controlled UI startup failed',error.code);void stop();});
server.listen(5182,'127.0.0.1',()=>console.log('Controlled UI inspection: http://127.0.0.1:5182/ (no cloud credentials or data)'));
process.on('SIGINT',()=>void stop());process.on('SIGTERM',()=>void stop());process.stdin.on('data',chunk=>{if(String(chunk).trim()==='stop')void stop();});
