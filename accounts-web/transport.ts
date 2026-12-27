export const nativeClient=import.meta.env.VITE_PAPER_NATIVE==="1";
type NativeReply={status:number;body:string};
type NativeInfo={apiOrigin:string;channel:"preview"|"production"|"beta"};
type Invoke=<T>(command:string,args?:Record<string,unknown>)=>Promise<T>;
let loaded:Promise<Invoke>|undefined,info:Promise<NativeInfo>|undefined;
const invoke=()=>loaded??=import("@tauri-apps/api/core").then(api=>api.invoke);

export async function accountCallback(path:"/account/verified"|"/account/reset"){
  if(!nativeClient)return location.origin+path;
  info??=invoke().then(call=>call<NativeInfo>("native_info"));
  return (await info).apiOrigin+path;
}

export async function apiFetch(path:string,init:RequestInit={}):Promise<Response>{
  if(!nativeClient)return fetch(path,init);
  if(init.signal?.aborted)throw init.signal.reason;
  try{
    const call=await invoke();
    const reply=await call<NativeReply>("api_request",{request:{
      path,method:init.method??"GET",body:typeof init.body==="string"?init.body:null,
      expectedAccountId:new Headers(init.headers).get("X-Paper-Account-Id"),
    }});
    return new Response(reply.body,{status:reply.status,headers:{"Content-Type":"application/json"}});
  }catch(error){
    const failure=error as {kind?:string};
    if(failure?.kind==="network")throw new TypeError("Network unavailable");
    if(failure?.kind==="storage")throw new Error("无法访问系统登录凭据，请检查设备解锁状态后重试。");
    throw new Error("客户端暂时无法完成请求，请重试。");
  }
}

export async function saveNativeExport(contents:string):Promise<boolean>{
  const call=await invoke();return call<boolean>("export_wall",{contents});
}
