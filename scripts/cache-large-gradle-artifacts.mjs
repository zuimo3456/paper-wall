// Seed slow large JARs from a mainland mirror, checking publisher module hashes.
// Gradle still resolves from official repositories and checks its normal metadata.
import {readdirSync,readFileSync,existsSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {androidEnvironment} from './native-tools.mjs';
const env=androidEnvironment(),cache=resolve(env.GRADLE_USER_HOME,'caches/modules-2/files-2.1');
const staging=resolve(env.ANDROID_HOME,'../artifact-downloads');mkdirSync(staging,{recursive:true});
const digest=(file,algorithm)=>createHash(algorithm).update(readFileSync(file)).digest('hex');
const work=new Map();
if(process.argv.includes('--compilers')||process.argv.includes('--android-tools')){
  const coordinates=[
    ...(process.argv.includes('--compilers')?['kotlin-compiler-embeddable:2.3.21','kotlin-compiler-embeddable:2.2.10','kotlin-reflect:2.3.21','kotlin-reflect:2.2.10','kotlin-reflect:1.6.10'].map(coordinate=>['org.jetbrains.kotlin',...coordinate.split(':')]):[]),
    ...(process.argv.includes('--android-tools')?['com.android.tools.build:bundletool:1.18.3','com.android.tools.analytics-library:protos:32.3.1','com.android.tools:sdklib:32.3.1','com.android.tools:sdk-common:32.3.1'].map(coordinate=>coordinate.split(':')):[])
  ];
  for(const [group,artifact,version] of coordinates){
    const name=`${artifact}-${version}.jar`,base=resolve(cache,group,artifact,version);
    if(existsSync(base)&&readdirSync(base).some(hash=>existsSync(resolve(base,hash,name))))continue;
    const path=`${group.replaceAll('.','/')}/${artifact}/${version}/${name}`;
    let checksum;
    for(const algorithm of ['sha256','sha1']){
      const expected=await new Promise((resolveHash,reject)=>{
        const origin=group.startsWith('com.android.')?'https://dl.google.com/dl/android/maven2':'https://repo.maven.apache.org/maven2';
        const args=['--fail','--location','--silent','--connect-timeout','15','--max-time','45'];if(env.HTTPS_PROXY)args.push('--proxy',env.HTTPS_PROXY);args.push(`${origin}/${path}.${algorithm}`);
        const child=spawn('curl.exe',args,{windowsHide:true});let text='';child.stdout.on('data',data=>{text+=data;});child.on('error',reject);child.on('exit',code=>resolveHash(code===0?text.trim():''));
      });
      if(new RegExp(`^[a-f0-9]{${algorithm==='sha256'?64:40}}$`).test(expected)){checksum={[algorithm]:expected};break;}
    }
    if(!checksum)throw new Error(`Official artifact checksum unavailable: ${name}`);
    work.set(`${group}:${artifact}:${version}:${name}`,{group,artifact,version,name,...checksum,base});
  }
}
for(const group of readdirSync(cache))for(const artifact of readdirSync(resolve(cache,group)))for(const version of readdirSync(resolve(cache,group,artifact))){
  const base=resolve(cache,group,artifact,version);let files=[];
  for(const hash of readdirSync(base))for(const file of readdirSync(resolve(base,hash))){if(!file.endsWith('.module'))continue;try{const metadata=JSON.parse(readFileSync(resolve(base,hash,file),'utf8'));files.push(...metadata.variants.flatMap(variant=>variant.files||[]));}catch{/* Ignore non-module cache entries. */}}
  const hasPreferred=files.some(file=>file.name.endsWith('-gradle813.jar'));
  for(const file of files){
    if(file.size<1024*1024||!file.name.endsWith('.jar')||/-sources\.jar$|-javadoc\.jar$/.test(file.name)||!file.sha256||!file.sha1)continue;
    if(hasPreferred&&file.name===`${artifact}-${version}.jar`)continue;
    if(/-gradle\d+\.jar$/.test(file.name)&&!file.name.endsWith('-gradle813.jar'))continue;
    if(!/^[a-zA-Z0-9._+-]+$/.test(file.name))throw new Error('Unexpected artifact filename.');
    const target=resolve(base,file.sha1,file.name);
    if(existsSync(target)&&digest(target,'sha256')===file.sha256)continue;
    work.set(`${group}:${artifact}:${version}:${file.name}`,{group,artifact,version,...file,target});
  }
}
async function download(item){
  const archive=resolve(staging,(item.sha256||item.sha1)+'.jar');
  const matches=file=>(!item.sha256||digest(file,'sha256')===item.sha256)&&(!item.sha1||digest(file,'sha1')===item.sha1);
  if(!existsSync(archive)||!matches(archive)){
    const repository=/^(com\.android|androidx\.|com\.google\.android)/.test(item.group)?'google':'central';
    const url=`https://maven.aliyun.com/repository/${repository}/${item.group.replaceAll('.','/')}/${item.artifact}/${item.version}/${item.name}`;
    const status=await new Promise((resolveStatus,reject)=>{const child=spawn('curl.exe',['--fail','--location','--silent','--show-error','--ssl-revoke-best-effort','--connect-timeout','15','--max-time','180','--output',archive,url],{stdio:'inherit',windowsHide:true});child.on('error',reject);child.on('exit',resolveStatus);});
    if(status!==0)throw new Error(`Artifact download failed: ${item.name}`);
  }
  if(!matches(archive))throw new Error(`Publisher checksum mismatch: ${item.name}`);
  const target=item.target||resolve(item.base,digest(archive,'sha1'),item.name);
  mkdirSync(resolve(target,'..'),{recursive:true});copyFileSync(archive,target);
  console.log(`Publisher hashes verified and cached: ${item.group}:${item.artifact}:${item.version} / ${item.name}`);
}
const queue=[...work.values()];console.log(`Large artifacts needing cache: ${queue.length}`);
let index=0;await Promise.all(Array.from({length:3},async()=>{while(index<queue.length){await download(queue[index++]);}}));
