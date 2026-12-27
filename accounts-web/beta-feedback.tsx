import {useCallback,useEffect,useRef,useState} from "react";
import {ArrowLeft,MessageSquare,RefreshCw,ShieldCheck,Upload} from "lucide-react";
import {PaperwallBrand} from "../app/paperwall-brand";
import {apiFetch} from "./transport";
import {z} from "zod";
import "./beta-admin.css";

type Feedback={id:string;name:string;email:string;category:string;body:string;createdAt:string;receivedAt:string;emailVerified:boolean;source:"local"|"imported"};
type Inbox={id:string;page:number;total:number;pageSize:number;feedback:Feedback[]};
const format=z.object({format:z.literal("paperwall-beta-feedback-v1"),id:z.string().uuid(),name:z.string().trim().min(1).max(120),email:z.string().trim().email().max(254),category:z.enum(["使用建议","操作异常","同步问题"]),body:z.string().trim().min(1).max(1200),createdAt:z.string().datetime({offset:true})}).strict();
type FeedbackFile=z.infer<typeof format>;
const date=(s:string)=>new Date(s).toLocaleString("zh-CN",{hour12:false});

export function FeedbackInbox({userId,onBack}:{userId:string;onBack?:()=>void}){
  const [data,setData]=useState<Inbox|null>(null),[busy,setBusy]=useState(false),[error,report]=useState(""),[notice,say]=useState("");
  const [page,setPage]=useState(1),[preview,select]=useState<FeedbackFile|null>(null),[importing,setImporting]=useState(false);
  const file=useRef<HTMLInputElement>(null),serial=useRef(0),submitting=useRef(false);
  const load=useCallback(async()=>{
    const n=++serial.current;setBusy(true);report("");
    try{const r=await apiFetch(`/api/beta/feedback/inbox?page=${page}`,{cache:"no-store",headers:{"X-Paper-Account-Id":userId},signal:AbortSignal.timeout(10000)});
      const reply=await r.json() as Inbox&{error?:string};if(n!==serial.current)return;
      if(!r.ok||reply.id!==userId){setData(null);select(null);report(reply.error||"登录账号已变化，请重新打开。");return;}
      setData(reply);
    }catch{if(n===serial.current){setData(null);select(null);report("无法读取反馈，请检查服务后刷新。");}}
    finally{if(n===serial.current)setBusy(false);}
  },[userId,page]);
  useEffect(()=>{
    const t=window.setTimeout(()=>void load(),0);
    const invalidate=()=>{serial.current++;};
    const hide=()=>{invalidate();setData(null);select(null);setBusy(false);};
    const visible=()=>{if(document.hidden)hide();else void load();};
    const offline=()=>{hide();report("当前离线，联网后请刷新。");};
    document.addEventListener("visibilitychange",visible);window.addEventListener("offline",offline);
    return()=>{clearTimeout(t);invalidate();document.removeEventListener("visibilitychange",visible);window.removeEventListener("offline",offline);};
  },[load]);
  async function read(f:File|undefined){
    say("");report("");select(null);if(!f)return;
    if(f.size>12000){report("文件过大，请选择体验包导出的反馈 JSON 文件。");return;}
    try{const parsed=format.safeParse(JSON.parse(await f.text()));if(!parsed.success)throw Error("invalid");select(parsed.data);}
    catch{report("无法识别反馈文件，未导入任何数据。");}
  }
  async function accept(){
    if(!preview||submitting.current||!data)return;
    submitting.current=true;setImporting(true);report("");say("");
    try{const r=await apiFetch("/api/beta/feedback/import",{method:"POST",headers:{"Content-Type":"application/json","X-Paper-Account-Id":userId},body:JSON.stringify(preview),signal:AbortSignal.timeout(12000)});
      const reply=await r.json() as {ok?:boolean;error?:string};if(!r.ok||!reply.ok){report(reply.error||"导入失败，请重试。");return;}
      select(null);say("反馈已导入，身份标为独立体验包自报（未验证）。");if(page===1)void load();else setPage(1);
    }catch{report("无法确认导入结果，请刷新后核对，重复编号不会保存两次。");}
    finally{submitting.current=false;setImporting(false);}
  }
  return <main className="ba"><header className="ba-nav"><div><span className="ba-logo" aria-label="paperwall"><PaperwallBrand/></span><span className="ba-beta">Beta</span>
    {onBack?<button className="ba-back" onClick={onBack}><ArrowLeft size={16}/>返回用户管理</button>:<a href="/admin"><ArrowLeft size={16}/>返回用户管理</a>}</div></header>
    <div className="ba-body"><div className="ba-title"><h1>内测反馈</h1>{data&&<span><ShieldCheck size={16}/>仅所有者可见</span>}<button aria-label="刷新反馈" disabled={busy||importing} onClick={()=>void load()}><RefreshCw size={17}/></button></div>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{!data&&busy&&<p role="status">正在核对权限…</p>}
    {data&&<><section className="ba-capacity bf-summary"><div><span>反馈总数</span><strong>{data.total}</strong><p>记录用户主动提交的建议、操作异常和同步问题。不含纸墙正文或自动诊断。</p></div>
      <input hidden ref={file} type="file" accept="application/json,.json" onChange={e=>{void read(e.target.files?.[0]);e.target.value="";}}/><button disabled={importing||busy} onClick={()=>file.current?.click()}><Upload size={16}/>导入反馈文件</button></section>
      {preview&&<section className="ba-list bf-import"><h2>导入前核对</h2><p>独立体验包自报身份（未验证），文件由用户自行分享。</p><b>{preview.name} · {preview.email}</b><p>{preview.category} · {date(preview.createdAt)}</p><div className="bf-body">{preview.body}</div><div className="bf-controls"><button disabled={importing} onClick={()=>select(null)}>取消</button><button disabled={importing} onClick={()=>void accept()}>{importing?"正在导入…":"确认导入"}</button></div></section>}
      <section className="ba-list bf-list" aria-label="反馈列表">{data.feedback.length?data.feedback.map(f=><article className="bf-card" key={f.source+f.id+f.email}><header><div><strong>{f.name}</strong><small>{f.email}</small></div><span className="bf-source">{f.source==="local"?(f.emailVerified?"本服务账号 · 邮箱已验证":"本服务账号 · 邮箱未验证"):"独立体验包自报 · 未验证"}</span></header><div className="bf-meta"><span>{f.category}</span><time>{date(f.createdAt)}{f.source==="imported"?"（文件自报）":""}</time>{f.source==="imported"&&<small>导入：{date(f.receivedAt)}</small>}</div><p className="bf-body">{f.body}</p></article>):<div className="bf-empty"><MessageSquare size={27}/><h2>还没有收到内测反馈</h2><p>用户主动提交或你导入体验包反馈文件后，会显示在这里。</p></div>}</section>
      <div className="bf-controls"><button disabled={page<=1||busy} onClick={()=>setPage(p=>p-1)}>上一页</button><span>第 {data.page} / {Math.max(1,Math.ceil(data.total/data.pageSize))} 页</span><button disabled={data.page*data.pageSize>=data.total||busy} onClick={()=>setPage(p=>p+1)}>下一页</button></div></>}
    </div></main>;
}
