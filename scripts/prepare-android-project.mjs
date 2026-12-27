import {cpSync,existsSync,readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {root,androidEnvironment} from './native-tools.mjs';
const preview=process.argv.includes('--preview'),personal=process.argv.includes('--personal'),beta=process.argv.includes('--beta'),betaCloud=process.argv.includes('--beta-cloud');
if([preview,personal,beta,betaCloud].filter(Boolean).length>1)throw new Error('Choose one Android channel.');
const channel=betaCloud?'beta-cloud':beta?'beta':preview?'preview':personal?'personal':'production',env=androidEnvironment(channel);
const project=resolve(root,'src-tauri/gen/android');
const app=readFileSync(resolve(project,'app/build.gradle.kts'),'utf8');
const identifier=betaCloud?'cn.zhishangwall.paper.beta.cloud':beta?'cn.zhishangwall.paper.beta':preview?'cn.zhishangwall.paper.preview':personal?'cn.zhishangwall.paper.personal':'cn.zhishangwall.paper';
if(!app.includes(`applicationId = "${identifier}"`)||!app.includes(`namespace = "${identifier}"`))throw new Error('Generated Android project belongs to another channel. Initialize the correct project before building.');
if(!app.includes('ndkVersion ='))writeFileSync(resolve(project,'app/build.gradle.kts'),app.replace('    compileSdk = 37','    compileSdk = 37\n    ndkVersion = "30.0.16248370"'));
// The private daily-use build uses HTTPS only, even with development signing.
if(personal||beta||betaCloud){
  // Include adaptive launcher layers as well as the legacy bitmap densities.
  cpSync(resolve(root,'src-tauri/icons/android'),resolve(project,'app/src/main/res'),{recursive:true});
  const path=resolve(project,'app/build.gradle.kts'),source=readFileSync(path,'utf8');
  if(personal||betaCloud)writeFileSync(path,source.replaceAll('manifestPlaceholders["usesCleartextTraffic"] = "true"','manifestPlaceholders["usesCleartextTraffic"] = "false"'));
}
const wrapper=resolve(project,'gradle/wrapper/gradle-wrapper.properties');
let properties=readFileSync(wrapper,'utf8');
const url=properties.match(/^distributionUrl=(.+)$/m)?.[1].trim().replaceAll('\\:',':');
if(url!=='https://services.gradle.org/distributions/gradle-9.6.1-bin.zip')throw new Error('Review the new Gradle wrapper version before preparing its cache.');
const tools=resolve(env.ANDROID_HOME,'..'),zip=resolve(tools,'gradle-9.6.1-bin.zip');
const checksum=readFileSync(zip+'.sha256','utf8').trim();
if(!/^[a-f0-9]{64}$/.test(checksum)||createHash('sha256').update(readFileSync(zip)).digest('hex')!==checksum)throw new Error('Gradle distribution does not match its official checksum.');
const previous=properties.match(/^distributionSha256Sum=(.+)$/m)?.[1].trim();
if(previous&&previous!==checksum)throw new Error('Conflicting Gradle distribution checksum.');
if(!previous){properties+=`\ndistributionSha256Sum=${checksum}\n`;writeFileSync(wrapper,properties);}
const key=BigInt('0x'+createHash('md5').update(url).digest('hex')).toString(36);
const cache=resolve(env.GRADLE_USER_HOME,'wrapper/dists/gradle-9.6.1-bin',key);mkdirSync(cache,{recursive:true});
const cached=resolve(cache,'gradle-9.6.1-bin.zip');
if(!existsSync(cached))copyFileSync(zip,cached);
// Resolve common JVM dependencies at their publisher first, avoiding a Google
// repository miss for every Maven Central artifact. Both repositories stay official.
for(const file of ['build.gradle.kts','buildSrc/build.gradle.kts']){
  const path=resolve(project,file),source=readFileSync(path,'utf8');
  writeFileSync(path,source.replace(/google\(\)(\r?\n)(\s*)mavenCentral\(\)/g,'mavenCentral()$1$2google()'));
}
// The included build otherwise resolves all Kotlin artifacts through the plugin
// portal, even when their publisher already provides them on Maven Central.
writeFileSync(resolve(project,'buildSrc/settings.gradle.kts'),'pluginManagement { repositories { mavenCentral(); gradlePluginPortal() } }\n');
const gradleProperties=resolve(project,'gradle.properties');
let settings=readFileSync(gradleProperties,'utf8');
if(!settings.includes('org.gradle.workers.max=')){settings+='\norg.gradle.workers.max=2\n';writeFileSync(gradleProperties,settings);}
console.log(`Android ${channel} project checked; official Gradle archive cached and checksum pinned.`);
