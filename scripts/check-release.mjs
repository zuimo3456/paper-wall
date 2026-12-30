import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import assert from "node:assert/strict";

process.chdir(resolve(import.meta.dirname, ".."));
const version=JSON.parse(readFileSync("src-tauri/tauri.beta-cloud.conf.json","utf8")).version;
assert.match(version,/^\d+\.\d+\.\d+$/);
const tracked=execFileSync("git",["ls-files","-z"],{encoding:"utf8"}).split("\0").filter(Boolean);
for(const file of tracked){
  assert(!/(^|\/)(?:outputs|work|data|node_modules|\.env[^/]*|local-secrets\.json|ses-credentials\.json|PROJECT_STATE\.md)(\/|$)|\.(?:pem|key|p12|pfx|jks|keystore|db|sqlite\d*|dump|apk|exe|msi|aab|zip)$/i.test(file), "Private or generated file: "+file);
  const body=readFileSync(file);
  if(!body.includes(0))assert(!/-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----|AKID[\w]{16,}|(?:gh[pousr]_|github_pat_)[\w]{24,}/.test(body.toString()),"Check credentials in "+file);
}
function node(...args){
  execFileSync(process.execPath,args,{stdio:"inherit",env:{...process.env,VITE_PAPER_BETA_VERSION:version}});
}
for(const test of ["offline-wall","reliability","zones","focus","onboarding","wall-glass","wall-studio","paper-folds"]){
  node("scripts/verify-"+test+".mjs");
}
for(const target of ["accounts","official"]){
  node("node_modules/vite/bin/vite.js","build","--config","vite."+target+".config.ts",
    "--outDir",resolve("outputs/check-release",target));
}
const html=readFileSync("outputs/check-release/official/index.html","utf8");
assert(html.includes('href="https://beta.zhishangwall.cn/"')&&!html.includes("/personal"));
assert(html.includes("-windows-x64-setup.exe")&&html.includes("-android-arm64.apk"));
console.log("PASS public files, wall regressions, Beta web and official site");
