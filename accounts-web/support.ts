import {itemSchema,withoutServerFields,type SavedItem} from "../lib/wall-model.ts";
import type {SyncState} from "./offline-wall";

export function recoveryCopy(saved:SavedItem){
  const item=itemSchema.parse(withoutServerFields(saved));
  if(item.kind==="layout")throw new Error("不支持恢复布局");
  const now=Date.now();
  const title=item.title.length<=116?item.title+"（恢复）":item.title;
  const copy={...item,id:crypto.randomUUID(),title,createdAt:now,archivedAt:now};
  if(copy.kind==="paper")copy.stages=copy.stages.map(stage=>({...stage,id:crypto.randomUUID()}));
  return itemSchema.parse(copy);
}

// Only user-entered text and a fixed diagnostic allowlist can leave this panel.
export function feedbackText(category:string,body:string,native:boolean,status?:SyncState,beta=false){
  const report=[category,body.trim()];
  const phases={ready:"就绪",offline:"离线",syncing:"同步中",error:"失败",conflict:"需核对",unauthorized:"登录失效"};
  if(status)report.push("", "paperwall "+(beta?(import.meta.env?.VITE_PAPER_BETA_VERSION||"0.2.0")+" Beta":"0.1.8")+" · "+(native?"客户端":"网页"),
    "同步状态 "+phases[status.phase]+" · 待同步 "+status.pending+" · 冲突 "+status.conflicts.length);
  return report.join("\n");
}
