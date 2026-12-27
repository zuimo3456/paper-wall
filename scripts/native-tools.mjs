import {existsSync,readFileSync} from 'node:fs';
import {resolve,delimiter} from 'node:path';
import {spawnSync} from 'node:child_process';

export const root=resolve(import.meta.dirname,'..');
export function nativeEnvironment(channel='preview'){
  const tools=resolve(process.env.LOCALAPPDATA||process.env.HOME||root,'PaperWall','development-tools');
  const cargoHome=process.env.CARGO_HOME||(existsSync(resolve(tools,'cargo','bin'))?resolve(tools,'cargo'):undefined);
  const environment={...process.env,
    ...(cargoHome?{CARGO_HOME:cargoHome,RUSTUP_HOME:process.env.RUSTUP_HOME||resolve(tools,'rustup')}:{}),
    PATH:[...(cargoHome?[resolve(cargoHome,'bin')]:[]),process.env.PATH||''].join(delimiter),
    CARGO_TARGET_DIR:resolve(tools,'builds',channel==='beta-cloud'?'beta':channel),
  };
  // Cargo/Rustup do not automatically honor Windows' already-configured local
  // proxy. Reuse it for this build process only; never change system settings.
  if(process.platform==='win32'&&!environment.HTTPS_PROXY&&!environment.https_proxy){
    const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"[System.Net.WebRequest]::GetSystemWebProxy().GetProxy([uri]'https://index.crates.io/').AbsoluteUri"],{encoding:'utf8',windowsHide:true,timeout:5000});
    if(result.status===0){try{const proxy=new URL(result.stdout.trim());if(['127.0.0.1','localhost'].includes(proxy.hostname)&&['http:','https:'].includes(proxy.protocol)){environment.HTTPS_PROXY=proxy.href;environment.HTTP_PROXY=proxy.href;}}catch{/* No usable configured proxy. */}}
  }
  return environment;
}
export function requireRust(env){
  const result=spawnSync('rustc',['--version'],{env,encoding:'utf8',windowsHide:true});
  if(result.error||result.status!==0)throw new Error('Rust is not ready. Install the official Rust toolchain before building the native client.');
  return result.stdout.trim();
}

export function androidEnvironment(channel='preview'){
  const environment=nativeEnvironment(channel);
  const androidTools=resolve(process.env.LOCALAPPDATA||root,'PaperWall','development-tools','android');
  const configurationFile=resolve(androidTools,'tools.json');
  if(!existsSync(configurationFile))throw new Error('Prepare the licensed Android toolchain first (scripts/prepare-android-tools.ps1).');
  const configuration=JSON.parse(readFileSync(configurationFile,'utf8').replace(/^\uFEFF/,''));
  if(!configuration.androidSdkLicenseConfirmed)throw new Error('Android SDK license has not been confirmed.');
  const ndkHome=configuration.ndkHome;
  let javaOptions=environment.JAVA_TOOL_OPTIONS||'';
  try{
    const proxy=new URL(environment.HTTPS_PROXY||environment.https_proxy||'');
    if(['http:','https:'].includes(proxy.protocol)&&!proxy.username&&!proxy.password&&!javaOptions.includes('-Dhttps.proxyHost=')){
      const port=proxy.port||(proxy.protocol==='https:'?'443':'80');
      javaOptions+=` -Dhttps.proxyHost=${proxy.hostname} -Dhttps.proxyPort=${port} -Dhttp.proxyHost=${proxy.hostname} -Dhttp.proxyPort=${port} -Dhttp.nonProxyHosts=localhost|127.*|repo.maven.apache.org`;
    }
  }catch{/* Direct downloads when the build process has no configured proxy. */}
  return {...environment,JAVA_HOME:configuration.javaHome,ANDROID_HOME:configuration.sdkRoot,ANDROID_SDK_ROOT:configuration.sdkRoot,
    ...(ndkHome?{NDK_HOME:ndkHome,ANDROID_NDK_HOME:ndkHome}:{}),
    ...(javaOptions.trim()?{JAVA_TOOL_OPTIONS:javaOptions.trim()}:{}),
    CARGO_BUILD_JOBS:environment.CARGO_BUILD_JOBS||'4',
    GRADLE_USER_HOME:resolve(androidTools,'gradle-cache'),
    PATH:[resolve(configuration.javaHome,'bin'),resolve(configuration.sdkRoot,'platform-tools'),environment.PATH].join(delimiter)};
}
