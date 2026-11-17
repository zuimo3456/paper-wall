import {readFileSync,writeFileSync,mkdirSync,cpSync,readdirSync,lstatSync,existsSync} from 'node:fs';
import {resolve,relative,dirname} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const root=resolve(import.meta.dirname,'..');process.chdir(root);
const npm=process.env.PAPER_WALL_NPM_CLI||process.env.npm_execpath;
const python=process.env.PAPER_WALL_PYTHON;
const ownerOnly=process.argv.includes('--owner-only');
if(!npm||!existsSync(npm)||!python||!existsSync(python))throw new Error('Run through npm with PAPER_WALL_PYTHON, or provide PAPER_WALL_NPM_CLI and PAPER_WALL_PYTHON explicitly.');
function run(command,args,options={}){const result=spawnSync(command,args,{cwd:root,windowsHide:true,encoding:'utf8',...options});if(result.error||result.status!==0)throw new Error('Candidate command failed: '+(result.error?.message||result.stderr||result.stdout));return result;}
const sourceCommit=run('git',['rev-parse','HEAD']).stdout.trim();
if(run('git',['status','--porcelain']).stdout.trim())throw new Error('Commit the reviewed source before generating a candidate; outputs are ignored.');
run(process.execPath,['node_modules/vite/bin/vite.js','build','--config','vite.accounts.config.ts']);
const output=resolve('outputs/accounts-candidates',String(Date.now()));
const candidateName=ownerOnly?'paper-wall-owner':'paper-wall-controlled';
const candidate=resolve(output,candidateName);mkdirSync(candidate,{recursive:true});
const allowed=[
  ...['server.ts','application.ts','auth-options.ts','runtime-config.ts','account-mail.ts','ses-mail.ts','local-mail.ts'].map(name=>'accounts-server/'+name),
  'lib/wall-model.ts','deploy/nginx-paper-wall.conf','deploy/paper-wall.service','deploy/backup-paper-wall.sh','deploy/controlled.env.example',
  ...(ownerOnly?['accounts-server/owner-account.ts','accounts-server/provision-owner.ts','accounts-server/import-owner-wall.ts','deploy/set-owner-password.sh',
    'deploy/nginx-paper-wall-acme.conf','deploy/reload-nginx-after-renew.sh']:[]),
];
for(const file of allowed){const target=resolve(candidate,file);mkdirSync(dirname(target),{recursive:true});cpSync(resolve(file),target);}
cpSync(resolve('outputs/accounts-preview/public'),resolve(candidate,'public'),{recursive:true});
const rootLock=JSON.parse(readFileSync('package-lock.json','utf8'));
const dependencies=Object.fromEntries(['better-auth','pg','tencentcloud-sdk-nodejs-ses','zod'].map(name=>[name,rootLock.packages['node_modules/'+name]?.version]));
if(Object.values(dependencies).some(value=>!/^\d+\.\d+\.\d+$/.test(value)))throw new Error('Candidate dependencies must use exact versions.');
const pkg={name:`${candidateName}-candidate`,version:'0.1.0',private:true,type:'module',engines:{node:'>=24.0.0'},scripts:{start:'node accounts-server/server.ts'},dependencies};
writeFileSync(resolve(candidate,'package.json'),JSON.stringify(pkg,null,2)+'\n');
const lock=structuredClone(rootLock);lock.name=pkg.name;lock.version=pkg.version;lock.packages['']={name:pkg.name,version:pkg.version,dependencies,engines:pkg.engines};
writeFileSync(resolve(candidate,'package-lock.json'),JSON.stringify(lock,null,2)+'\n');
run(process.execPath,[npm,'install','--package-lock-only','--ignore-scripts','--omit=dev','--no-audit','--no-fund'],{cwd:candidate});
run(process.execPath,[npm,'ci','--ignore-scripts','--omit=dev','--no-audit','--no-fund'],{cwd:candidate});
const blocked=spawnSync(process.execPath,['accounts-server/server.ts'],{cwd:candidate,windowsHide:true,encoding:'utf8',env:{NODE_ENV:'production',DATABASE_URL:'postgresql://invalid:invalid@127.0.0.1:1/invalid',BETTER_AUTH_SECRET:randomBytes(48).toString('base64url')}});
if(blocked.status===0||!blocked.stderr?.includes('not yet approved for public production'))throw new Error('Packaged entry did not preserve public startup protection.');
const modeDescription=ownerOnly
  ?'The owner-only mode binds 127.0.0.1:5180. It requires an operator-provisioned owner account and a verified website ICP number, and supports password setup through the server terminal.'
  :'The controlled mode binds 127.0.0.1:5180, disables email, rejects account and wall APIs, and shows a preparation page.';
writeFileSync(resolve(candidate,'README.md'),`# Paper Wall ${ownerOnly?'owner-only':'controlled'} candidate\n\nSource commit: ${sourceCommit}\n\n${modeDescription}\n\nRun npm ci --omit=dev --ignore-scripts on Node 24. Generate a separate private session secret on the server.\n\nNo user data, email credentials, local mailbox files, server environment files, node_modules or database dumps are included in the archive.\n`);
function walk(directory){return readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{if(entry.name==='node_modules')return [];const path=resolve(directory,entry.name);if(lstatSync(path).isSymbolicLink())throw new Error('Candidate symlink refused');return entry.isDirectory()?walk(path):[path];});}
const files=walk(candidate).map(path=>{const name=relative(candidate,path).replaceAll('\\','/'),bytes=readFileSync(path);if(/(^|\/)(\.env[^/]*|\.git|outputs|data|work|mail-preview|ses-credentials\.json|local-secrets\.json)(\/|$)/i.test(name))throw new Error('Private path refused in candidate');if(/AKID[A-Za-z0-9]{16,}/.test(bytes.toString('utf8'))||bytes.toString('utf8').includes('BEGIN PRIVATE KEY'))throw new Error('Credential marker refused in candidate');return {path:name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};}).sort((a,b)=>a.path.localeCompare(b.path));
const manifest={format:`${candidateName}-candidate-v1`,sourceCommit,createdAt:new Date().toISOString(),mode:ownerOnly?'owner-only':'controlled',realEmailEnabled:false,publicActivationEnabled:false,privateCredentialsIncluded:false,packagedStartupGuard:'passed',files};
writeFileSync(resolve(candidate,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
const archive=resolve(output,`${candidateName}.zip`);
const zipCode=`import pathlib,sys,json,zipfile,hashlib\nroot=pathlib.Path(sys.argv[1]); target=pathlib.Path(sys.argv[2]); manifest=json.loads((root/'manifest.json').read_text(encoding='utf-8'))\nwith zipfile.ZipFile(target,'w',compression=zipfile.ZIP_DEFLATED) as z:\n for item in manifest['files']: z.write(root/item['path'],item['path'])\n z.write(root/'manifest.json','manifest.json')\nwith zipfile.ZipFile(target) as z:\n assert z.testzip() is None\n assert len(z.namelist())==len(set(z.namelist()))==len(manifest['files'])+1\n for item in manifest['files']: assert hashlib.sha256(z.read(item['path'])).hexdigest()==item['sha256']\nprint('Archive integrity and per-file hashes passed')\n`;
run(python,['-c',zipCode,candidate,archive]);
const report={archive,sha256:createHash('sha256').update(readFileSync(archive)).digest('hex'),bytes:lstatSync(archive).size,fileCount:files.length+1,sourceCommit,packagedStartupGuard:'passed',archiveIntegrity:'passed',credentialsIncluded:false,nodeModulesIncluded:false};
writeFileSync(resolve(ownerOnly?'outputs/owner-candidate-build.json':'outputs/accounts-candidate-build.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
