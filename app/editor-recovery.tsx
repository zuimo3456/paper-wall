import {useState} from "react";
import type {SavedContentItem} from "../lib/wall-model";
import {editorDraft,type Fields} from "../lib/editor-drafts";

export function useQuickDraft(user?:string){
  const [file]=useState(()=>{
    if(!user)return null;
    try{return editorDraft(user,"quick",localStorage);}catch{return null;}
  });
  const [value,setValue]=useState(file?.latest?.fields.title??"");
  const [failed,setFailed]=useState(false);
  function change(title:string){
    setValue(title);
    if(!user)return;
    try{
      if(!file)throw new Error();
      if(title)file.write({title,note:"",zone:"",color:"linen",stages:[]});
      else file.clear();
      setFailed(false);
    }catch{setFailed(true);}
  }
  return {value,change,failed};
}

export function useRecovery(user:string|undefined, original:SavedContentItem|undefined, blank:Fields,onClose:()=>void,busy:boolean,seedFile?:ReturnType<typeof editorDraft>|null){
  const [file]=useState(()=>{
    if(seedFile)return seedFile;
    if(!user)return null;
    try{return editorDraft(user,original?.id??"new-paper",localStorage);}
    catch{return null;}
  });
  const [initial]=useState(()=>file?.latest?.fields??blank);
  const [fields,setFields]=useState<Fields>(initial);
  const [base]=useState(()=>file?.latest?.base??original);
  const [failed,setFailed]=useState(seedFile===null);
  const [discard,setDiscard]=useState(false);
  const dirty=seedFile!==undefined || !!file?.latest || fields!==initial;
  const restored=!!file?.latest && fields===initial;
  function set(next:Fields){
    setFields(next);
    if(!user)return;
    if(!file){setFailed(true);return;}
    try{file.write(next,base);setFailed(false);}
    catch{setFailed(true);}
  }
  function clear(){
    try{file?.clear();return true;}
    catch{setFailed(true);return false;}
  }
  const status=failed?"本机草稿保存失败，请先复制文字或提交修改":restored?"已恢复本机草稿 · "+new Date(file!.latest!.fields.savedAt).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"草稿已存本机";
  const banner=user&&dirty?<div className={failed?"draft-line warning":"draft-line"}>
    <span role="status">{discard?"确定放弃这份草稿？":status}</span>
    {discard?<><button type="button" disabled={busy} onClick={()=>setDiscard(false)}>取消</button><button type="button" disabled={busy} onClick={()=>{if(clear())onClose();}}>确认放弃</button></>:null}
    {!discard&&<button type="button" disabled={busy} onClick={()=>setDiscard(true)}>放弃草稿</button>}
  </div>:null;
  return {fields,set,base,dirty,failed,clear,banner,discard,restored};
}
