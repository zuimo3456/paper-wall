import type {SyncState} from "./offline-wall";

export function syncLabel(status:SyncState){
  if(status.phase==="unauthorized")return "登录已失效";
  if(status.phase==="error")return "同步失败";
  if(status.phase==="offline")return status.pending?"离线 · "+status.pending+" 项已存本机":"离线 · 已存本机";
  if(status.conflicts.length)return status.conflicts.length+" 项需核对";
  if(status.phase==="syncing")return "正在同步";
  if(status.pending)return status.pending+" 项待同步";
  return status.lastSync?"已同步":"正在打开墙面";
}
