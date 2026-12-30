// Preview only the public files, never the project or the whole clients directory.
import {createServer} from "node:http";
import {createReadStream,statSync} from "node:fs";
import {extname,resolve} from "node:path";

const site=resolve("outputs/official-site");
const files=resolve("outputs/clients/paperwall-0.2.3-beta");
const downloads=new Set(["paperwall-0.2.3-beta-android-arm64.apk","paperwall-0.2.3-beta-windows-x64-setup.exe","SHA256SUMS.txt"]);
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript",".css":"text/css",".jpg":"image/jpeg",".woff2":"font/woff2",".svg":"image/svg+xml",".txt":"text/plain",".apk":"application/vnd.android.package-archive",".exe":"application/octet-stream"};
createServer((req,res)=>{
  const path=new URL(req.url,"http://localhost").pathname;
  if (["/personal","/personal/","/index.html"].includes(path)) return res.writeHead(302,{Location:"/"}).end();
  if (path.startsWith("/api/") || path.startsWith("/account/")) return res.writeHead(410).end();
  if (path==="/narrow") return res.writeHead(200,{"Content-Type":"text/html"}).end('<body style="margin:0;background:#242833"><iframe src="/" width="390" height="844" style="border:none"></iframe><iframe src="/" width="320" height="680" style="border:none"></iframe>');
  const download=path.startsWith("/downloads/") && downloads.has(path.slice(11));
  const file=download? resolve(files,path.slice(11)): path==="/"?resolve(site,"index.html"):
    /^\/site\/assets\/[a-zA-Z0-9_.-]+$/.test(path)?resolve(site,path.slice(6)):null;
  const info=file && statSync(file,{throwIfNoEntry:false});
  if(!info?.isFile() || !["GET","HEAD"].includes(req.method)) return res.writeHead(404).end();
  const {size}=info;
  let start=0,end=size-1;
  res.setHeader("Content-Type",mime[extname(file)]||"application/octet-stream");
  if(download)res.setHeader("Content-Disposition","attachment");
  res.setHeader("Accept-Ranges","bytes");
  if(req.headers.range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if(!m||(!m[1]&&!m[2]))return res.writeHead(416).end();
    start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
    if(m[1] && m[2])end=Math.min(end,Number(m[2]));
    if(start>end)return res.writeHead(416,{"Content-Range":"bytes */"+size}).end();
    res.statusCode=206;
    res.setHeader("Content-Range","bytes "+start+"-"+end+"/"+size);
  }
  res.setHeader("Content-Length",end-start+1);
  if(req.method==="HEAD")return res.end();
  const stream=createReadStream(file,{start,end});
  res.on("close",()=>stream.destroy());
  stream.pipe(res);
}).listen(5196,"127.0.0.1",()=>console.log("http://127.0.0.1:5196/"));
