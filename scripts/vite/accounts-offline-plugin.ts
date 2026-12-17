import {createHash} from "node:crypto";
import {readFileSync,readdirSync,writeFileSync} from "node:fs";
import {resolve,relative} from "node:path";
import type {Plugin} from "vite";

export function accountsOfflinePlugin():Plugin{
  let output="";
  return {name:"paper-wall-offline-shell",apply:"build",configResolved(config){output=resolve(config.root,config.build.outDir);},closeBundle(){
    const assets=readdirSync(resolve(output,"assets"),{recursive:true}).filter((file):file is string=>typeof file==="string"&&/\.(js|css|woff2|png|jpg|svg)$/.test(file)).map(file=>"/assets/"+file.replaceAll("\\","/"));
    const shell=["/index.html","/favicon.svg","/icon-192.png","/icon-512.png",...assets];
    const hash=createHash("sha256");for(const asset of shell)hash.update(readFileSync(resolve(output,"."+asset)));
    const version=hash.digest("hex").slice(0,16);
    // Cache the public application shell only. Sessions, API responses, links
    // carrying reset tokens, and personal content never enter the HTTP cache.
    writeFileSync(resolve(output,"sw.js"),`const CACHE="paper-wall-shell-${version}";
const ASSETS=${JSON.stringify(shell)};
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)));
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys
    .filter(key=>key.startsWith("paper-wall-shell-")&&key!==CACHE)
    .map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=="GET"||url.origin!==self.location.origin||
    url.pathname.startsWith("/api/")||url.pathname.startsWith("/__local-mail/"))return;
  if(request.mode==="navigate"){
    event.respondWith(fetch(request).then(response=>{
      if(response.status>=500)throw new Error("Service unavailable");
      return response;
    }).catch(()=>caches.open(CACHE).then(cache=>cache.match("/index.html"))));
    return;
  }
  if(!url.search&&ASSETS.includes(url.pathname)){
    event.respondWith(caches.open(CACHE).then(async cache=>(await cache.match(request))||fetch(request)));
  }
});
`);
    writeFileSync(resolve(output,"manifest.webmanifest"),JSON.stringify({id:"/",name:"纸上paperwall",short_name:"纸上paperwall",description:"把挂心的事，贴在自己的墙上。",lang:"zh-CN",start_url:"/",scope:"/",display:"standalone",background_color:"#deded5",theme_color:"#2955e5",icons:[{src:"/icon-192.png",sizes:"192x192",type:"image/png"},{src:"/icon-512.png",sizes:"512x512",type:"image/png"}]}));
    console.log(`Offline shell ${version}: ${shell.length} public assets (${relative(process.cwd(),output)})`);
  }};
}
