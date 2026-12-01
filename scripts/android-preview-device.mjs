import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {root,androidEnvironment} from './native-tools.mjs';

const env=androidEnvironment('preview'),adb=resolve(env.ANDROID_HOME,'platform-tools/adb.exe');
if(!existsSync(adb))throw new Error('Android platform-tools are not installed yet.');
function execute(args){const result=spawnSync(adb,args,{env,encoding:'utf8',windowsHide:true});if(result.error||result.status!==0)throw new Error(result.stderr||'ADB command failed');return result.stdout.trim();}
const rows=execute(['devices']).split(/\r?\n/).slice(1).map(row=>row.trim().split(/\s+/)).filter(row=>row[0]);
const ready=rows.filter(row=>row[1]==='device');
if(ready.length!==1){
  console.log(JSON.stringify({readyDevices:ready.length,unauthorizedDevices:rows.filter(row=>row[1]==='unauthorized').length,next:'Connect one Android phone by USB and personally approve debugging if prompted. No phone security settings are changed by this script.'},null,2));
  process.exit(2);
}
const serial=ready[0][0],deviceArgs=['-s',serial];
const model=execute([...deviceArgs,'shell','getprop','ro.product.model']);
const abi=execute([...deviceArgs,'shell','getprop','ro.product.cpu.abilist']);
if(!abi.split(',').includes('arm64-v8a'))throw new Error('This acceptance APK targets ARM64; prepare a matching build for this phone.');
if(process.argv.includes('--disconnect')){
  execute([...deviceArgs,'reverse','--remove','tcp:5180']);
  console.log('Local test-service bridge removed; the phone can now test offline edits. No phone network settings changed.');
}
if(process.argv.includes('--reconnect')){
  execute([...deviceArgs,'reverse','tcp:5180','tcp:5180']);
  console.log('Local test-service bridge restored. Pending edits should sync automatically.');
}
if(process.argv.includes('--install')){
  const apk=resolve(root,'outputs/clients/android-preview/paper-wall-android-preview.apk');
  const report=JSON.parse(readFileSync(resolve(root,'outputs/clients/android-preview/build-report.json'),'utf8'));
  const hash=createHash('sha256').update(readFileSync(apk)).digest('hex');
  if(report.channel!=='preview'||hash!==report.sha256)throw new Error('APK does not match the preview build report.');
  const verification=JSON.parse(readFileSync(resolve(root,'outputs/clients/android-preview/verification-report.json'),'utf8').replace(/^\uFEFF/,''));
  if(verification.apkSha256!==hash||!verification.signatureVerified||verification.packageId!=='cn.zhishangwall.paper.preview')throw new Error('Complete APK verification before installation.');
  const response=await fetch('http://127.0.0.1:5180/api/runtime');
  if(!response.ok||(await response.json()).stage!=='local-preview')throw new Error('The local acceptance service is not ready; refusing to bridge another environment.');
  execute([...deviceArgs,'reverse','tcp:5180','tcp:5180']);
  console.log(execute([...deviceArgs,'install','-r',apk]));
  console.log('Preview installed. Open 纸上安卓验收 on the phone. USB bridge only connects the phone to this local test service.');
}
console.log(JSON.stringify({model,abi,connected:true,previewOrigin:'http://127.0.0.1:5180',productionModified:false},null,2));
