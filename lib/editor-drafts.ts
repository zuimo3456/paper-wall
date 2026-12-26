import {z} from "zod";
import {itemSchema, type SavedContentItem, type Paper} from "./wall-model.ts";

export type Fields={converting?:boolean;title:string;note:string;zone:string;color:Paper["color"];stages:Paper["stages"]};
const schema=z.object({
  savedAt:z.number(), converting:z.boolean().optional(), title:z.string(),note:z.string(),zone:z.string(),
  color:z.enum(["linen","butter","sage","rose"]),
  stages:z.array(z.object({id:z.string().uuid(),text:z.string(),done:z.boolean()})),
  original:z.object({revision:z.number(),updatedAt:z.number()}).passthrough().optional()
});
const prefix=(user:string)=>"paperwall.draft.v1:"+encodeURIComponent(user)+":";
export function eraseDrafts(user:string){
  const start=prefix(user);
  for(const key of Object.keys(localStorage))if(key.startsWith(start))localStorage.removeItem(key);
}

// Each writer owns a separate key. A second window cannot erase a more recent edit.
export function editorDraft(user:string, target:string, storage:Storage){
  const start=prefix(user)+target+":";
  const key=start+crypto.randomUUID();
  const latest=Object.keys(storage).filter(k=>k.startsWith(start)).map(k=>{
    const raw=storage.getItem(k);
    if(!raw)return null;
    try{
      const parsed=schema.parse(JSON.parse(raw));
      const {original,...fields}=parsed;
      let base:SavedContentItem|undefined;
      if(original){
        const {revision,updatedAt,...data}=original;
        const item=itemSchema.parse(data);
        if(item.kind==="layout"||item.id!==target)return null;
        base={...item,revision,updatedAt};
      }else if(target!=="new-paper"&&target!=="quick")return null;
      return {k,raw,fields,base};
    }catch{return null;}
  }).filter(x=>x!==null).sort((a,b)=>b.fields.savedAt-a.fields.savedAt)[0];
  function clearPrevious(){
    if(latest&&storage.getItem(latest.k)===latest.raw)storage.removeItem(latest.k);
  }
  return {
    latest,
    write(fields:Fields,original?:SavedContentItem){
      storage.setItem(key,JSON.stringify({...fields,original,savedAt:Date.now()}));
      clearPrevious();
    },
    clear(){storage.removeItem(key);clearPrevious();}
  };
}
