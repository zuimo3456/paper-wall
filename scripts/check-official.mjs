// Check complete installer bytes locally. Remote smoke test uses small ranges only.
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {readFileSync, readdirSync, openSync, readSync, closeSync, statSync} from "node:fs";
const live=process.argv.includes("--live");
const base=live?"https://zhishangwall.cn":"http://127.0.0.1:5196";
const dir="outputs/clients/paperwall-0.2.3-beta/";
const sha=v=>createHash("sha256").update(v).digest("hex");
async function get(path,options={},expected=200){
  const r=await fetch(base+path,{redirect:"manual",signal:AbortSignal.timeout(20000),...options});
  assert.equal(r.status,expected,path);
  return r;
}
const html=await (await get("/")).text();
assert.equal(html,readFileSync("outputs/official-site/index.html","utf8"));
assert(html.includes('href="https://beta.zhishangwall.cn/"')&&!html.includes('/personal')&&!html.includes("个人版入口"));
for(const path of ["/personal","/personal/","/index.html"]){
  const response=await get(path,{},302);
  assert.equal(new URL(response.headers.get("location"),base).href,base+"/");
}
await get("/api/runtime",{},410);
for(const name of readdirSync("outputs/official-site/assets")){
  const asset="/site/assets/"+name;
  const data=await (await get(asset)).arrayBuffer();
  if(name.endsWith(".js"))assert(!Buffer.from(data).includes("/personal"));
  assert.equal(sha(Buffer.from(data)),sha(readFileSync("outputs/official-site/assets/"+name)));
}
const sums=await (await get("/downloads/SHA256SUMS.txt")).text();
assert.equal(sums.trim(),readFileSync(dir+"SHA256SUMS.txt","utf8").trim());
const entries=sums.trim().split(/\r?\n/);
assert.equal(entries.length,2);
for(const line of entries){
  const [hash,name]=line.split(/\s+/);
  assert.match(name,/^paperwall-0\.2\.3-beta-(windows-x64-setup\.exe|android-arm64\.apk)$/);
  const url="/downloads/"+name,size=statSync(dir+name).size;
  assert(html.includes('href="'+url+'"'));
  const headers=(await get(url,{method:"HEAD"})).headers;
  assert.equal(Number(headers.get("content-length")),size);
  assert.match(headers.get("content-disposition"),/^attachment/);
  const fd=openSync(dir+name,"r");
  for(const start of [0,size-128]){
    const r=await get(url,{headers:{Range:"bytes="+start+"-"+(start+127)}},206);
    assert.equal(r.headers.get("content-range"),"bytes "+start+"-"+(start+127)+"/"+size);
    const bytes=Buffer.alloc(128);
    readSync(fd,bytes,0,128,start);
    assert(bytes.equals(Buffer.from(await r.arrayBuffer())));
  }
  closeSync(fd);
  if(!live)assert.equal(sha(Buffer.from(await (await get(url)).arrayBuffer())),hash);
  console.log("OK",name,size);
}
await get("/downloads/unlisted.apk",{},404);
await get("/site/assets/unknown.js",{},404);
if(live){
  const beta=await (await fetch("https://beta.zhishangwall.cn/api/runtime")).json();
  assert.equal(beta.stage,"beta-community");
  assert.equal(beta.beta.limit,50);
}
console.log("OK",base);
