import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {ArrowRight,Check,CircleHelp,Copy,History,MessageSquare,BookOpen,X,Archive,ArrowLeft,Plus} from "lucide-react";
import type {OfflineWall,SyncState} from "./offline-wall";
import {backUpWall,listBackups,guideSeen,finishGuide,type WallBackup} from "./offline-store";
import {feedbackText,recoveryCopy} from "./support";
import {apiFetch,nativeClient,saveNativeExport} from "./transport";
import "./support-panel.css";

type Props={beta?:boolean;identity?:{name:string;email:string};source:OfflineWall;status:SyncState;create:()=>void};
export default function Support({source,status,create,beta,identity}:Props){
  const [open,setOpen]=useState(false),[backupError,warn]=useState("");
  const seen=useRef(false),day=useRef("");
  const id=source.accountId;
  useEffect(()=>{
    if(!status.lastSync||status.phase!=="ready"||status.pending||status.conflicts.length)return;
    let stale=false;
    async function check(){
      const today=new Date().toDateString();
      if(day.current===today&&seen.current)return;
      const items=await source.snapshot();
      if(stale)return;
      if(items.some(item=>item.kind!=="layout")){
        seen.current=true;
        if(day.current!==today){
          day.current=today;
          try{await backUpWall(id);warn("");}
          catch{warn("自动备份未完成，请检查本机空间或手动备份。");}
        }
      }else if(!seen.current&&!(await guideSeen(id))&&!stale){
        seen.current=true;
        if(!document.querySelector('dialog[open],[role="dialog"],input:focus,textarea:focus'))setOpen(true);
      }
    }
    void check().catch(()=>{});
    return()=>{stale=true;};
  },[source,id,status]);
  function close(){setOpen(false);seen.current=true;void finishGuide(id).catch(()=>{});}
  return <>
    <button className="pw-help" data-warning={!!backupError} aria-label="纸墙指南与帮助" aria-haspopup="dialog" title={backupError||"纸墙指南、备份与反馈"} onClick={()=>{seen.current=true;setOpen(true);}}><CircleHelp size={19}/></button>
    {open&&createPortal(<Panel beta={beta} identity={identity} backupError={backupError} clearError={()=>warn("")} close={close} source={source} status={status} create={()=>{close();create();}}/>,document.body)}
  </>;
}

const tabs=[["指南",BookOpen],["备份",History],["反馈",MessageSquare]] as const;
type BackupNotice={backupError:string;clearError:()=>void};
function Panel({beta,identity,close,source,status,create,backupError,clearError}:Props&{close:()=>void}&BackupNotice){
  const ref=useRef<HTMLDialogElement>(null);
  const [tab,setTab]=useState(backupError?1:0),[busy,setBusy]=useState(false);
  useEffect(()=>{const el=ref.current!;el.showModal();return()=>el.close();},[]);
  return <dialog className="pw-support" aria-label="纸墙指南与帮助" ref={ref}
    onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <header><nav>{tabs.map(([title,Icon],i)=><button key={title} aria-pressed={tab===i} disabled={busy} onClick={()=>setTab(i)}><Icon size={16}/>{title}</button>)}</nav>
    <button aria-label="关闭帮助" disabled={busy} onClick={close}><X size={19}/></button></header>
    <div hidden={tab!==0}><Guide create={create} close={close}/></div>
    {tab===1&&<Recovery backupError={backupError} clearError={clearError} source={source} busy={busy} setBusy={setBusy}/>}
    <div hidden={tab!==2}><Report beta={beta} status={status} accountId={source.accountId} identity={identity}/></div>
  </dialog>;
}

const tasks=["定一条散步路线","拍三张街景","挑出最喜欢的一张"];
function Guide({create,close}:{create:()=>void;close:()=>void}){
  const [done,setDone]=useState([true,false,false]);
  const n=done.filter(Boolean).length;
  return <>
    <div className="pw-scene">
      <div className="pw-sample">
        <small>PLAN　01 <span>{n} / 3</span></small>
        <strong>周末摄影散步</strong>
        {tasks.map((text,i)=><button key={text} aria-pressed={done[i]} onClick={()=>setDone(done.map((v,j)=>j===i?!v:v))}>
          <i>{done[i]&&<Check size={13} strokeWidth={3}/>}</i>{text}
        </button>)}
        <div className="pw-progress"><div style={{width:n/3*100+"%"}}/></div>
      </div>
      <span className="pw-caption" role="status">{n===3?"全部完成 · 实际计划可归档":"点一点试试 · 示例不保存"}</span>
    </div>
    <section><h2>从一张纸开始</h2>
      <p>把计划拆成几步，做完一步就勾掉一步。临时想到的小事，先写进「近期事项」。</p>
      <div className="pw-hints"><div><b>目录</b> 搜索或快速记录 <kbd>Ctrl K</kbd></div><div><b>此刻</b> 只看选中的 1–3 张计划</div></div>
      <footer><button onClick={close}>先看看纸墙</button><button className="pw-action" onClick={create}>贴一张纸 <ArrowRight size={17}/></button></footer>
    </section>
  </>;
}

function Recovery({source,busy,setBusy,backupError,clearError}:BackupNotice&{source:OfflineWall;busy:boolean;setBusy:(busy:boolean)=>void}){
  const [history,setHistory]=useState<WallBackup[]>(),[current,select]=useState<WallBackup>(),[index,pick]=useState<number>();
  const [message,say]=useState("");
  const item=index===undefined?undefined:current?.items[index];
  useEffect(()=>{
    let stale=false;
    void listBackups(source.accountId).then(h=>{if(!stale)setHistory(h);}).catch(()=>{if(!stale){setHistory([]);say("本机备份读取失败。");}});
    return()=>{stale=true;};
  },[source]);
  async function run(){
    if(busy)return;
    setBusy(true);say("");
    try{
      if(item){
        await source.save(recoveryCopy(item),0);
        pick(undefined);select(undefined);say("已把恢复副本放入归档盒，可从那里移回纸墙。");
      }else{
        setHistory(await backUpWall(source.accountId,true));clearError();say("已备份到这台设备。");
      }
    }catch(e){say(!item&&e instanceof Error?e.message:"未能保存恢复副本，请检查本机空间后重试。");}
    finally{setBusy(false);}
  }
  return <section>
    {current?<button disabled={busy} onClick={()=>{if(!item)select(undefined);pick(undefined);say("");}}><ArrowLeft size={15}/> 返回</button>:null}
    <h2>{item?"恢复一份副本":current?"选择要恢复的内容":"本机备份"}</h2>
    <p>{item?"副本会同步到当前账号的归档盒。原有内容和位置保持不变。":current?"包括归档中的纸张与待办。点击一项查看详情。":"每天首次同步完成后自动备份非空纸墙，保留最近 7 份。仅保存在当前设备，清除本机数据会一并清除。"} </p>
    <div className="pw-list">
      {item?<article><strong>{item.title}</strong>{item.kind!=="layout"&&<p>{item.note}</p>}{item.kind==="paper"&&item.stages.map(s=><div key={s.id}>{s.done?"✓":"○"}　{s.text}</div>)}</article>
      :current?current.items.map((it,i)=><button disabled={busy} key={it.id} onClick={()=>{pick(i);say("");}}><span>{it.title}</span><small>{it.archivedAt!==null?"已归档":it.kind==="todo"?"待办":"计划"}</small><ArrowRight size={15}/></button>)
      :!history?<p>正在读取备份…</p>:history.length?history.map((h,i)=><button disabled={busy} key={i} onClick={()=>{select(h);say("");}}><span>{new Date(h.at).toLocaleString("zh-CN",{hour12:false})}</span><small>{h.items.length} 项</small><ArrowRight size={15}/></button>):<p>还没有可查看的备份。</p>}
    </div>
    {backupError&&<p role="alert">{backupError}</p>}
    <p role="status">{message}</p>
    {(!current||item)&&<footer><button disabled={busy} className="pw-action" onClick={()=>void run()}>{item?<Archive size={16}/>:<Plus size={16}/>}{busy?"正在保存…":item?"恢复到归档盒":"立即备份"}</button></footer>}
  </section>;
}

function Report({status,beta,accountId,identity}:{status:SyncState;beta?:boolean;accountId:string;identity?:{name:string;email:string}}){
  const [category,change]=useState("使用建议"),[body,write]=useState(""),[diagnostics,include]=useState(false),[message,say]=useState("");
  const report=feedbackText(category,body,nativeClient,diagnostics?status:undefined,beta);
  const preview=useRef<HTMLTextAreaElement>(null);
  const [busy,setBusy]=useState(false);const requestId=useRef<{content:string;id:string;at:string}|null>(null),submitting=useRef(false);
  function entry(){const content=JSON.stringify([category,body.trim()]);if(requestId.current?.content!==content)requestId.current={content,id:crypto.randomUUID(),at:new Date().toISOString()};return requestId.current;}
  async function submit(){
    if(!beta||!body.trim()||submitting.current)return;submitting.current=true;setBusy(true);say("");
    try{const item=entry();const r=await apiFetch("/api/beta/feedback",{method:"POST",headers:{"Content-Type":"application/json","X-Paper-Account-Id":accountId},body:JSON.stringify({id:item.id,category,body:body.trim()}),signal:AbortSignal.timeout(12000)});const data=await r.json() as {ok?:boolean;error?:string};
      if(!r.ok||!data.ok){say(data.error||"暂时无法提交，请重试。");return;}say("已提交给本服务所有者。谢谢你的反馈！");write("");requestId.current=null;
    }catch{say("无法确认反馈是否送达，请重试。同一编号不会重复保存。");}finally{submitting.current=false;setBusy(false);}
  }
  async function exportFile(){
    if(!identity||!body.trim()||submitting.current)return;submitting.current=true;setBusy(true);say("");
    try{const item=entry(),contents=JSON.stringify({format:"paperwall-beta-feedback-v1",id:item.id,name:identity.name,email:identity.email,category,body:body.trim(),createdAt:item.at},null,2);
      if(nativeClient){say(await saveNativeExport(contents)?"反馈文件已保存，请手动发给管理员。":"已取消保存。");return;}
      const url=URL.createObjectURL(new Blob([contents],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="paperwall-feedback-"+item.id+".json";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);say("已发起下载，请把反馈文件手动发给管理员。");
    }catch{say("反馈文件未能保存，请重试。");}finally{submitting.current=false;setBusy(false);}
  }
  async function copy(){
    try{await navigator.clipboard.writeText(report);say("已复制。由你决定是否分享。");}
    catch{preview.current?.select();say("请手动复制选中的报告。");}
  }
  return <section onChange={()=>say("")}><h2>反馈与故障报告</h2>
    <p>{beta?"主动提交后，本服务所有者可看到你的账号名称、注册邮箱和填写的反馈（邮箱不代表身份已验证）。不会附带纸墙内容或诊断信息。独立体验包可导出文件后手动交给管理员。":"只生成本机报告，不会自动发送。"}请勿填写密码或私人计划。</p>
    <nav>{["使用建议","操作异常","同步问题"].map(t=><button key={t} aria-pressed={category===t} onClick={()=>{change(t);say("");}}>{t}</button>)}</nav>
    <textarea aria-label="反馈内容" value={body} onChange={e=>write(e.target.value)} maxLength={1200} placeholder="你做了什么？发生了什么？你希望怎样改进？"/>
    <label><input type="checkbox" checked={diagnostics} onChange={e=>include(e.target.checked)}/>附上版本、平台和同步概况</label>
    <small>报告预览</small><textarea ref={preview} aria-label="报告预览" readOnly value={report}/>
    <footer className="pw-feedback-actions"><span role="status">{message}</span><button disabled={!body.trim()||busy} onClick={()=>void copy()}><Copy size={15}/>复制报告</button>{beta&&identity&&<button disabled={!body.trim()||busy} onClick={()=>void exportFile()}>导出反馈文件</button>}{beta&&<button className="pw-action" disabled={!body.trim()||busy} onClick={()=>void submit()}><MessageSquare size={15}/>{busy?"处理中…":"提交反馈"}</button>}</footer>
  </section>;
}
