import {useCallback,useEffect,useRef,useState} from "react";
import {ArrowLeft,ArrowUpRight,ChevronRight,History,LogOut,MessageSquare,Pause,Play,RefreshCw,Search,ShieldCheck,X} from "lucide-react";
import {PaperwallBrand} from "../app/paperwall-brand";
import "./beta-admin.css";
import {apiFetch} from "./transport";

type Rights={registration:boolean;sessions:boolean};
type Member=Rights&{id:string;name:string;email:string;createdAt:string;verified:boolean;role:"owner"|"admin"|"member";devices:number;reservedUntil:string|null};
type Directory={id:string;revision:number;paused:boolean;privateOnly?:boolean;limit:number;users:Member[];
  events:{seq:string;actor:string|null;subject:string|null;createdAt:string;action:string}[]};
type Command={type:"registration";paused:boolean}|{type:"logout";target:string}|{type:"permissions";target:string;rights:Rights|null};
const roles={owner:"所有者",admin:"管理员",member:"成员"};
const format=new Intl.DateTimeFormat("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
const date=(input:string)=>format.format(new Date(input));
const state=(u:Member)=>u.verified?"邮箱已验证":"邮箱未验证";
const options=["全部状态","邮箱已验证","邮箱未验证","管理团队"];

export function AdminEntry({userId,onNavigate,onOwner}:{onOwner:(owner:boolean)=>void;userId:string;onNavigate?:(page:"admin"|"feedback")=>void}){
  const [owner,setOwner]=useState<boolean|null>(null);
  useEffect(()=>{
    const ctrl=new AbortController();
    apiFetch("/api/beta/access",{cache:"no-store",signal:ctrl.signal}).then(async r=>{
      if(!r.ok)return;
      const data=await r.json() as {id:string;allowed:boolean;owner:boolean};
      if(data.id===userId){onOwner(data.owner);if(data.allowed)setOwner(data.owner);}
    }).catch(()=>{});
    return ()=>ctrl.abort();
  },[userId,onOwner]);
  if(owner===null)return null;
  if(onNavigate)return <><button className="ba-entry" onClick={()=>onNavigate("admin")}><ShieldCheck size={19}/>用户管理 <small>{owner?"所有者":"管理员"}</small><ArrowUpRight size={17}/></button>{owner&&<button className="ba-entry" onClick={()=>onNavigate("feedback")}><MessageSquare size={19}/>内测反馈 <small>仅所有者</small><ArrowUpRight size={17}/></button>}</>;
  return <><a href="/admin" target="_blank" rel="noopener noreferrer" className="ba-entry">
    <ShieldCheck size={19}/>用户管理 <small>{owner?"所有者":"管理员"}</small><ArrowUpRight size={17}/></a>{owner&&<a className="ba-entry" href="/admin/feedback" target="_blank" rel="noopener noreferrer"><MessageSquare size={19}/>内测反馈 <small>仅所有者</small><ArrowUpRight size={17}/></a>}</>;
}

function Editor({data,me,target,close,reload}:{data:Directory;me:Member;target:Member|null;close:()=>void;reload:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  const [busy,lock]=useState(false),[error,report]=useState("");
  const [grant,setGrant]=useState(target?.role==="admin");
  const [registration,setRegistration]=useState(!!target?.registration),[sessions,setSessions]=useState(!!target?.sessions);
  const [logout,confirmLogout]=useState(false);
  useEffect(()=>{const dialog=ref.current!;dialog.showModal();return ()=>dialog.close();},[]);
  const owner=me.role==="owner";
  const canEdit=owner&&!!target?.verified&&target.role!=="owner";
  const canLogout=target&&target.id!==me.id&&target.devices>0&&(owner||(me.sessions&&target.role==="member"));
  const changed=target&&(grant!==(target.role==="admin")||(grant&&(registration!==target.registration||sessions!==target.sessions)));
  async function save(command:Command){
    if(busy)return;
    lock(true);report("");
    try{
      const res=await apiFetch("/api/beta/admin",{method:"POST",headers:{"Content-Type":"application/json","X-Paper-Account-Id":me.id},
        body:JSON.stringify({...command,revision:data.revision}),signal:AbortSignal.timeout(12000)});
      const reply=await res.json() as {error?:string};
      if(!res.ok){report(reply.error||"操作失败，请刷新后重试");return;}
      reload();
    }catch{report("无法确认结果，请刷新名单核对。");}finally{lock(false);}
  }
  return <dialog ref={ref} aria-labelledby="ba-title" className="ba-dialog" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <header><h2 id="ba-title">{!target?(data.paused?"恢复新用户注册？":"暂停新用户注册？"):logout?"结束全部登录会话？":"成员详情"}</h2>
      <button disabled={busy} aria-label="关闭" onClick={close}><X size={19}/></button></header>
    {!target?<><p>{data.paused?"有剩余名额时，任何邮箱都可以注册。":"暂停后不再接受新账号。已有账号仍可登录。"}</p>
      <footer><button disabled={busy} onClick={close}>取消</button><button className="ba-main" disabled={busy} onClick={()=>void save({type:"registration",paused:!data.paused})}>{data.paused?"确认恢复":"确认暂停"}</button></footer></>:
      <><h3>{target.name} · {roles[target.role]}</h3><p>{target.email}</p>
      {logout?<><p>该成员的 {target.devices} 个有效会话将失效，下次联网需要重新登录。不会删除账号或纸页。</p>
        <footer><button disabled={busy} onClick={()=>confirmLogout(false)}>返回</button><button disabled={busy} className="ba-main" onClick={()=>void save({type:"logout",target:target.id})}>确认结束会话</button></footer></>:
        <><p>{state(target)} · {target.devices} 个有效会话{target.reservedUntil?" · 名额保留至 "+date(target.reservedUntil):""}</p>
        {canEdit&&<fieldset disabled={busy}>
          <label><input type="checkbox" checked={grant} onChange={e=>setGrant(e.target.checked)}/>管理员 · 查看成员名单</label>
          <p>其他成员的邮箱会脱敏。仅所有者可以分配权限和查看操作记录。</p>
          <label><input type="checkbox" disabled={!grant} checked={grant&&registration} onChange={e=>setRegistration(e.target.checked)}/>暂停或恢复注册</label>
          <label><input type="checkbox" disabled={!grant} checked={grant&&sessions} onChange={e=>setSessions(e.target.checked)}/>结束普通成员的登录会话</label>
        </fieldset>}
        {!target.verified&&<p>这是邮箱未验证的账号。本轮不得授予额外管理员权限，所有者仍可结束其会话。</p>}
        <footer>{canLogout&&<button className="ba-warn" disabled={busy} onClick={()=>confirmLogout(true)}><LogOut size={15}/>结束会话</button>}
          {canEdit?<button className="ba-main" disabled={busy||!changed} onClick={()=>void save({type:"permissions",target:target.id,rights:grant?{sessions,registration}:null})}>{grant?"保存权限":"撤销权限"}</button>:<button onClick={close}>关闭</button>}</footer></>}
      </>}
    {error&&<p role="alert">{error}</p>}
  </dialog>;
}

export function AdminPage({userId,onBack,onFeedback}:{userId:string;onBack?:()=>void;onFeedback?:()=>void}){
  const [data,setData]=useState<Directory|null>(null),[busy,setBusy]=useState(false),[error,report]=useState("");
  const [query,search]=useState(""),[filter,setFilter]=useState(options[0]),[history,showHistory]=useState(false);
  const [editor,edit]=useState<Member|null|undefined>(undefined),serial=useRef(0);
  const load=useCallback(async()=>{
    const n=++serial.current;
    setBusy(true);edit(undefined);report("");
    try{
      const r=await apiFetch("/api/beta/admin",{cache:"no-store",signal:AbortSignal.timeout(10000)});
      const reply=await r.json() as Directory&{error?:string};
      if(serial.current!==n)return;
      if(!r.ok||reply.id!==userId){setData(null);report(reply.error||"账号已切换，请重新打开管理页。");return;}
      setData(reply);
    }catch{if(serial.current===n){setData(null);report("无法加载名单，请检查网络后刷新。");}}
    finally{if(serial.current===n)setBusy(false);}
  },[userId]);
  useEffect(()=>{
    document.title="用户管理 · paperwall";
    const hide=()=>{serial.current++;setBusy(false);edit(undefined);setData(null);};
    const visible=()=>{if(document.hidden)hide();else void load();};
    const offline=()=>{hide();report("当前离线，联网后请刷新。");};
    const initial=window.setTimeout(()=>void load(),0);
    document.addEventListener("visibilitychange",visible);
    window.addEventListener("offline",offline);
    return ()=>{clearTimeout(initial);window.removeEventListener("offline",offline);document.removeEventListener("visibilitychange",visible);};
  },[load]);
  useEffect(()=>{
    if(editor!==undefined)return;
    const timer=window.setInterval(()=>{if(!document.hidden)void load();},60000);
    return ()=>clearInterval(timer);
  },[load,editor]);
  const me=data?.users.find(u=>u.id===userId);
  const verified=data?.users.filter(u=>u.verified).length??0;
  const active=data?.users.length??0;
  const members=data?.users.filter(u=>(filter===options[0]||state(u)===filter||(filter==="管理团队"&&u.role!=="member"))&&
    (u.name+" "+u.email).toLowerCase().includes(query.trim().toLowerCase()));
  return <main className="ba">
    <header className="ba-nav"><div><span className="ba-logo" aria-label="paperwall"><PaperwallBrand/></span><span className="ba-beta">Beta</span>
      {onBack?<button className="ba-back" onClick={onBack}><ArrowLeft size={16}/>返回纸墙</button>:<a href="/"><ArrowLeft size={16}/>返回纸墙</a>}</div></header>
    <div className="ba-body">
      <div className="ba-title"><h1>用户管理</h1>{me&&<span><ShieldCheck size={16}/>{roles[me.role]}</span>}
        {me?.role==="owner"&&(onFeedback?<button className="ba-inbox-link" onClick={onFeedback}><MessageSquare size={16}/>内测反馈</button>:<a className="ba-inbox-link" href="/admin/feedback"><MessageSquare size={16}/>内测反馈</a>)}
        <button aria-label="刷新名单" title="刷新名单" disabled={busy} onClick={()=>void load()}><RefreshCw size={17}/></button>
      </div>
      {error&&<p role="alert">{error}</p>}
      {!data&&busy&&<p role="status">正在核对权限…</p>}
      {data&&me&&members&&<>
        <section className="ba-capacity" aria-label="内测名额">
          <div className="ba-lead"><div><span>剩余名额</span><strong>{data.limit-active}</strong><small> / {data.limit}</small></div>
          <div className="ba-gate"><span className={data.paused?"ba-paused":""}>{data.privateOnly?"本人私有内测 · 不开放":data.paused?"注册已暂停":"注册开放中"}</span>
          {!data.privateOnly&&(me.role==="owner"||me.registration)&&<button onClick={()=>edit(null)} disabled={busy}>{data.paused?<Play size={14}/>:<Pause size={14}/>}{data.paused?"恢复注册":"暂停注册"}</button>}</div></div>
          <div className="ba-meter" aria-hidden="true">{Array.from({length:data.limit},(_,i)=><i key={i} data-state={i<active?"used":"free"}/>)}</div>
          <div className="ba-legend"><span>注册账号 <b>{active}</b></span><span>邮箱已验证 <b>{verified}</b></span><small>未验证邮箱也占用一个名额</small></div>
        </section>
        <div className="ba-tabs"><button aria-pressed={!history} onClick={()=>showHistory(false)}>成员名单 <b>{data.users.length}</b></button>
          {me.role==="owner"&&<button aria-pressed={history} onClick={()=>showHistory(true)}><History size={16}/>操作记录</button>}</div>
        {history&&me.role==="owner"?<section className="ba-list">
          {data.events.map(e=><div key={e.seq} className="ba-event"><time>{date(e.createdAt)}</time><span>{e.actor||"已注销账号"}</span><b>{e.action}</b><span>{e.subject}</span></div>)}
          {!data.events.length&&<p>暂无操作记录</p>}<p className="ba-foot">仅展示最近 50 条管理操作</p>
        </section>:<>
          <div className="ba-filters"><label><Search size={17}/><input type="search" aria-label="搜索成员" placeholder="搜索昵称或邮箱" value={query} onChange={e=>search(e.target.value)}/></label>
            <select aria-label="筛选成员" value={filter} onChange={e=>setFilter(e.target.value)}>{options.map(o=><option key={o}>{o}</option>)}</select></div>
          <section className="ba-list" aria-label="成员名单">
            <div className="ba-grid ba-head"><span>成员</span><span>角色</span><span>邮箱状态</span><span>注册时间</span><span>有效会话</span></div>
            {members.map(u=><button key={u.id} className="ba-grid ba-person" disabled={busy} onClick={()=>edit(u)}>
              <span className="ba-user"><i>{Array.from(u.name.trim()||u.email)[0].toUpperCase()}</i><span><b>{u.name}{me.id===u.id&&<em>我</em>}</b><small>{u.email}</small></span></span>
              <span>{roles[u.role]}</span><span className={u.verified?"ba-verified":""}>{state(u)}</span><time>{date(u.createdAt)}</time><span>{u.devices}</span><ChevronRight size={17}/></button>)}
            {!members.length&&<p>没有符合条件的成员</p>}
          </section>
          <p className="ba-foot">显示 {members.length} / {data.users.length} 个账号 · 邮箱未验证不代表账号停用</p></>}
        {editor!==undefined&&<Editor data={data} me={me} target={editor} close={()=>edit(undefined)} reload={()=>void load()}/>}
      </>}
    </div>
  </main>;
}
