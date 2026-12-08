import {useCallback,useEffect,useRef,useState,type FormEvent,type ReactNode} from "react";
import Wall from "../app/wall";
import {OfflineWall,type SyncState} from "./offline-wall";
import {privateWallStore,readIdentity,rememberIdentity,erasePrivateWall} from "./offline-store";
import {apiFetch,accountCallback,nativeClient,saveNativeExport} from "./transport";
import AccountSky from "./account-sky";
type User={id:string;name:string;email:string;emailVerified:boolean};
type AuthResponse={user?:User;code?:string;[key:string]:unknown}|null;
type Runtime={stage:"local-preview"|"controlled"|"owner-only";emailMode:"local-preview"|"disabled"|"ses";accountOperationsEnabled:boolean;icpNumber?:string};
const messages:Record<string,string>={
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
  if(!["local-preview","controlled","owner-only"].includes(value?.stage||"")||!["local-preview","disabled","ses"].includes(value?.emailMode||"")||typeof value?.accountOperationsEnabled!=="boolean")throw new Error("Invalid runtime response");
  if(value?.stage==="controlled"&&(value.accountOperationsEnabled||value.emailMode!=="disabled"))throw new Error("Inconsistent runtime response");
  return value as Runtime;
}
export default function AccountsApp(){
  const [user,setUser]=useState<User|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
  const [runtime,setRuntime]=useState<Runtime|null>(null);
  const [leaving,setLeaving]=useState(false),[accountNotice,setAccountNotice]=useState("");
  const [settings,setSettings]=useState(false);
  const client=useRef<OfflineWall|null>(null);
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
      if(session.status==="fulfilled"&&(!session.value?.user||!session.value.user.emailVerified)){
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
      }else if(cached?.user.emailVerified&&cached.runtime.stage!=="controlled"&&(!identifiedUserId||cached.user.id===identifiedUserId)){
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
  async function signedIn(){setAccountNotice("");await refresh();channel.current?.postMessage("changed");}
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
  if(runtime?.stage==="controlled")return <AccountFrame><section className="account-card" aria-labelledby="controlled-title"><span className="account-tape" aria-hidden="true"/><p className="card-eyebrow">YOUR LITTLE CORNER <span>✳</span></p><h2 id="controlled-title">纸上正在准备中</h2><p className="account-description" role="status">账号和事项功能暂未开放。正式上线后，就可以在这里打开自己的墙。</p></section></AccountFrame>;
  const ownerOnly=runtime?.stage==="owner-only";
  if(link.reset&&runtime&&!ownerOnly)return <ResetPassword token={link.error?"":link.token} onReturn={message=>{window.history.replaceState(null,"","/");setLink({reset:false,token:"",error:false,verified:false});setAccountNotice(message);void refresh();}}/>;
  if(user)return <div className="account-wall" data-account-id={user.id}>
    <PrivateWall key={user.id} user={user} onUnauthorized={expired} clientRef={client} accountControls={<div className="account-tools"><span title={user.email}>{user.name}的墙</span><button type="button" onClick={()=>setSettings(true)}>账号</button><button type="button" onClick={()=>void signOut()} disabled={leaving}>{leaving?"正在退出…":"退出登录"}</button></div>}/>
    {settings?<AccountSettings user={user} onClose={()=>setSettings(false)} onDeleted={deleted} ownerOnly={ownerOnly} icpNumber={runtime?.icpNumber} client={client.current}/>:null}
    {accountNotice?<div className="account-message" role="alert">{accountNotice}</div>:null}
  </div>;
  return <Login onSignedIn={signedIn} connectionError={error} notice={accountNotice||(!ownerOnly&&link.verified?(link.error?"验证链接已失效，请重新发送邮件。":"邮箱验证完成，请登录。"):"")} retry={()=>void refresh()} emailMode={runtime?.emailMode||"disabled"} ownerOnly={ownerOnly} icpNumber={runtime?.icpNumber}/>;
}
function PrivateWall({user,onUnauthorized,accountControls,clientRef}:{user:User;onUnauthorized:()=>void;accountControls:ReactNode;clientRef:{current:OfflineWall|null}}){
  const [source]=useState(()=>new OfflineWall({accountId:user.id,store:privateWallStore(user.id),fetcher:apiFetch}));
  const [status,setStatus]=useState<SyncState>(source.status),[conflictsOpen,setConflictsOpen]=useState(false),[error,setError]=useState("");
  useEffect(()=>{
    clientRef.current=source;
    const unsubscribe=source.subscribe(()=>{setStatus(source.status);if(source.status.phase==="unauthorized")onUnauthorized();});
    const online=()=>{void source.sync();};const offline=()=>{void source.sync();};
    window.addEventListener("online",online);window.addEventListener("offline",offline);
    return()=>{unsubscribe();source.close();if(clientRef.current===source)clientRef.current=null;window.removeEventListener("online",online);window.removeEventListener("offline",offline);};
  },[source,clientRef,onUnauthorized]);
  const label=status.phase==="offline"?(status.pending?`离线 · ${status.pending} 项已存本机`:"离线 · 已存本机"):status.phase==="syncing"?"正在同步":status.conflicts.length?`${status.conflicts.length} 项需核对`:status.pending?`${status.pending} 项待同步`:status.lastSync?"已同步":"正在打开墙面";
  async function resolve(id:string,choice:"local"|"remote",token:string){try{await source.resolve(id,choice,token);setError("");}catch(e){setError(e instanceof Error?e.message:"暂时无法处理，请重试。");}}
  return <>
    <Wall dataSource={source} syncLabel={label} accountControls={accountControls}/>
    {status.conflicts.length?<button className="sync-conflict-button" onClick={()=>setConflictsOpen(true)}>另一台设备也修改了 {status.conflicts.length} 条内容，点此核对</button>:null}
    {status.phase==="error"?<div className="account-message" role="alert">{status.message}<button onClick={()=>void source.sync()}>重试同步</button></div>:null}
    {conflictsOpen&&status.conflicts.length?<ConflictDialog onClose={()=>setConflictsOpen(false)}><h2>选择这条事项的内容</h2><p>两份修改都已保留在这台设备。确认后，将采用所选内容；其他事项继续同步。</p>{status.conflicts.map(conflict=><section className="sync-conflict" key={conflict.local.id}><h3>{conflict.local.title}</h3><div className="sync-comparison"><div><strong>这台设备的修改</strong><ConflictContent item={conflict.local}/><button onClick={()=>void resolve(conflict.local.id,"local",conflict.token)}>采用本机内容</button></div><div><strong>云端的内容</strong>{conflict.remote?<ConflictContent item={conflict.remote}/>:<p>云端没有这条事项</p>}<button onClick={()=>void resolve(conflict.local.id,"remote",conflict.token)}>采用云端内容</button></div></div></section>)}{error?<p role="alert">{error}</p>:null}</ConflictDialog>:null}
  </>;
}
function ConflictContent({item}:{item:import("../lib/wall-model").WallItem}){return <><p>{item.title}</p>{item.kind!=="layout"?<p className="sync-conflict-text">{item.note}</p>:<p>位置：{item.x}，{item.y}</p>}{item.kind==="paper"?<ol>{item.stages.map(stage=><li key={stage.id}>{stage.done?"✓ ":"○ "}{stage.text}</li>)}</ol>:null}{item.kind!=="layout"?<small>{item.archivedAt?"已归档":"未归档"}{item.kind==="paper"?` · 位置 ${item.x}，${item.y}`:""}</small>:null}</>;}
function ConflictDialog({children,onClose}:{children:ReactNode;onClose:()=>void}){const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{ref.current?.showModal();return()=>ref.current?.close();},[]);return <dialog ref={ref} className="account-settings sync-conflicts"><button className="sync-conflicts-close" aria-label="关闭同步核对" onClick={onClose}>×</button>{children}</dialog>;}
function Login({onSignedIn,connectionError,notice,retry,emailMode,ownerOnly,icpNumber}:{onSignedIn:()=>Promise<void>;connectionError:string;notice:string;retry:()=>void;emailMode:Runtime["emailMode"];ownerOnly:boolean;icpNumber?:string}){
  const [mode,setMode]=useState<"login"|"register"|"forgot"|"verify">("login"),[email,setEmail]=useState(""),[name,setName]=useState(""),[password,setPassword]=useState("");
  const [error,setError]=useState(""),[busy,setBusy]=useState(false),[showPassword,setShowPassword]=useState(false),[sent,setSent]=useState("");
  const submitting=useRef(false),register=mode==="register";
  const emailOnly=mode==="forgot"||mode==="verify";
  function switchMode(next:typeof mode){if(busy)return;setMode(next);setPassword("");setError("");setSent("");}
  async function submit(e:FormEvent){
    e.preventDefault();if(submitting.current)return;submitting.current=true;setBusy(true);setError("");
    try{
      setSent("");
      if(emailOnly){
        await request(mode==="forgot"?"request-password-reset":"send-verification-email",{email:email.trim(),...(mode==="forgot"?{redirectTo:await accountCallback("/account/reset")}:{callbackURL:await accountCallback("/account/verified")})});
        setSent(emailMode==="local-preview"?(mode==="forgot"?"如果这个邮箱已注册，重设密码邮件会出现在“本机验收邮件”页。真实邮箱不会收到，链接30分钟内有效。":"如果这个邮箱需要验证，验证邮件会出现在“本机验收邮件”页。真实邮箱不会收到，链接30分钟内有效。"):(mode==="forgot"?"已提交请求。如果这个邮箱已注册且符合发送条件，请查收重设密码邮件。链接30分钟内有效。":"已提交请求。如果这个邮箱需要验证且符合发送条件，请查收验证邮件。链接30分钟内有效。"));
      }else if(register){
        await request("sign-up/email",{email:email.trim(),password,name:name.trim(),callbackURL:await accountCallback("/account/verified")});
        setPassword("");setMode("verify");setSent(emailMode==="local-preview"?"如果这个邮箱可以注册，验证邮件会出现在“本机验收邮件”页。真实邮箱不会收到；验证后再回来登录。":"已提交注册请求。如果邮箱可以注册且符合发送条件，请查收验证邮件，验证后再回来登录。");
      }else{await request("sign-in/email",{email:email.trim(),password,rememberMe:true});setPassword("");await onSignedIn();}
    }catch(e){if(e instanceof AuthError&&e.code==="EMAIL_NOT_VERIFIED"){setMode("verify");setPassword("");}setError(e instanceof TypeError?"连接暂时中断，请检查网络后重试。":e instanceof Error?e.message:"暂时无法完成，请重试。");}
    finally{submitting.current=false;setBusy(false);}
  }
  return <AccountFrame icpNumber={icpNumber}>
    <section className="account-card" aria-labelledby="account-title">
      <span className="account-tape" aria-hidden="true"/>
      <p className="card-eyebrow">PAPER WALL / ACCESS <span>✳</span></p>
      <h2 id="account-title">{register?"写下新的开始":mode==="forgot"?"找回我的墙":mode==="verify"?"确认你的邮箱":"回到纸上"}</h2>
      <p className="account-description">{register?"从一张空白的纸开始。":mode==="forgot"?"重设密码，继续熟悉的计划。":mode==="verify"?"让这面墙，确实属于你。":"熟悉的计划，等你回来继续。"}</p>
      {ownerOnly?null:<p className="account-local-mail-note">{emailMode==="local-preview"?<>本机验收期间不向真实邮箱发送邮件。<br/>请到已打开的“本机验收邮件”页刷新查看。</>:emailMode==="ses"?"验证与重设密码链接会发送到你的邮箱，30分钟内有效。":"账号服务暂时不可用，请稍后重试。"}</p>}
      {ownerOnly?null:<div className="account-tabs" role="group" aria-label="选择登录或注册"><button type="button" aria-pressed={!register} onClick={()=>switchMode("login")} disabled={busy}>登录</button><button type="button" aria-pressed={register} onClick={()=>switchMode("register")} disabled={busy}>注册</button></div>}
      {connectionError?<div className="account-error" role="alert">{connectionError}<button type="button" onClick={retry}>重新连接</button></div>:null}
      {notice&&mode==="login"?<p className="account-notice" role="status">{notice}</p>:null}
      {sent?<p className="account-notice" role="status">{sent}</p>:null}
      <form onSubmit={e=>void submit(e)}>
        {register?<label className="account-field"><span>怎么称呼你</span><input name="name" autoComplete="nickname" placeholder="你的昵称" value={name} onChange={e=>setName(e.target.value)} required maxLength={40} disabled={busy}/></label>:null}
        <label className="account-field"><span>邮箱</span><input name="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={e=>setEmail(e.target.value)} required maxLength={254} disabled={busy}/></label>
        {!emailOnly?<label className="account-field"><span>密码 {register?<small>至少 10 个字符</small>:null}</span><div className="account-password"><input name="password" type={showPassword?"text":"password"} autoComplete={register?"new-password":"current-password"} value={password} onChange={e=>setPassword(e.target.value)} required minLength={register?10:1} maxLength={128} disabled={busy}/><button type="button" aria-label={showPassword?"隐藏密码":"显示密码"} aria-pressed={showPassword} onClick={()=>setShowPassword(v=>!v)}>{showPassword?"隐藏":"显示"}</button></div></label>:null}
        {error?<p className="account-error" role="alert">{error}</p>:null}
        <button className="account-submit primary" type="submit" disabled={busy||!!connectionError}>{busy?"正在处理…":register?"注册，验证我的邮箱":mode==="forgot"?"发送重设密码邮件":mode==="verify"?"重新发送验证邮件":"登录，回到我的墙"}<span aria-hidden="true">↗</span></button>
      </form>
      {ownerOnly?null:<div className="account-help"><button type="button" disabled={busy} onClick={()=>switchMode(emailOnly?"login":"forgot")}>{emailOnly?"返回登录":"忘记密码？"}</button>{mode==="login"?<button type="button" disabled={busy} onClick={()=>switchMode("verify")}>验证邮箱</button>:null}</div>}
      <p className="account-private">{ownerOnly?"仅供本人使用":"每个账号，都有各自的墙。"}</p>
    </section>
  </AccountFrame>;
}

function FilingLink({number}:{number?:string}){
  return number?<a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">{number}</a>:null;
}

function AccountFrame({children,icpNumber}:{children:ReactNode;icpNumber?:string}){
  const page=useRef<HTMLElement>(null);
  useEffect(()=>{
    const root=page.current;if(!root||!matchMedia("(pointer:fine)").matches||matchMedia("(prefers-reduced-motion:reduce)").matches)return;
    let x=root.clientWidth*.36,y=root.clientHeight*.42,tx=x,ty=y,frame=0;
    const paint=()=>{
      x+=(tx-x)*.13;y+=(ty-y)*.13;
      root.style.setProperty("--pointer-x",`${x}px`);root.style.setProperty("--pointer-y",`${y}px`);
      root.style.setProperty("--drift-x",`${((x/root.clientWidth)-.5)*92}px`);
      root.style.setProperty("--drift-y",`${((y/root.clientHeight)-.5)*58}px`);
      frame=Math.abs(tx-x)+Math.abs(ty-y)>.35?requestAnimationFrame(paint):0;
    };
    const move=(event:PointerEvent)=>{const box=root.getBoundingClientRect();tx=event.clientX-box.left;ty=event.clientY-box.top;if(!frame)frame=requestAnimationFrame(paint);};
    const leave=()=>{tx=root.clientWidth*.36;ty=root.clientHeight*.42;if(!frame)frame=requestAnimationFrame(paint);};
    root.addEventListener("pointermove",move,{passive:true});root.addEventListener("pointerleave",leave);
    return()=>{root.removeEventListener("pointermove",move);root.removeEventListener("pointerleave",leave);cancelAnimationFrame(frame);};
  },[]);
  return <main ref={page} className="account-page"><div className="account-ambient" aria-hidden="true"><span className="ambient-sheet sheet-one"/><span className="ambient-sheet sheet-two"/><span className="ambient-sheet sheet-three"/><span className="ambient-orbit orbit-one"/><span className="ambient-orbit orbit-two"/><span className="ambient-spark spark-one"/><span className="ambient-spark spark-two"/><span className="ambient-spark spark-three"/><span className="ambient-spark spark-four"/><span className="ambient-spark spark-five"/></div><AccountSky/><header className="account-header"><a className="brand" href="/" aria-label="纸上首页"><span className="brand-mark"><span/></span><span>纸上<span className="brand-dot">。</span></span></a><span className="preview-label"><span className="preview-spark" aria-hidden="true">✳</span> 我的私人事项墙</span></header>
    <section className="account-scene" aria-label="纸上介绍"><p className="scene-eyebrow"><span aria-hidden="true"/> A QUIETER PLACE TO BEGIN</p><h1>把想做的事，<br/><em>放在看得见的地方。</em></h1><p className="scene-caption">一个念头，一张纸。<br/>让每一步，都有可以落下的位置。</p><div className="scene-notes" aria-hidden="true"><div className="scene-note note-one"><i/><small>ONE THING AT A TIME</small><strong>今天的一小步</strong><span>○ &nbsp;把想法贴上墙</span><span>○ &nbsp;给计划留一点空白</span><em>take your time</em></div><div className="scene-note note-two"><i/><small>LITTLE STEPS, BIG THINGS</small><strong>想做的事</strong><span>一个念头</span><b>↓</b><span>一小步行动</span></div></div><p className="scene-signature">PAPER WALL <span>·</span> 让计划慢慢发生</p></section>{children}<footer className="account-footer"><span>把生活，慢慢安排好。</span>{icpNumber?<FilingLink number={icpNumber}/>:<span>纸上 · 私人事项墙</span>}</footer></main>;
}

function ResetPassword({token,onReturn}:{token:string;onReturn:(message:string)=>void}){
  const [password,setPassword]=useState(""),[again,setAgain]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const submitting=useRef(false);
  async function submit(event:FormEvent){event.preventDefault();if(submitting.current)return;if(password!==again){setError("两次填写的密码不一致。");return;}submitting.current=true;setBusy(true);setError("");
    try{await request("reset-password",{token,newPassword:password});setPassword("");setAgain("");if("BroadcastChannel" in window){const channel=new BroadcastChannel("paper-account-session");channel.postMessage("changed");channel.close();}onReturn("密码已更新，所有设备已退出，请用新密码登录。");}
    catch(e){setError(e instanceof Error?e.message:"暂时无法重设密码，请重试。");}finally{submitting.current=false;setBusy(false);}}
  return <AccountFrame><section className="account-card" aria-labelledby="reset-title"><span className="account-tape" aria-hidden="true"/><p className="card-eyebrow">A FRESH START <span>✳</span></p><h2 id="reset-title">重设我的密码</h2><p className="account-description">墙上的计划会保留，只换一把钥匙。</p>{token?<form onSubmit={event=>void submit(event)}><label className="account-field"><span>新密码<small>至少10个字符</small></span><input type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)} minLength={10} maxLength={128} required disabled={busy}/></label><label className="account-field"><span>再填写一次</span><input type="password" autoComplete="new-password" value={again} onChange={e=>setAgain(e.target.value)} minLength={10} maxLength={128} required disabled={busy}/></label>{error?<p className="account-error" role="alert">{error}</p>:null}<p className="account-description">更新后，所有设备都需要重新登录。</p><button type="submit" className="account-submit primary" disabled={busy}>{busy?"正在更新…":"保存新密码"}<span>↗</span></button></form>:<p className="account-error" role="alert">链接已失效或过期，请返回登录页重新发送找回密码邮件。</p>}<div className="account-help"><button type="button" disabled={busy} onClick={()=>onReturn("")}>返回登录</button></div></section></AccountFrame>;
}

function AccountSettings({user,onClose,onDeleted,ownerOnly,icpNumber,client}:{user:User;onClose:()=>void;onDeleted:()=>void;ownerOnly:boolean;icpNumber?:string;client:OfflineWall|null}){
  const dialog=useRef<HTMLDialogElement>(null),submitting=useRef(false);
  const [password,setPassword]=useState(""),[confirmation,setConfirmation]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  useEffect(()=>{const modal=dialog.current;modal?.showModal();return()=>modal?.close();},[]);
  async function exportWall(){if(submitting.current||!client)return;submitting.current=true;setBusy(true);setError("");try{
    const items=await client.snapshot();const contents=JSON.stringify({format:"paper-wall-export-v1",exportedAt:new Date().toISOString(),pendingSync:client.status.pending,items},null,2);
    if(nativeClient){const saved=await saveNativeExport(contents);setNotice(saved?"已保存导出文件，包含这台设备上尚未同步的修改。":"已取消导出。");return;}
    const url=URL.createObjectURL(new Blob([contents],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="paper-wall.json";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);setNotice("已发起下载，包含这台设备上尚未同步的修改。请确认文件已保存。");
  }catch(e){setError(e instanceof Error?e.message:"暂时无法导出。");}finally{submitting.current=false;setBusy(false);}}
  async function remove(event:FormEvent){event.preventDefault();if(submitting.current)return;submitting.current=true;setBusy(true);setError("");try{await request("delete-user",{password,confirmation});setPassword("");onDeleted();}catch(e){setError(e instanceof Error?e.message:"暂时无法注销账号。");}finally{submitting.current=false;setBusy(false);}}
  return <dialog ref={dialog} className="account-settings" aria-labelledby="settings-title" onCancel={event=>{event.preventDefault();if(!busy)onClose();}}><div className="settings-heading"><h2 id="settings-title">我的账号</h2><button type="button" onClick={onClose} disabled={busy} aria-label="关闭账号设置">×</button></div><p className="settings-email">{user.email}{ownerOnly?null:<small>邮箱已验证</small>}</p><section><h3>留一份自己的计划</h3><p>下载全部事项、归档和纸张位置，保存到自己的设备。</p><button type="button" className="settings-export" onClick={()=>void exportWall()} disabled={busy}>导出我的事项</button></section>{ownerOnly?<p><FilingLink number={icpNumber}/></p>:<section className="account-danger"><h3>注销账号</h3><p>账号和墙上的全部事项会被永久删除，无法撤回。请先确认已经保存需要的内容。</p><form onSubmit={event=>void remove(event)}><label className="account-field"><span>当前密码</span><input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required maxLength={128} disabled={busy}/></label><label className="account-field"><span>填写“注销”确认</span><input value={confirmation} onChange={e=>setConfirmation(e.target.value)} required maxLength={2} autoComplete="off" disabled={busy}/></label><button type="submit" className="settings-delete" disabled={busy||!password||confirmation!=="注销"}>{busy?"正在处理…":"永久注销账号与事项"}</button></form></section>}{error?<p className="account-error" role="alert">{error}</p>:null}{notice?<p className="account-notice" role="status">{notice}</p>:null}</dialog>;
}
