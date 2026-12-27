import {useCallback,useEffect,useEffectEvent,useRef,useState,type FormEvent,type ReactNode} from "react";
import {syncLabel} from "./sync-label";
import Wall from "../app/wall";
import Support from "./support-panel";
import {OfflineWall,type SyncState} from "./offline-wall";
import {type CachedRuntime as Runtime,privateWallStore,readIdentity,rememberIdentity,erasePrivateWall} from "./offline-store";
import {apiFetch,accountCallback,nativeClient,saveNativeExport} from "./transport";
import {ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, UserRound} from "lucide-react";
import {AdminEntry,AdminPage} from "./beta-admin";
import {FeedbackInbox} from "./beta-feedback";
import AccountAtmosphere from "./account-atmosphere";
const betaVersion=import.meta.env.VITE_PAPER_BETA_VERSION||"0.2.0";
type User={id:string;name:string;email:string;emailVerified:boolean};
type AuthResponse={user?:User;code?:string;[key:string]:unknown}|null;

const messages:Record<string,string>={
  BETA_PAUSED:"新用户注册已暂停，已有账号仍可正常登录。",
  BETA_FULL:"本轮 50 个名额已满。已有账号可以登录，空出名额后可以再试。",
  INVITE_REQUIRED:"邀请码无效、已过期或已使用，请核对后再试。",
  INVALID_EMAIL_OR_PASSWORD:"邮箱或密码不正确，请再核对一下。",
  USER_ALREADY_EXISTS:"这个邮箱已经注册过，可以直接登录。",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:"这个邮箱已经注册过，可以直接登录。",
  PASSWORD_TOO_SHORT:"密码至少需要 10 个字符。",PASSWORD_TOO_LONG:"密码最多 128 个字符。",
  INVALID_EMAIL:"请填写有效的邮箱地址。",TOO_MANY_REQUESTS:"操作有点频繁，请稍等片刻再试。",
  EMAIL_NOT_VERIFIED:"请先验证邮箱，再回来登录。",
  INVALID_TOKEN:"链接已失效或过期，请重新发送邮件。",TOKEN_EXPIRED:"链接已过期，请重新发送邮件。",
  INVALID_PASSWORD:"当前密码不正确，请重新填写。",DELETE_CONFIRMATION_REQUIRED:"请填写当前密码，并输入“注销”确认。",
};
class AuthError extends Error{constructor(public code:string,message:string){super(message);}}
async function request(path:string,body?:unknown){
  const response=await apiFetch(`/api/auth/${path}`,{method:body===undefined?"GET":"POST",credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(12000),...(body===undefined?{}:{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})});
  if(response.status>=500)throw new TypeError("Service temporarily unavailable");
  const data=await response.json() as AuthResponse;
  if(!response.ok)throw new AuthError(data?.code||"",messages[data?.code||""]||(response.status===429?messages.TOO_MANY_REQUESTS:"暂时无法完成，请检查输入后重试。"));
  return data;
}
async function readRuntime():Promise<Runtime>{
  const response=await apiFetch("/api/runtime",{credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(12000)});
  if(response.status>=500)throw new TypeError("Runtime unavailable");
  if(!response.ok)throw new Error("Runtime unavailable");
  const value=await response.json() as Partial<Runtime>|null;
  if(!["local-preview","controlled","owner-only","beta-private","beta-community"].includes(value?.stage||"")||!["local-preview","disabled","ses"].includes(value?.emailMode||"")||typeof value?.accountOperationsEnabled!=="boolean")throw new Error("Invalid runtime response");
  if(value?.stage==="controlled"&&(value.accountOperationsEnabled||value.emailMode!=="disabled"))throw new Error("Inconsistent runtime response");
  return value as Runtime;
}
export default function AccountsApp(){
  const [user,setUser]=useState<User|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
  const [runtime,setRuntime]=useState<Runtime|null>(null);
  const [leaving,setLeaving]=useState(false),[accountNotice,setAccountNotice]=useState("");
  const [settings,setSettings]=useState(false);
  const [nativePage,setNativePage]=useState<"wall"|"admin"|"feedback">("wall");
  const client=useRef<OfflineWall|null>(null);
  useEffect(()=>{
    if(!runtime?.beta)return;
    const oldTitle=document.title;
    document.title=`paperwall · ${betaVersion} Beta ${runtime.beta.privateOnly?"本人云内测":runtime.beta.community?"反馈内测":"本地内测"}`;
    return()=>{document.title=oldTitle;};
  },[runtime?.beta]);
  const [fullOnVerify]=useState(()=>new URLSearchParams(window.location.search).get("error")==="BETA_FULL");
  const [link,setLink]=useState(()=>{const url=new URL(window.location.href);return {reset:url.pathname==="/account/reset",token:url.searchParams.get("token")||"",error:url.searchParams.has("error"),verified:url.pathname==="/account/verified"};});
  const sequence=useRef(0),channel=useRef<BroadcastChannel|null>(null);
  const refresh=useCallback(async()=>{
    const current=++sequence.current;
    let identifiedUserId:string|undefined,availableRuntime:Runtime|undefined;
    try{
      const [session,configuration]=await Promise.allSettled([request("get-session"),readRuntime()]);
      if(current!==sequence.current)return;
      if(configuration.status==="fulfilled")availableRuntime=configuration.value;
      if(session.status==="fulfilled")identifiedUserId=session.value?.user?.id;
      if(session.status==="fulfilled"&&(!session.value?.user||(configuration.status==="fulfilled"&&!configuration.value.beta&&!session.value.user.emailVerified))){
        await rememberIdentity(null);if(current!==sequence.current)return;
        setUser(null);setRuntime(configuration.status==="fulfilled"?configuration.value:null);setError("");
        if(session.value?.user)setAccountNotice("请先验证邮箱，再回来登录。原有事项会保留。");return;
      }
      if(session.status==="rejected")throw session.reason;
      if(configuration.status==="rejected")throw configuration.reason;
      const verified=session.value!.user!;
      await rememberIdentity({user:verified,runtime:configuration.value});if(current!==sequence.current)return;
      setRuntime(configuration.value);setUser(verified);setError("");
    }
    catch(e){
      if(current!==sequence.current)return;
      const cached=e instanceof TypeError||(e instanceof DOMException&&e.name==="TimeoutError")?await readIdentity().catch(()=>null):null;
      if(current!==sequence.current)return;
      if(availableRuntime?.stage==="controlled"){
        setUser(null);setRuntime(availableRuntime);setError("");
      }else if(cached&&(cached.user.emailVerified||!!cached.runtime.beta)&&cached.runtime.stage!=="controlled"&&(!identifiedUserId||cached.user.id===identifiedUserId)){
        setUser(cached.user);setRuntime(cached.runtime);setError("");
      }else{setRuntime(null);setUser(null);setError("暂时连接不到服务，请检查网络后再试一次。");}
    }
    finally{if(current===sequence.current)setLoading(false);}
  },[]);
  const expired=useCallback(()=>{++sequence.current;void rememberIdentity(null);setUser(null);setLoading(false);setAccountNotice("登录状态已失效，本机修改已保留。请用原账号重新登录后同步。");},[]);
  useEffect(()=>{
    if(window.location.search)window.history.replaceState(null,"",window.location.pathname);
    let disposed=false;const invalidate=()=>{++sequence.current;};
    queueMicrotask(()=>{if(!disposed)void refresh();});
    const visible=()=>{if(document.visibilityState==="visible")void refresh();};
    window.addEventListener("focus",visible);window.addEventListener("online",visible);document.addEventListener("visibilitychange",visible);
    if("BroadcastChannel" in window){const c=new BroadcastChannel("paper-account-session");channel.current=c;c.onmessage=()=>{++sequence.current;setUser(null);setLoading(true);void refresh();};}
    return()=>{disposed=true;invalidate();window.removeEventListener("focus",visible);window.removeEventListener("online",visible);document.removeEventListener("visibilitychange",visible);channel.current?.close();channel.current=null;};
  },[refresh]);
  async function signedIn(){setNativePage("wall");setAccountNotice("");await refresh();channel.current?.postMessage("changed");}
  function deleted(){if(user)void erasePrivateWall(user.id);++sequence.current;setUser(null);setSettings(false);setAccountNotice("账号已注销，墙上的事项已删除。");channel.current?.postMessage("changed");}
  async function signOut(){
    setLeaving(true);setAccountNotice("");
    try{
      if(client.current){await client.current.sync();if(client.current.status.pending)throw new Error("还有修改保存在这台设备，请先联网并处理同步冲突，再退出登录。");}
      await request("sign-out",{});await rememberIdentity(null);++sequence.current;setUser(null);channel.current?.postMessage("changed");
    }
    catch(e){setAccountNotice(e instanceof TypeError?"退出登录需要联网，请连接网络后重试。":e instanceof Error?e.message:"暂时无法退出，请检查服务后重试。");}
    finally{setLeaving(false);}
  }
  if(loading)return <main className="account-loading"><span className="loading-paper" aria-hidden="true"/><p role="status">正在打开你的墙…</p></main>;
  if(runtime?.stage==="controlled")return <AccountFrame><section className="account-card" aria-labelledby="controlled-title"><h2 id="controlled-title">纸上paperwall 正在准备中</h2><p className="account-description" role="status">账号和事项功能暂未开放。正式上线后，就可以在这里打开自己的墙。</p></section></AccountFrame>;
  const ownerOnly=runtime?.stage==="owner-only"||runtime?.stage==="beta-private";
  if(link.reset&&runtime&&!ownerOnly&&!runtime.beta)return <ResetPassword token={link.error?"":link.token} onReturn={message=>{window.history.replaceState(null,"","/");setLink({reset:false,token:"",error:false,verified:false});setAccountNotice(message);void refresh();}}/>;
  if(user&&runtime?.beta&&nativeClient&&nativePage==="feedback")return <FeedbackInbox key={user.id} userId={user.id} onBack={()=>setNativePage("admin")}/>;
  if(user&&runtime?.beta&&nativeClient&&nativePage==="admin")return <AdminPage key={user.id} userId={user.id} onBack={()=>setNativePage("wall")} onFeedback={()=>setNativePage("feedback")}/>;
  if(user&&runtime?.beta&&!nativeClient&&location.pathname==="/admin/feedback")return <FeedbackInbox key={user.id} userId={user.id}/>;
  if(user&&runtime?.beta&&!nativeClient&&location.pathname==="/admin")return <AdminPage key={user.id} userId={user.id}/>;
  if(user)return <div className="account-wall" data-account-id={user.id}>
    <PrivateWall beta={!!runtime?.beta} key={user.id} zonesEnabled={runtime?.paperZones===true} user={user} onUnauthorized={expired} clientRef={client} accountControls={<div className="account-tools"><span title={user.email}>{user.name}的墙{runtime?.beta?" · Beta":""}</span><button type="button" onClick={()=>setSettings(true)}>账号</button><button type="button" onClick={()=>void signOut()} disabled={leaving}>{leaving?"正在退出…":"退出登录"}</button></div>}/>
    {settings?<AccountSettings beta={!!runtime?.beta} onNavigate={nativeClient?page=>{setSettings(false);setNativePage(page);}:undefined} user={user} onClose={()=>setSettings(false)} onDeleted={deleted} ownerOnly={ownerOnly} icpNumber={runtime?.icpNumber} clientRef={client}/>:null}
    {accountNotice?<div className="account-message" role="alert">{accountNotice}</div>:null}
  </div>;
  return <Login beta={runtime?.beta} inviteOnly={runtime?.stage==="local-preview"&&runtime.inviteOnly===true} onSignedIn={signedIn} connectionError={error} notice={accountNotice||(!ownerOnly&&!runtime?.beta&&link.verified?(fullOnVerify?messages.BETA_FULL:link.error?"验证链接已失效，请重新发送邮件。":"邮箱验证完成，请登录。"):"")} retry={()=>void refresh()} emailMode={runtime?.emailMode||"disabled"} ownerOnly={ownerOnly} icpNumber={runtime?.icpNumber}/>;
}
export function PrivateWall({beta=false,user,zonesEnabled,onUnauthorized,accountControls,clientRef,fetcher=apiFetch}:{beta?:boolean;fetcher?:typeof apiFetch;user:User;zonesEnabled:boolean;onUnauthorized:()=>void;accountControls:ReactNode;clientRef:{current:OfflineWall|null}}){
  const [source]=useState(()=>new OfflineWall({accountId:user.id,store:privateWallStore(user.id),fetcher,beta}));
  const [status,setStatus]=useState<SyncState>(source.status),[conflictsOpen,setConflictsOpen]=useState(false),[error,setError]=useState("");
  const expireSession=useEffectEvent(onUnauthorized);
  useEffect(()=>{
    clientRef.current=source;
    const unsubscribe=source.subscribe(()=>{
      setStatus(source.status);
      if(!source.status.conflicts.length){setConflictsOpen(false);setError("");}
      if(source.status.phase==="unauthorized")expireSession();
    });
    const online=()=>{void source.sync();};const offline=()=>{void source.sync();};
    window.addEventListener("online",online);window.addEventListener("offline",offline);
    return()=>{unsubscribe();source.close();if(clientRef.current===source)clientRef.current=null;window.removeEventListener("online",online);window.removeEventListener("offline",offline);};
  },[source,clientRef]);
  const [details,setDetails]=useState(false);
  const label=syncLabel(status);
  const tone=status.phase==="error"?"error":status.phase==="offline"||status.conflicts.length?"waiting":status.phase==="syncing"||status.pending?"saving":"saved";
  async function resolve(id:string,choice:"local"|"remote"|"both",token:string){try{await source.resolve(id,choice,token);setError("");}catch(e){setError(e instanceof Error?e.message:"暂时无法处理，请重试。");}}
  return <>
    <Wall help={create=><Support beta={beta} identity={{name:user.name,email:user.email}} source={source} status={status} create={create}/>} zonesEnabled={zonesEnabled} dataSource={source} accountId={user.id} accountControls={accountControls}
      syncControl={<button type="button" className={"sync-status "+tone} aria-haspopup="dialog" title="查看同步详情" onClick={()=>setDetails(true)}><span/>{label}</button>}/>
    {details&&<ConflictDialog onClose={()=>setDetails(false)} label="同步详情">
      <h2>{label}</h2>
      <p>上次成功同步　{status.lastSync?new Date(status.lastSync).toLocaleString("zh-CN",{hour12:false}):"暂无记录"}</p>
      <p>{status.pending} 项待同步　·　{status.conflicts.length} 项需核对</p>
      {status.message&&<p role="alert">{status.message}</p>}
      <p>未提交的编辑草稿只保存在这台设备上。</p>
      <div className="sync-actions">
        {status.conflicts.length>0&&<button onClick={()=>{setDetails(false);setConflictsOpen(true);}}>核对修改</button>}
        <button disabled={status.phase==="syncing"} onClick={()=>void source.sync(true)}>{status.phase==="error"?"重试同步":"立即同步"}</button>
      </div>
    </ConflictDialog>}
    {status.conflicts.length?<button className="sync-conflict-button" onClick={()=>setConflictsOpen(true)}>另一台设备也修改了 {status.conflicts.length} 条内容，点此核对</button>:null}
    {status.phase==="error"?<div className="account-message" role="alert">{status.message}<button onClick={()=>void source.sync()}>重试同步</button></div>:null}
    {conflictsOpen&&status.conflicts.length?<ConflictDialog onClose={()=>setConflictsOpen(false)}><h2>选择这条事项的内容</h2><p>两份修改都已保留在这台设备。可以选择一份，或保留云端原件并将本机修改另存为副本。</p>{status.conflicts.map(conflict=><section className="sync-conflict" key={conflict.local.id}><h3>{conflict.local.title}</h3><div className="sync-comparison"><div><strong>这台设备的修改</strong><ConflictContent item={conflict.local}/><button onClick={()=>void resolve(conflict.local.id,"local",conflict.token)}>采用本机内容</button></div><div><strong>云端的内容</strong>{conflict.remote?<ConflictContent item={conflict.remote}/>:<p>云端没有这条事项</p>}<button onClick={()=>void resolve(conflict.local.id,"remote",conflict.token)}>采用云端内容</button></div></div>
    {conflict.remote&&conflict.local.kind!=="layout"&&<div className="sync-actions"><button onClick={()=>void resolve(conflict.local.id,"both",conflict.token)}>保留两份</button></div>}
    </section>)}{error?<p role="alert">{error}</p>:null}</ConflictDialog>:null}
  </>;
}
function ConflictContent({item}:{item:import("../lib/wall-model").WallItem}){return <><p>{item.title}</p>{item.kind!=="layout"?<p className="sync-conflict-text">{item.note}</p>:<p>位置：{item.x}，{item.y}</p>}{item.kind==="paper"&&item.zone?<p>分区 · {item.zone}</p>:null}{item.kind==="paper"?<ol>{item.stages.map(stage=><li key={stage.id}>{stage.done?"✓ ":"○ "}{stage.text}</li>)}</ol>:null}{item.kind!=="layout"?<small>{item.archivedAt?"已归档":"未归档"}{item.kind==="paper"?` · 位置 ${item.x}，${item.y}`:""}</small>:null}</>;}
function ConflictDialog({children,onClose,label="同步核对"}:{children:ReactNode;onClose:()=>void;label?:string}){const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close();},[]);return <dialog ref={ref} aria-label={label} className="account-settings sync-conflicts"><button className="sync-conflicts-close" aria-label={"关闭"+label} onClick={onClose}>×</button>{children}</dialog>;}
function Login({beta,inviteOnly,onSignedIn,connectionError,notice,retry,emailMode,ownerOnly,icpNumber}:{beta?:Runtime["beta"];inviteOnly:boolean;onSignedIn:()=>Promise<void>;connectionError:string;notice:string;retry:()=>void;emailMode:Runtime["emailMode"];ownerOnly:boolean;icpNumber?:string}){
  const [availability,updateAvailability]=useState<Runtime["beta"]>();
  const seats=beta?(availability??beta):undefined;
  const paused=!!seats?.paused,full=paused||seats?.remaining===0;
  const refreshSeats=useCallback(async()=>{
    try{updateAvailability((await readRuntime()).beta);}catch{/* Form submissions still check server capacity. */}
  },[]);
  useEffect(()=>{
    if(!beta)return;
    const timer=setInterval(()=>{if(!document.hidden)void refreshSeats();},30000);
    window.addEventListener("focus",refreshSeats);
    return()=>{clearInterval(timer);window.removeEventListener("focus",refreshSeats);};
  },[beta,refreshSeats]);
  const [inviteCode,setInviteCode]=useState("");
  const [mode,setMode]=useState<"login"|"register"|"forgot"|"verify">("login"),[email,setEmail]=useState(""),[name,setName]=useState(""),[password,setPassword]=useState("");
  const [error,setError]=useState(""),[busy,setBusy]=useState(false),[showPassword,setShowPassword]=useState(false),[sent,setSent]=useState("");
  const submitting=useRef(false),register=mode==="register";
  const emailOnly=mode==="forgot"||mode==="verify";
  const confirmInput=useRef<HTMLInputElement>(null);
  const [confirmation,setConfirmation]=useState(""),[showConfirmation,setShowConfirmation]=useState(false);
  const [checked,setChecked]=useState(false);
  const mismatch=register&&checked&&confirmation!==password;
  function clearPasswords(){
    setPassword("");setConfirmation("");setChecked(false);
    setShowPassword(false);setShowConfirmation(false);
  }
  function switchMode(next:typeof mode){if(busy)return;setMode(next);setInviteCode("");clearPasswords();setError("");setSent("");}
  async function submit(e:FormEvent){
    e.preventDefault();if(submitting.current)return;
    if(register&&confirmation!==password){
      setChecked(true);setError("");confirmInput.current?.focus();return;
    }
    submitting.current=true;setBusy(true);setError("");
    try{
      setSent("");
      if(emailOnly){
        await request(mode==="forgot"?"request-password-reset":"send-verification-email",{email:email.trim(),...(mode==="forgot"?{redirectTo:await accountCallback("/account/reset")}:{callbackURL:await accountCallback("/account/verified")})});
        setSent(emailMode==="local-preview"?(mode==="forgot"?"如果这个邮箱已注册，重设密码邮件会出现在“本机验收邮件”页。真实邮箱不会收到，链接30分钟内有效。":"如果这个邮箱需要验证，验证邮件会出现在“本机验收邮件”页。真实邮箱不会收到，链接30分钟内有效。"):(mode==="forgot"?"已提交请求。如果这个邮箱已注册且符合发送条件，请查收重设密码邮件。链接30分钟内有效。":"已提交请求。如果这个邮箱需要验证且符合发送条件，请查收验证邮件。链接30分钟内有效。"));
      }else if(register){
        await request("sign-up/email",{...(inviteOnly?{inviteCode:inviteCode.trim()}:{}),email:email.trim(),password,name:name.trim(),...(beta?{}:{callbackURL:await accountCallback("/account/verified")})});
        if(beta){clearPasswords();await onSignedIn();return;}
        setInviteCode("");clearPasswords();setMode("verify");setSent(emailMode==="local-preview"?"如果这个邮箱可以注册，验证邮件会出现在“本机验收邮件”页。真实邮箱不会收到；验证后再回来登录。":"已提交注册请求。如果邮箱可以注册且符合发送条件，请查收验证邮件，验证后再回来登录。");
      }else{await request("sign-in/email",{email:email.trim(),password,rememberMe:true});setPassword("");await onSignedIn();}
    }catch(e){if(beta&&e instanceof AuthError&&["BETA_FULL","BETA_PAUSED"].includes(e.code))void refreshSeats();
      if(!beta&&e instanceof AuthError&&e.code==="EMAIL_NOT_VERIFIED"){setMode("verify");clearPasswords();}setError(e instanceof TypeError?"连接暂时中断，请检查网络后重试。":e instanceof Error?e.message:"暂时无法完成，请重试。");}
    finally{submitting.current=false;setBusy(false);}
  }
  return <AccountFrame icpNumber={icpNumber}>
    <section className="account-card" data-beta={seats?"local":undefined} aria-labelledby="account-title">
      {seats&&<div className="beta-access">
        <strong>{betaVersion} <span>Beta</span></strong>
        <span role="status">{seats.privateOnly?"本人私有内测":paused?"注册暂停":full?"内测已满":<>剩余 <b>{seats.remaining}</b> / {seats.limit} 个名额</>}</span>
        {full&&!seats.privateOnly&&<button type="button" onClick={()=>void refreshSeats()}>刷新名额</button>}
      </div>}
      <div className="access-content" key={mode}>
        <h2 id="account-title">{register?"Create account":mode==="forgot"?"Reset password":mode==="verify"?"Verify email":"Welcome back"}<i aria-hidden="true"/></h2>
        <p className="account-description">{seats?.privateOnly?"此版本仅供所有者本人登录，不开放注册。":paused&&(register||mode==="login")?messages.BETA_PAUSED:seats&&mode==="login"?(full?"注册已满，已有账号可正常登录。":seats.community?"内测开放中 · 用邮箱和密码登录你的纸墙。":"本地内测 · 用邮箱和密码登录你的纸墙。"):seats&&register?(full?"名额已满，请稍后再试。":"无需邀请码，注册成功即可进入纸墙。"):register?"创建你的私人事项墙":mode==="forgot"?"输入邮箱，获取重设密码的链接。":mode==="verify"?"验证邮箱后，就可以登录了。":"登录后，继续你的计划。"}</p>
        {seats&&<p className="beta-mail-note"><Mail size={15}/><span>邮箱仅作账号名，不发邮件，无法通过邮箱找回密码。请使用独立密码。{register&&seats.community&&"纸墙随账号同步。反馈由你主动提交，所有者可见昵称、邮箱和反馈内容。"}</span></p>}
        {!seats&&!ownerOnly && mode!=="login" && <p className="account-local-mail-note">{emailMode==="local-preview"?"本机预览邮件请在「本机验收邮件」页查看，真实邮箱不会收到邮件。":emailMode==="ses"?"邮件中的链接 30 分钟内有效。":"账号服务暂时不可用，请稍后重试。"}</p>}
        {connectionError?<div className="account-error" role="alert">{connectionError}<button type="button" onClick={retry}>重新连接</button></div>:null}
        {notice&&mode==="login"?<p className="account-notice" role="status">{notice}</p>:null}
        {sent?<p className="account-notice" role="status">{sent}</p>:null}
        <form onSubmit={e=>void submit(e)}>
          {register && inviteOnly && <label className="account-field">
            <span>内测邀请码</span><div className="access-input"><LockKeyhole aria-hidden="true"/><input name="inviteCode" autoComplete="off" spellCheck={false} placeholder="输入一次性邀请码" value={inviteCode} onChange={e=>setInviteCode(e.target.value)} required maxLength={64} disabled={busy}/></div>
          </label>}
          {register && <label className="account-field">
            <span>昵称</span><div className="access-input"><UserRound aria-hidden="true"/><input name="name" autoComplete="nickname" placeholder="怎么称呼你" value={name} onChange={e=>setName(e.target.value)} required maxLength={40} disabled={busy}/></div>
          </label>}
          <label className="account-field">
            <span>邮箱地址</span><div className="access-input"><Mail aria-hidden="true"/><input name="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={e=>setEmail(e.target.value)} required maxLength={254} disabled={busy}/></div>
          </label>
          {!emailOnly && <div className="account-field">
            <span><label htmlFor="access-password">密码</label>
              {register?<small>至少 10 个字符</small>:!ownerOnly&&!beta && <button type="button" disabled={busy} onClick={()=>switchMode("forgot")}>忘记密码？</button>}
            </span>
            <div className="access-input account-password"><LockKeyhole aria-hidden="true"/>
              <input id="access-password" name="password" type={showPassword?"text":"password"} placeholder={register?"请设置密码":"输入密码"} autoComplete={register?"new-password":"current-password"} value={password} onChange={e=>setPassword(e.target.value)} required minLength={register?10:1} maxLength={128} disabled={busy}/>
              <button type="button" aria-label={showPassword?"隐藏密码":"显示密码"} aria-pressed={showPassword} onClick={()=>setShowPassword(v=>!v)}>{showPassword?<EyeOff/>:<Eye/>}</button>
            </div>
          </div>}
          {register&&<div className="account-field">
            <span><label htmlFor="access-confirm">确认密码</label></span>
            <div className="access-input account-password"><LockKeyhole aria-hidden="true"/>
              <input id="access-confirm" ref={confirmInput} name="confirmPassword" type={showConfirmation?"text":"password"}
                autoComplete="new-password" placeholder="请再次输入密码" required maxLength={128} disabled={busy}
                value={confirmation} onChange={e=>setConfirmation(e.target.value)} onBlur={()=>setChecked(confirmation.length>0)}
                aria-invalid={mismatch} aria-describedby={mismatch?"password-mismatch":undefined}/>
              <button type="button" aria-label={showConfirmation?"隐藏确认密码":"显示确认密码"} aria-pressed={showConfirmation}
                onClick={()=>setShowConfirmation(v=>!v)}>{showConfirmation?<EyeOff/>:<Eye/>}</button>
            </div>
            {mismatch&&<p role="alert" id="password-mismatch">两次输入的密码不一致，请重新确认。</p>}
          </div>}
          {error?<p className="account-error" role="alert">{error}</p>:null}
          <button className="account-submit primary" type="submit" disabled={busy||!!connectionError||(register&&full)}>
            {busy?"正在处理…":register?(paused?"注册已暂停":full?"本轮内测已满":beta?"创建账号":"注册并验证邮箱"):mode==="forgot"?"发送重设链接":mode==="verify"?"重新发送验证邮件":"登录"}
            {busy?<LoaderCircle aria-hidden="true"/>:<ArrowRight aria-hidden="true"/>}
          </button>
        </form>
        {!ownerOnly && <div className="access-links">
          {emailOnly?<button type="button" disabled={busy} onClick={()=>switchMode("login")}>返回登录</button>:<>
            <span>{register?"已有账号？":"还没有账号？"} <button type="button" disabled={busy||(!register&&full)} onClick={()=>switchMode(register?"login":"register")}>{register?"登录":"创建账号"}</button></span>
            {!register&&!beta && <button type="button" className="access-verify" disabled={busy} onClick={()=>switchMode("verify")}>验证邮箱</button>}
          </>}
        </div>}
      </div>
    </section>
  </AccountFrame>;
}

function FilingLink({number}:{number?:string}){
  return number?<a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">{number}</a>:null;
}

function AccountFrame({children,icpNumber}:{children:ReactNode;icpNumber?:string}){
  return <AccountAtmosphere filing={<FilingLink number={icpNumber}/>}>{children}</AccountAtmosphere>;
}

function ResetPassword({token,onReturn}:{token:string;onReturn:(message:string)=>void}){
  const [password,setPassword]=useState(""),[again,setAgain]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const submitting=useRef(false);
  async function submit(event:FormEvent){event.preventDefault();if(submitting.current)return;if(password!==again){setError("两次填写的密码不一致。");return;}submitting.current=true;setBusy(true);setError("");
    try{await request("reset-password",{token,newPassword:password});setPassword("");setAgain("");if("BroadcastChannel" in window){const channel=new BroadcastChannel("paper-account-session");channel.postMessage("changed");channel.close();}onReturn("密码已更新，所有设备已退出，请用新密码登录。");}
    catch(e){setError(e instanceof Error?e.message:"暂时无法重设密码，请重试。");}finally{submitting.current=false;setBusy(false);}}
  return <AccountFrame><section className="account-card" aria-labelledby="reset-title"><h2 id="reset-title">重设我的密码</h2><p className="account-description">墙上的计划会保留，只换一把钥匙。</p>{token?<form onSubmit={event=>void submit(event)}><label className="account-field"><span>新密码<small>至少10个字符</small></span><input type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)} minLength={10} maxLength={128} required disabled={busy}/></label><label className="account-field"><span>再填写一次</span><input type="password" autoComplete="new-password" value={again} onChange={e=>setAgain(e.target.value)} minLength={10} maxLength={128} required disabled={busy}/></label>{error?<p className="account-error" role="alert">{error}</p>:null}<p className="account-description">更新后，所有设备都需要重新登录。</p><button type="submit" className="account-submit primary" disabled={busy}>{busy?"正在更新…":"保存新密码"}<span>↗</span></button></form>:<p className="account-error" role="alert">链接已失效或过期，请返回登录页重新发送找回密码邮件。</p>}<div className="account-help"><button type="button" disabled={busy} onClick={()=>onReturn("")}>返回登录</button></div></section></AccountFrame>;
}

function AccountSettings({user,onClose,onDeleted,ownerOnly,icpNumber,clientRef,beta,onNavigate}:{beta:boolean;onNavigate?:(page:"admin"|"feedback")=>void;user:User;onClose:()=>void;onDeleted:()=>void;ownerOnly:boolean;icpNumber?:string;clientRef:{current:OfflineWall|null}}){
  const dialog=useRef<HTMLDialogElement>(null),submitting=useRef(false);
  const [betaOwner,setBetaOwner]=useState<boolean|null>(null);
  const [password,setPassword]=useState(""),[confirmation,setConfirmation]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  useEffect(()=>{const modal=dialog.current;modal?.showModal();return()=>modal?.close();},[]);
  async function exportWall(){
    const client=clientRef.current;
    if(submitting.current)return;
    if(!client||client.accountId!==user.id){setError("请等当前账号的纸墙打开后再导出。");return;}
    submitting.current=true;setBusy(true);setError("");try{
    const items=await client.snapshot();const contents=JSON.stringify({format:"paper-wall-export-v1",exportedAt:new Date().toISOString(),pendingSync:client.status.pending,items},null,2);
    if(nativeClient){const saved=await saveNativeExport(contents);setNotice(saved?"已保存导出文件，包含这台设备上尚未同步的修改。":"已取消导出。");return;}
    const url=URL.createObjectURL(new Blob([contents],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="paper-wall.json";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);setNotice("已发起下载，包含这台设备上尚未同步的修改。请确认文件已保存。");
  }catch(e){setError(e instanceof Error?e.message:"暂时无法导出。");}finally{submitting.current=false;setBusy(false);}}
  async function remove(event:FormEvent){event.preventDefault();if(submitting.current)return;submitting.current=true;setBusy(true);setError("");try{await request("delete-user",{password,confirmation});setPassword("");onDeleted();}catch(e){setError(e instanceof Error?e.message:"暂时无法注销账号。");}finally{submitting.current=false;setBusy(false);}}
  return <dialog ref={dialog} className="account-settings" aria-labelledby="settings-title" onCancel={event=>{event.preventDefault();if(!busy)onClose();}}><div className="settings-heading"><h2 id="settings-title">我的账号</h2><button type="button" onClick={onClose} disabled={busy} aria-label="关闭账号设置">×</button></div><p className="settings-email">{user.email}{ownerOnly&&!beta?null:<small>{user.emailVerified?"邮箱已验证":"邮箱未验证 · Beta 账号可用"}</small>}</p>{beta&&<AdminEntry onOwner={setBetaOwner} userId={user.id} onNavigate={onNavigate}/>}<section><h3>留一份自己的计划</h3><p>下载全部事项、归档和纸张位置，保存到自己的设备。</p><button type="button" className="settings-export" onClick={()=>void exportWall()} disabled={busy}>导出我的事项</button></section>{ownerOnly||(beta&&betaOwner!==false)?<p><FilingLink number={icpNumber}/></p>:<section className="account-danger"><h3>注销账号</h3><p>账号和墙上的全部事项会被永久删除，无法撤回。请先确认已经保存需要的内容。</p><form onSubmit={event=>void remove(event)}><label className="account-field"><span>当前密码</span><input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required maxLength={128} disabled={busy}/></label><label className="account-field"><span>填写“注销”确认</span><input value={confirmation} onChange={e=>setConfirmation(e.target.value)} required maxLength={2} autoComplete="off" disabled={busy}/></label><button type="submit" className="settings-delete" disabled={busy||!password||confirmation!=="注销"}>{busy?"正在处理…":"永久注销账号与事项"}</button></form></section>}{error?<p className="account-error" role="alert">{error}</p>:null}{notice?<p className="account-notice" role="status">{notice}</p>:null}</dialog>;
}
