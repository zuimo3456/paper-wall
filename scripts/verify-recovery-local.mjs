import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import pg from 'pg';

const local=JSON.parse(readFileSync(resolve(process.env.LOCALAPPDATA,'PaperWall/accounts-preview/local-secrets.json'),'utf8'));
const candidate=join(dirname(JSON.parse(readFileSync('outputs/accounts-candidate-build.json','utf8')).archive),'paper-wall-controlled');
const nonce=randomBytes(8).toString('hex'),src='paper_wall_recovery_src_'+nonce,dst='paper_wall_recovery_dst_'+nonce;
const pool=new pg.Pool({host:'127.0.0.1',port:55432,user:'paper_preview',password:local.password,database:'postgres'});
const created=[];
function fixture(phase,database,state){
  const child=spawnSync(process.execPath,[resolve('deploy/recovery-fixture.mjs'),phase,database,candidate],{env:{...process.env,PAPER_QA_LOCAL:'1'},input:state?JSON.stringify(state):'',encoding:'utf8',timeout:90000,maxBuffer:2*1024*1024});
  if(child.status!==0)throw new Error('Fixture failed '+phase+': '+child.stderr);
  const line=child.stdout.split('\n').find(line=>line.startsWith('PAPER_RECOVERY_FIXTURE '));
  if(!line)throw new Error('No private fixture result');
  return JSON.parse(line.slice('PAPER_RECOVERY_FIXTURE '.length));
}
let report;
try{
  await pool.query(`CREATE DATABASE "${src}"`);created.push(src);
  const seed=fixture('seed',src);
  // Embedded Windows runtime has no pg_dump/pg_restore. This rehearses fixture
  // assertions only; the real dump/restore is verified on server PostgreSQL 16.
  await pool.query(`CREATE DATABASE "${dst}" TEMPLATE "${src}"`);created.push(dst);
  const restored=fixture('verify',dst,seed.state),changed=fixture('different-signing-config',dst,restored.state);
  report={stage:'local-fixture-clone-rehearsal',postgresMajor:18,tables:seed.results.tables,phases:[seed.results,restored.results,changed.results],realDumpRestoreTested:false,realEmailSent:false};
}finally{
  for(const database of created)await pool.query(`DROP DATABASE "${database}"`);
  await pool.end();
}
report.temporaryDatabasesRemoved=true;
writeFileSync('outputs/recovery-local-test-report.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({stage:report.stage,checks:report.phases.reduce((n,p)=>n+p.checks.length,0),tables:report.tables,temporaryDatabasesRemoved:true,realDumpRestoreTested:false,realEmailSent:false}));
