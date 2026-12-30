// Promote an already reviewed commit. No deployment, signing or edits to the working tree.
import {execFileSync} from "node:child_process";
import {resolve} from "node:path";
import assert from "node:assert/strict";
process.chdir(resolve(import.meta.dirname,".."));
const [target,tag,confirm,...extra]=process.argv.slice(2);
const beta=target==="beta";
const source=beta?"develop":"beta";
const git=(...args)=>execFileSync("git",args,{encoding:"utf8"}).trim();
const remote=process.env.PAPERWALL_REMOTE||"github";
assert(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(remote),"Invalid Git remote");
const pattern=beta?/^v(\d+\.\d+\.\d+)-beta\.[1-9]\d*$/:/^v(\d+\.\d+\.\d+)$/;
const version=tag?.match(pattern)?.[1];
assert(version && (beta||target==="main") && !extra.length && (!confirm||confirm==="--publish"),
  "Usage: npm run promote -- beta vX.Y.Z-beta.N or main vX.Y.Z [--publish]");
const tip=git("rev-parse","HEAD");
const clean=()=>assert(!git("status","--porcelain"),"Commit or set aside local edits first");
clean();
git("fetch","--no-tags",remote,"refs/heads/"+source+":refs/remotes/"+remote+"/"+source,
    "refs/heads/"+target+":refs/remotes/"+remote+"/"+target);
assert.equal(tip,git("rev-parse",remote+"/"+source),"Check out the exact reviewed "+source+" commit");
const old=git("rev-parse",remote+"/"+target);
assert.notEqual(old,tip,"No new commit to promote");
git("merge-base","--is-ancestor",old,tip);
assert(!git("ls-remote",remote,"refs/tags/"+tag),"Tag already published");
const config=beta?"tauri.beta-cloud.conf.json":"tauri.conf.json";
assert.equal(JSON.parse(git("show","HEAD:src-tauri/"+config)).version,version,"Client version does not match");
if(!beta){
  const candidates=git("ls-remote",remote,"refs/tags/v"+version+"-beta.*");
  assert(candidates.split("\n").some(line=>line.split("\t")[0]===tip),
    "Stable promotion requires an accepted Beta tag on the very same commit");
}
console.log(remote+": "+source+" -> "+target+"  "+old.slice(0,8)+" -> "+tip+"  "+tag);
if(!confirm){
  console.log("Preview only. After manual acceptance, rerun with --publish to update GitHub only.");
}else{
  execFileSync(process.execPath,["scripts/check-release.mjs"],{stdio:"inherit"});
  clean();
  assert.equal(git("rev-parse","HEAD"),tip);
  git("-c","paperwall.promote="+target,"push","--atomic",remote,
    tip+":refs/heads/"+target,tip+":refs/tags/"+tag);
  git("fetch",remote,"refs/tags/"+tag+":refs/tags/"+tag);
  console.log("Published source ref and tag. Deployment remains a separate decision.");
}
