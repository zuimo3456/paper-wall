import {useRef,useState} from "react";
import {createRoot} from "react-dom/client";
import {PrivateWall} from "../../accounts-web/app";
import {withoutServerFields,type SavedItem} from "../../lib/wall-model";
import type {OfflineWall} from "../../accounts-web/offline-wall";
import "../../app/globals.css";
import "../../app/paper-motion.css";
import "../../accounts-web/accounts.css";
import "../../accounts-web/account-security.css";
import "../../accounts-web/account-redesign.css";
import "../../app/reliability.css";

const user={id:window.self===window.top?"review-015-final":"review-015-small",name:"本地验收",email:"review@example.invalid",emailVerified:true};
const key="paperwall.local-"+user.id;
const id="65d96b23-b4fc-4b99-99c2-a664e6a52c03";
if(!localStorage.getItem(key)){
  localStorage.setItem(key,JSON.stringify([{id,kind:"paper",title:"周末的海边散步",note:"带一台相机，留一张照片。",zone:"生活",color:"butter",
    createdAt:1,archivedAt:null,x:435,y:78,tilt:1.5,revision:1,updatedAt:1,
    stages:["选一条海岸路线","收好相机和胶卷","出发去看海"].map(text=>({text,id:crypto.randomUUID(),done:false}))}]));
}
const read=():SavedItem[]=>JSON.parse(localStorage.getItem(key)!);
let scenario="",broken=false;
// Dedicated fixture: requests never leave the browser. A second device changes
// the same revision between the client's GET and PUT, triggering a real retry.
async function fixture(path:string,init:RequestInit={}){
  if(path==="/api/auth/get-session")return Response.json({user});
  if(path!=="/api/items")throw Error("Unknown fixture request");
  if(broken)return Response.json({},{status:503});
  const items=read();
  if(init.method!=="PUT")return Response.json({items});
  const {item,revision}=JSON.parse(String(init.body));
  const current=items.find(x=>x.id===item.id);
  if(scenario&&current?.kind==="paper"&&current.id===id){
    if(scenario==="both")current.title="手机记录 · "+(current.revision+1);
    else current.stages[0].done=!current.stages[0].done;
    current.revision++;current.updatedAt=Date.now();scenario="";
    localStorage.setItem(key,JSON.stringify(items));
  }
  if((current?.revision??0)!==revision)return Response.json({},{status:409});
  const saved={...item,revision:revision+1,updatedAt:Date.now()};
  localStorage.setItem(key,JSON.stringify([...items.filter(x=>x.id!==item.id),saved]));
  return Response.json({item:saved});
}
function Review(){
  const client=useRef<OfflineWall|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[down,setDown]=useState(false);
  async function demo(mode:string){
    const source=client.current;if(!source||busy)return;
    setBusy(true);setError("");
    try{
      if(mode==="fail"){broken=!broken;setDown(broken);await source.sync();return;}
      await source.sync();
      const sheet=(await source.snapshot()).find(x=>x.id===id);
      if(sheet?.kind!=="paper"||sheet.archivedAt)throw Error("请先从归档盒恢复示例纸张");
      if(source.status.pending)throw Error("请先核对待同步修改");
      if(source.status.phase!=="ready")throw Error("请先恢复连接");
      const change=mode==="both"?{title:"电脑记录 · "+(sheet.revision+1)}:{x:sheet.x===435?495:435};
      scenario=mode;
      await source.save({...withoutServerFields(sheet),...change},sheet.revision);
      await source.sync();
    }catch(e){setError((e as Error).message);}
    finally{scenario="";setBusy(false);}
  }
  return <div className="account-wall">
    <PrivateWall clientRef={client} user={user} fetcher={fixture} zonesEnabled onUnauthorized={()=>{}} accountControls={
      <div className="account-tools"><span>本地验收</span></div>}/>
    <details className="review-tools">
      <summary>0.1.5　·　本地演练</summary>
      <p>仅操作这台设备的示例数据。请勿填写私人内容。</p>
      <button disabled={busy||down} onClick={()=>demo("merge")}>电脑挪纸 ＋ 手机切换第一步</button>
      <button disabled={busy||down} onClick={()=>demo("both")}>两端同时改标题</button>
      <button disabled={busy} onClick={()=>demo("fail")}>{down?"恢复连接":"模拟同步失败"}</button>
      {error&&<p role="alert">{error}</p>}
    </details>
    <style>{`
    .review-tools{position:fixed;bottom:62px;right:16px;z-index:28;border:1px solid #fff9;border-radius:18px;
     color:#223e70;background:#fafdfff5;font:13px/1.6 system-ui;box-shadow:0 5px 24px #26407220;max-width:265px}
    .account-wall:has([role="dialog"], dialog[open]) .review-tools{display:none}
    .review-tools summary{padding:9px 15px;cursor:pointer;font-weight:600}
    .review-tools p{padding:4px 15px;margin:0;color:#536588}
    .review-tools button{display:block;text-align:left;margin:8px 10px;background:#edf3ff;color:#21489a;border-radius:10px;padding:10px}
    .review-tools button:hover{background:#dce9fc}
    @media(max-width:800px){.review-tools{bottom:100px;right:8px}}
    `}</style>
  </div>;
}
createRoot(document.getElementById("root")!).render(<Review/>);
