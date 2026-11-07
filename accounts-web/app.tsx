import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import Wall from "../app/wall";
type User={id:string;name:string;email:string};
type AuthResponse={user?:User;code?:string;[key:string]:unknown}|null;
const messages:Record<string,string>={
  INVALID_EMAIL_OR_PASSWORD:"邮箱或密码不正确，请再核对一下。",
  USER_ALREADY_EXISTS:"这个邮箱已经注册过，可以直接登录。",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:"这个邮箱已经注册过，可以直接登录。",
  PASSWORD_TOO_SHORT:"密码至少需要 10 个字符。",PASSWORD_TOO_LONG:"密码最多 128 个字符。",
  INVALID_EMAIL:"请填写有效的邮箱地址。",TOO_MANY_REQUESTS:"操作有点频繁，请稍等片刻再试。",
};
async function request(path:string,body?:unknown){
  const response=await fetch(`/api/auth/${path}`,{method:body===undefined?"GET":"POST",credentials:"same-origin",cache:"no-store",...(body===undefined?{}:{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})});
  const data=await response.json() as AuthResponse;
  if(!response.ok)throw new Error(messages[data?.code||""]||(response.status===429?messages.TOO_MANY_REQUESTS:"暂时无法完成，请检查输入后重试。"));
  return data;
}
export default function AccountsApp(){
  const [user,setUser]=useState<User|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
  const [leaving,setLeaving]=useState(false),[accountNotice,setAccountNotice]=useState("");
  const sequence=useRef(0),channel=useRef<BroadcastChannel|null>(null);
  const refresh=useCallback(async()=>{
    const current=++sequence.current;
    try{const data=await request("get-session");if(current!==sequence.current)return;setUser(data?.user??null);setError("");}
    catch{if(current!==sequence.current)return;setUser(null);setError("暂时连接不到本机服务，请确认内测服务仍在运行。再试一次即可。");}
    finally{if(current===sequence.current)setLoading(false);}
  },[]);
  const expired=useCallback(()=>{++sequence.current;setUser(null);setLoading(false);setAccountNotice("登录状态已失效，请重新登录。");},[]);
  useEffect(()=>{
    void refresh();const visible=()=>{if(document.visibilityState==="visible")void refresh();};
    window.addEventListener("focus",visible);document.addEventListener("visibilitychange",visible);
    if("BroadcastChannel" in window){const c=new BroadcastChannel("paper-account-session");channel.current=c;c.onmessage=()=>{++sequence.current;setUser(null);setLoading(true);void refresh();};}
    return()=>{++sequence.current;window.removeEventListener("focus",visible);document.removeEventListener("visibilitychange",visible);channel.current?.close();channel.current=null;};
  },[refresh]);
  async function signedIn(){setAccountNotice("");await refresh();channel.current?.postMessage("changed");}
  async function signOut(){
    setLeaving(true);setAccountNotice("");
    try{await request("sign-out",{});++sequence.current;setUser(null);channel.current?.postMessage("changed");}
    catch{setAccountNotice("暂时无法退出，请检查服务后重试。");}
    finally{setLeaving(false);}
  }
  if(loading)return <main className="account-loading"><span className="loading-paper" aria-hidden="true"/><p role="status">正在打开你的墙…</p></main>;
  if(user)return <div className="account-wall" data-account-id={user.id}>
    <Wall key={user.id} onUnauthorized={expired} accountControls={<div className="account-tools"><span title={user.email}>{user.name}的墙</span><button type="button" onClick={()=>void signOut()} disabled={leaving}>{leaving?"正在退出…":"退出登录"}</button></div>}/>
    {accountNotice?<div className="account-message" role="alert">{accountNotice}</div>:null}
  </div>;
  return <Login onSignedIn={signedIn} connectionError={error} notice={accountNotice} retry={()=>void refresh()}/>;
}
function Login({onSignedIn,connectionError,notice,retry}:{onSignedIn:()=>Promise<void>;connectionError:string;notice:string;retry:()=>void}){
  const [mode,setMode]=useState<"login"|"register">("login"),[email,setEmail]=useState(""),[name,setName]=useState(""),[password,setPassword]=useState("");
  const [error,setError]=useState(""),[busy,setBusy]=useState(false),[showPassword,setShowPassword]=useState(false);
  const submitting=useRef(false),register=mode==="register";
  function switchMode(next:typeof mode){if(busy)return;setMode(next);setPassword("");setError("");}
  async function submit(e:FormEvent){
    e.preventDefault();if(submitting.current)return;submitting.current=true;setBusy(true);setError("");
    try{
      await request(register?"sign-up/email":"sign-in/email",{email:email.trim(),password,...(register?{name:name.trim()}:{}),rememberMe:true});
      setPassword("");await onSignedIn();
    }catch(e){setError(e instanceof TypeError?"连接暂时中断，请确认本机服务仍在运行。":e instanceof Error?e.message:"暂时无法完成，请重试。");}
    finally{submitting.current=false;setBusy(false);}
  }
  return <main className="account-page">
    <header className="account-header"><a className="brand" href="/" aria-label="纸上首页"><span className="brand-mark"><span/></span><span>纸上<span className="brand-dot">。</span></span></a><span className="preview-label">本机内测 · 01</span></header>
    <section className="account-scene" aria-label="纸上介绍">
      <p className="scene-eyebrow">A LITTLE SPACE, JUST FOR YOU.</p>
      <h1>留一面墙，<br/>给正在发生的生活。</h1>
      <p className="scene-caption">把事情写下来，把下一步看清楚。<br/>不着急，一件一件慢慢来。</p>
      <div className="scene-notes" aria-hidden="true"><div className="scene-note note-one"><i/><small>ONE THING AT A TIME</small><strong>今天的一小步</strong><span>○ &nbsp;把想法贴上墙</span><span>○ &nbsp;给计划留一点空白</span><em>take your time</em></div><div className="scene-note note-two"><i/><small>LITTLE STEPS, BIG THINGS</small><strong>想做的事</strong><span>一个念头</span><b>↓</b><span>一小步行动</span></div></div>
    </section>
    <section className="account-card" aria-labelledby="account-title">
      <span className="account-tape" aria-hidden="true"/>
      <p className="card-eyebrow">YOUR LITTLE CORNER <span>✳</span></p>
      <h2 id="account-title">{register?"拥有自己的墙":"打开我的墙"}</h2>
      <p className="account-description">{register?"从一张空白的纸开始。":"熟悉的计划，等你回来继续。"}</p>
      <div className="account-tabs" role="group" aria-label="选择登录或注册"><button type="button" aria-pressed={!register} onClick={()=>switchMode("login")} disabled={busy}>登录</button><button type="button" aria-pressed={register} onClick={()=>switchMode("register")} disabled={busy}>注册</button></div>
      {connectionError?<div className="account-error" role="alert">{connectionError}<button type="button" onClick={retry}>重新连接</button></div>:null}
      {notice?<p className="account-notice" role="status">{notice}</p>:null}
      <form onSubmit={e=>void submit(e)}>
        {register?<label className="account-field"><span>怎么称呼你</span><input name="name" autoComplete="nickname" placeholder="你的昵称" value={name} onChange={e=>setName(e.target.value)} required maxLength={40} disabled={busy}/></label>:null}
        <label className="account-field"><span>邮箱</span><input name="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={e=>setEmail(e.target.value)} required maxLength={254} disabled={busy}/></label>
        <label className="account-field"><span>密码 {register?<small>至少 10 个字符</small>:null}</span><div className="account-password"><input name="password" type={showPassword?"text":"password"} autoComplete={register?"new-password":"current-password"} value={password} onChange={e=>setPassword(e.target.value)} required minLength={register?10:1} maxLength={128} disabled={busy}/><button type="button" aria-label={showPassword?"隐藏密码":"显示密码"} aria-pressed={showPassword} onClick={()=>setShowPassword(v=>!v)}>{showPassword?"隐藏":"显示"}</button></div></label>
        {error?<p className="account-error" role="alert">{error}</p>:null}
        <button className="account-submit primary" type="submit" disabled={busy||!!connectionError}>{busy?"正在打开…":register?"注册，贴下第一张纸":"登录，回到我的墙"}<span aria-hidden="true">↗</span></button>
      </form>
      <p className="account-private">每个账号，都有各自的墙。</p>
      <p className="account-preview-note">本轮仅核验账号与独立墙面，<br/>暂未开放邮件验证和找回密码。</p>
    </section>
    <footer className="account-footer"><span>把生活，慢慢安排好。</span><span>纸上 · 私人事项墙</span></footer>
  </main>;
}
