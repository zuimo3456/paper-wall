import {spawnSync,spawn} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,readdirSync,copyFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,basename} from 'node:path';
import {root,nativeEnvironment,androidEnvironment,requireRust} from './native-tools.mjs';

const preview=process.argv.includes('--preview');
const personal=process.argv.includes('--personal'),beta=process.argv.includes('--beta'),betaCloud=process.argv.includes('--beta-cloud');
if([preview,personal,beta,betaCloud].filter(Boolean).length>1)throw new Error('Choose one client channel.');
const platform=process.argv.includes('--android')?'android':process.argv.includes('--ios')?'ios':process.platform;
if(!['win32','darwin','android','ios'].includes(platform))throw new Error('This launcher supports Windows, macOS, Android and iOS.');
if((platform==='darwin'||platform==='ios')&&process.platform!=='darwin')throw new Error('Apple client builds require macOS/Xcode.');
const channel=betaCloud?'beta-cloud':beta?'beta':preview?'preview':personal?'personal':'production',env=platform==='android'?androidEnvironment(channel):nativeEnvironment(channel);
const rust=requireRust(env);
if((preview||beta||betaCloud)&&!['win32','android'].includes(platform))throw new Error('Local preview is available for Windows and Android acceptance.');
const args=[];
if(platform==='android'||platform==='ios')args.push(platform);
args.push('build');
if(preview)args.push('--features','local-preview','--config',platform==='android'?'src-tauri/tauri.android-preview.conf.json':'src-tauri/tauri.preview.conf.json');
if(personal)args.push('--config','src-tauri/tauri.personal.conf.json');
if(beta)args.push('--features','local-beta','--config','src-tauri/tauri.beta.conf.json');
if(betaCloud)args.push('--features','remote-beta','--config','src-tauri/tauri.beta-cloud.conf.json');
if(platform==='android'){
  const prepared=spawnSync(process.execPath,[resolve(root,'scripts/prepare-android-project.mjs'),...(betaCloud?['--beta-cloud']:beta?['--beta']:preview?['--preview']:personal?['--personal']:[])],{cwd:root,env,stdio:'inherit',windowsHide:true});
  if(prepared.status!==0)process.exit(prepared.status??1);
  // First phone acceptance uses ARM64, debug signing and an explicit test ID.
  // No production signing keys are generated or used by this launcher.
  args.push('--apk','--target','aarch64','--ci');
  if(preview||personal||beta||betaCloud)args.push('--debug');
}
if(platform==='win32')args.push('--bundles','nsis');
else if(platform==='darwin')args.push('--bundles','dmg');
console.log(`Building ${platform} / ${channel}; ${rust}`);
let symlinkDenied=false;
const result=await new Promise((resolveResult,reject)=>{
  const child=spawn(process.execPath,[resolve(root,'node_modules/@tauri-apps/cli/tauri.js'),...args],{cwd:root,env,stdio:['inherit','pipe','pipe'],windowsHide:true});
  let tail='';
  for(const [stream,output] of [[child.stdout,process.stdout],[child.stderr,process.stderr]])stream.on('data',data=>{output.write(data);tail=(tail+data.toString()).slice(-12000);if(tail.includes('Creation symbolic link is not allowed for this system.'))symlinkDenied=true;});
  child.on('error',reject);child.on('exit',status=>resolveResult({status}));
});
let copyFallback=false;
if(result.status!==0){
  if(platform==='android'&&(preview||personal||beta||betaCloud)&&process.platform==='win32'&&symlinkDenied){
    const fallback=spawnSync(process.execPath,[resolve(root,'scripts/package-android-preview-copy.mjs'),'--after-verified-symlink-error',...(betaCloud?['--beta-cloud']:beta?['--beta']:personal?['--personal']:[])],{cwd:root,env,stdio:'inherit',windowsHide:true});
    if(fallback.error)throw fallback.error;
    if(fallback.status!==0)process.exit(fallback.status??1);
    copyFallback=true;
  }else process.exit(result.status??1);
}

if(platform==='ios')process.exit(0);
if(platform==='android'){
  const apkDirectory=resolve(root,'src-tauri/gen/android/app/build/outputs/apk/universal',preview||personal||beta||betaCloud?'debug':'release');
  if(!existsSync(apkDirectory))throw new Error('Build returned success without the expected APK directory.');
  const candidates=readdirSync(apkDirectory).filter(file=>file.endsWith('.apk'));
  if(candidates.length!==1)throw new Error('Expected exactly one APK; review build output before distribution.');
  const output=resolve(root,'outputs/clients',`android-${channel}`);mkdirSync(output,{recursive:true});
  const installer=resolve(output,betaCloud?'paper-wall-android-beta-cloud.apk':beta?'paper-wall-android-beta.apk':preview?'paper-wall-android-preview.apk':personal?'paper-wall-android-personal.apk':basename(candidates[0]));
  copyFileSync(resolve(apkDirectory,candidates[0]),installer);
  const bytes=readFileSync(installer);
  const report={platform,channel,createdAt:new Date().toISOString(),installer,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),apiOrigin:betaCloud?'https://beta.zhishangwall.cn':beta?'http://127.0.0.1:5190':preview?'http://127.0.0.1:5180':'https://zhishangwall.cn',applicationId:betaCloud?'cn.zhishangwall.paper.beta.cloud':beta?'cn.zhishangwall.paper.beta':personal?'cn.zhishangwall.paper.personal':preview?'cn.zhishangwall.paper.preview':'cn.zhishangwall.paper',abi:'arm64-v8a',copyFallback,signing:preview||personal||beta||betaCloud?'Android debug key':'must verify release signing',publicDistributionApproved:false};
  writeFileSync(resolve(output,'build-report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  process.exit(0);
}
const bundle=resolve(env.CARGO_TARGET_DIR,'release/bundle',platform==='win32'?'nsis':'dmg');
if(!existsSync(bundle))throw new Error('Build returned success without the expected installer directory.');
const extension=platform==='win32'?'.exe':'.dmg';
// A previous release may still be present in the shared Cargo target.
const personalConfig=(personal||beta||betaCloud)&&platform==='win32'?JSON.parse(readFileSync(resolve(root,betaCloud?'src-tauri/tauri.beta-cloud.conf.json':beta?'src-tauri/tauri.beta.conf.json':'src-tauri/tauri.personal.conf.json'),'utf8')):null;
const candidates=readdirSync(bundle).filter(file=>file.endsWith(extension)&&(!personalConfig||file.startsWith(personalConfig.productName+'_'+personalConfig.version+'_')));
if(candidates.length!==1)throw new Error('Expected exactly one installer; review the build output before distributing it.');
const output=resolve(root,'outputs/clients',`${platform==='win32'?'windows':'macos'}-${channel}`);
mkdirSync(output,{recursive:true});
const installer=resolve(output,basename(candidates[0]));copyFileSync(resolve(bundle,candidates[0]),installer);
const bytes=readFileSync(installer),git=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true});
const status=spawnSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8',windowsHide:true});
const report={platform,channel,createdAt:new Date().toISOString(),installer,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),sourceCommit:git.stdout?.trim(),sourceHasUncommittedChanges:!!status.stdout?.trim(),apiOrigin:betaCloud?'https://beta.zhishangwall.cn':beta?'http://127.0.0.1:5190':preview?'http://127.0.0.1:5180':'https://zhishangwall.cn',applicationId:betaCloud?'cn.zhishangwall.paper.beta.cloud':beta?'cn.zhishangwall.paper.beta':personal?'cn.zhishangwall.paper.personal':preview?'cn.zhishangwall.paper.preview':'cn.zhishangwall.paper',signed:false,publicDistributionApproved:false};
writeFileSync(resolve(output,'build-report.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
