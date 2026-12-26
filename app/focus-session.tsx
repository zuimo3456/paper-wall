import {useLayoutEffect,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,Check,Focus,Undo2,X} from "lucide-react";
import type {Paper,SavedItem} from "../lib/wall-model";
import "./focus-session.css";

type Sheet=Paper & SavedItem;
type Props={
  papers:Sheet[];pending:Set<string>;close:()=>void;create:()=>void;
  toggle:(paper:Sheet,stage:string)=>Promise<boolean>;
};

function CurrentStep({paper,busy,toggle}:{paper:Sheet;busy:boolean;toggle:Props["toggle"]}){
  const ref=useRef<HTMLElement>(null);
  const [last,setLast]=useState("");
  const [failed,setFailed]=useState(false);
  const [working,setWorking]=useState(false);
  const next=paper.stages.find(s=>!s.done);
  const previous=paper.stages.find(s=>s.id===last&&s.done);
  const done=paper.stages.filter(s=>s.done).length;
  useLayoutEffect(()=>{
    const node=ref.current;
    if(!node||matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    const target=node.getBoundingClientRect();
    const source=document.querySelector('.wall-plane [data-paper-id="'+CSS.escape(paper.id)+'"]:not(.zone-hidden)')?.getBoundingClientRect();
    const visible=source&&source.right>0&&source.bottom>0&&source.left<innerWidth&&source.top<innerHeight;
    const dx=visible?source.left-target.left+(source.width-target.width)/2:0;
    const dy=visible?source.top-target.top+(source.height-target.height)/2:30;
    const animation=node.animate([
      {opacity:0,transform:"translate("+dx+"px,"+dy+"px) scale("+(visible?source.width/target.width:.94)+") rotate(-2deg)"},
      {opacity:1,transform:"none"}
    ],{duration:510,easing:"cubic-bezier(.18,.78,.17,1)"});
    return ()=>animation.cancel();
  },[paper.id]);

  async function change(id:string,undo=false){
    if(working||busy)return;
    setWorking(true);setFailed(false);
    try{
      if(await toggle(paper,id))setLast(undo?"":id);
      else setFailed(true);
    }catch{setFailed(true);}
    finally{setWorking(false);}
  }
  return <article ref={ref} className={"now-sheet "+paper.color}>
    <div className="now-meta"><span>{paper.zone||"流程纸"}</span><span>{done} / {paper.stages.length}</span></div>
    <div className="now-track"><i style={{width:done/paper.stages.length*100+"%"}}/></div>
    <h2>{paper.title}</h2>
    {paper.note&&<p>{paper.note}</p>}
    <div className="now-task" aria-live="polite">
      <small>{next?"下一步":"全部完成"}</small>
      <strong key={next?.id??"finished"}>{next?.text??"这张纸上的事都做完了。"}</strong>
    </div>
    <div className="now-actions">
      {next?<button disabled={working||busy} className="now-primary" onClick={()=>void change(next.id)}><Check size={16}/>完成这一步</button>:<Check size={24}/>}
      {previous&&<button disabled={working||busy} onClick={()=>void change(previous.id,true)} title={"撤销 · "+previous.text}><Undo2 size={15}/>撤销</button>}
    </div>
    {failed&&<small role="alert">未能保存，请返回纸墙核对。</small>}
  </article>;
}

// The wall stays mounted with its original camera, folds and paper positions.
export function FocusSession({papers,pending,close,create,toggle}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const [ids,setIds]=useState<string[]>([]);
  const [started,setStarted]=useState(false);
  const selected=ids.flatMap(id=>papers.filter(p=>p.id===id));
  const active=started&&selected.length>0;
  useLayoutEffect(()=>{
    const node=dialog.current!;
    node.showModal();
    return ()=>node.close();
  },[]);
  function choose(id:string){
    const live=selected.map(p=>p.id);
    setIds(live.includes(id)?live.filter(i=>i!==id):[...live,id]);
  }
  return <dialog ref={dialog} className={"now-dialog"+(active?" now-active":"")} onCancel={e=>{e.preventDefault();close();}} aria-label="此刻">
    <div className="now-panel">
      <header>
        {active?<button onClick={()=>setStarted(false)}><ArrowLeft size={16}/>重新选择</button>:<span><Focus size={21}/>此刻</span>}
        <button onClick={close} aria-label="返回纸墙">{active&&"返回纸墙"}<X size={18}/></button>
      </header>
      {active?<div className="now-spread">
        {selected.map(p=><CurrentStep key={p.id} paper={p} busy={pending.has(p.id)} toggle={toggle}/>)}
      </div>:<>
        <h2>现在想专心做什么？</h2>
        <p>{papers.length?"选 1 到 3 张计划，只看各自的下一步。":"先贴一张计划，再来这里专注。"}</p>
        <div className="now-options">
          {papers.map(p=>{
            const order=selected.findIndex(s=>s.id===p.id);
            const task=p.stages.find(s=>!s.done);
            return <button key={p.id} className={p.color} onClick={()=>choose(p.id)}
              aria-pressed={order>=0} disabled={order<0&&selected.length>=3}>
              <i/><span><b>{p.title}</b><small>{p.zone?p.zone+" · ":""}{task?.text??"已完成"}</small></span>
              <em>{order>=0?order+1:""}</em>
            </button>;
          })}
        </div>
        <footer>{papers.length?<><span>已选 {selected.length} / 3</span>
          <button className="now-primary" disabled={!selected.length} onClick={()=>setStarted(true)}>开始专注<ArrowRight size={16}/></button>
        </>:<button className="now-primary" onClick={create}>贴一张纸<ArrowRight size={16}/></button>}</footer>
      </>}
    </div>
  </dialog>;
}
