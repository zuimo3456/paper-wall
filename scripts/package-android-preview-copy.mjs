// Windows can deny Tauri's post-compile symlink without denying file copies.
// Invoke only after the CLI has compiled successfully and reported that exact error.
import {spawnSync} from 'node:child_process';
import {readFileSync,copyFileSync,mkdirSync,existsSync,writeFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {root,androidEnvironment} from './native-tools.mjs';
if(process.platform!=='win32'||process.argv[2]!=='--after-verified-symlink-error')throw new Error('This fallback only packages an already compiled Windows Android preview.');
const personal=process.argv.includes('--personal'),beta=process.argv.includes('--beta'),betaCloud=process.argv.includes('--beta-cloud'),channel=betaCloud?'beta-cloud':beta?'beta':personal?'personal':'preview';
const env=androidEnvironment(channel),project=resolve(root,'src-tauri/gen/android');
const gradle=readFileSync(resolve(project,'app/build.gradle.kts'),'utf8');
const identifier=betaCloud?'cn.zhishangwall.paper.beta.cloud':`cn.zhishangwall.paper.${channel}`;
if(!gradle.includes(`applicationId = "${identifier}"`))throw new Error('Android project does not match the selected private channel.');
for(const file of ['tauri.settings.gradle','app/tauri.build.gradle.kts','app/tauri.properties'])if(!existsSync(resolve(project,file)))throw new Error('Tauri code generation is incomplete.');
const library=resolve(env.CARGO_TARGET_DIR,'aarch64-linux-android/debug/libpaper_wall_client_lib.so');
const destination=resolve(project,'app/src/main/jniLibs/arm64-v8a/libpaper_wall_client_lib.so');
const sha256=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
mkdirSync(resolve(destination,'..'),{recursive:true});copyFileSync(library,destination);
const hash=sha256(library);if(sha256(destination)!==hash)throw new Error('Copied native library differs from the compiled library.');
const asciiProject=resolve(env.ANDROID_HOME,'../projects',channel);
if(!/^[\x00-\x7f]+$/.test(asciiProject))throw new Error('Android packaging requires an ASCII-only tool directory on Windows.');
const marker=resolve(asciiProject,`.paper-wall-managed-${channel}`);
if(existsSync(asciiProject)&&!existsSync(marker))throw new Error('Refusing to overwrite an unmanaged Android project directory.');
mkdirSync(asciiProject,{recursive:true});writeFileSync(marker,`Generated Paper Wall private Android ${channel} only.\n`);
function copyGenerated(source,target){
  mkdirSync(target,{recursive:true});
  for(const entry of readdirSync(source,{withFileTypes:true})){
    if(['build','.gradle','.kotlin'].includes(entry.name))continue;
    const from=resolve(source,entry.name),to=resolve(target,entry.name);
    if(entry.isDirectory())copyGenerated(from,to);
    else if(entry.isFile())copyFileSync(from,to);
    else throw new Error(`Unexpected non-file entry in generated Android project: ${entry.name}`);
  }
}
copyGenerated(project,asciiProject);
if(sha256(resolve(asciiProject,'app/src/main/jniLibs/arm64-v8a/libpaper_wall_client_lib.so'))!==hash)throw new Error('Staged native library checksum mismatch.');
console.log('Verified the compiled ARM64 library copy; packaging an equivalent generated project snapshot at an ASCII-only development path.');
// Incremental APK packaging can retain unreferenced native-library bytes after a
// library replacement. Clean only the managed staging project's app output first.
const result=spawnSync('cmd.exe',['/d','/c','gradlew.bat','--console=plain','--no-daemon',...(env.PAPER_ANDROID_BUILD_VERBOSE==='1'?['--info']:[]),':app:clean',':app:assembleUniversalDebug','-PabiList=arm64-v8a','-ParchList=arm64','-PtargetList=aarch64','-x',':app:rustBuildArm64Debug'],{cwd:asciiProject,env,stdio:'inherit',windowsHide:true});
if(result.error)throw result.error;
if(result.status!==0)process.exit(result.status??1);
const apkPath='app/build/outputs/apk/universal/debug';
const apks=readdirSync(resolve(asciiProject,apkPath)).filter(file=>file.endsWith('.apk'));
if(apks.length!==1)throw new Error('Expected one staged preview APK.');
mkdirSync(resolve(project,apkPath),{recursive:true});copyFileSync(resolve(asciiProject,apkPath,apks[0]),resolve(project,apkPath,apks[0]));
writeFileSync(resolve(project,'.paper-wall-copy-build.json'),JSON.stringify({createdAt:new Date().toISOString(),librarySha256:hash,channel,asciiProject,reason:'Windows symlink and non-ASCII path limitations; equivalent verified generated-project copy',skippedTask:'already completed ARM64 Rust compile'},null,2)+'\n');
