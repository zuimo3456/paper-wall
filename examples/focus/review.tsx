import {createRoot} from "react-dom/client";
import {PrivateWall} from "../../accounts-web/app";
import type {SavedItem,Paper} from "../../lib/wall-model";
import "../../app/globals.css";
import "../../app/paper-motion.css";
import "../../accounts-web/accounts.css";
import "../../accounts-web/account-security.css";
import "../../accounts-web/account-redesign.css";
import "../../app/reliability.css";

// The acceptance wall has its own synthetic account. A fresh rehearsal is
// separate from the user's persistent local preview and never sends requests.
const palette=location.pathname==="/palette";
const profile=palette?"palette":location.pathname==="/check"?"check":window.self===window.top?"local":"small";
const user={id:"focus-017-"+profile,name:"本地验收",email:"review@example.invalid",emailVerified:true};
const key="paperwall.local-"+user.id;
const card=(n:number,title:string,zone:string,x:number,y:number,tilt:number,color:Paper["color"],note:string,steps:string[],done:number)=>({
  id:crypto.randomUUID(),kind:"paper",createdAt:10+n,archivedAt:null,revision:1,updatedAt:10+n,
  title,zone,x,y,tilt,color,note,stages:steps.map((text,i)=>({id:crypto.randomUUID(),text,done:i<done}))
});
if(!localStorage.getItem(key)){
  const items=[
    ...["带相机去修快门","留意周末天气","取回冲洗好的底片"].map((title,i)=>({id:crypto.randomUUID(),kind:"todo",createdAt:1+i,archivedAt:null,revision:1,updatedAt:1+i,title,note:""})),
    card(1,"城市漫游短片","创作",480,135,-1.6,"butter","拍下清晨第一班电车。",["整理分镜和取景清单","拍摄街角与车站","剪出第一版"],1),
    card(2,"摄影小志","创作",846,135,1.2,"linen","从这半年拍的照片里，挑出一组。",["选出十二张照片","排版与打样"],0),
    card(3,"去海边过周末","生活",1282,135,1.4,"sage","沿着海岸线慢慢走。",["订好住处","确认火车时刻","收拾行李"],2)
  ];
  if(palette)items.push(card(4,"晚霞放映会","生活",1648,135,-.9,"rose","在天台看一部老电影。",["挑选影片","邀请朋友","准备投影"],1));
  localStorage.setItem(key,JSON.stringify(items));
}
async function fixture(path:string,init:RequestInit={}){
  if(path==="/api/auth/get-session")return Response.json({user});
  if(path!=="/api/items")throw Error("Unknown fixture request");
  const items:SavedItem[]=JSON.parse(localStorage.getItem(key)!);
  if(init.method!=="PUT")return Response.json({items});
  const {item,revision}=JSON.parse(String(init.body));
  const current=items.find(x=>x.id===item.id);
  if((current?.revision??0)!==revision)return Response.json({},{status:409});
  const saved={...item,revision:revision+1,updatedAt:Date.now()};
  localStorage.setItem(key,JSON.stringify([...items.filter(x=>x.id!==item.id),saved]));
  return Response.json({item:saved});
}
createRoot(document.getElementById("root")!).render(<div className="account-wall">
  <PrivateWall clientRef={{current:null}} user={user} fetcher={fixture} zonesEnabled onUnauthorized={()=>{}} accountControls={
    <div className="account-tools"><span>0.1.7 · 本地验收</span></div>}/>
</div>);
