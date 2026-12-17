import {PaperwallBrand} from "../app/paperwall-brand";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {ArrowLeft,ArrowRight,Pause,Play} from "lucide-react";
import {mountOrbit} from "./paper-orbit";

const works = ["Helix","Bloom","Eclipse"];
function Sound(){
  const [playing,setPlaying]=useState(false);
  const audio=useRef<AudioContext|null>(null);
  useEffect(()=>()=>{void audio.current?.close();},[]);
  function toggle(){
    if(!audio.current){
      // Four slowly beating sine pairs, started only by an explicit click.
      const ctx=new AudioContext();
      audio.current=ctx;
      const master=ctx.createGain();
      master.gain.setValueAtTime(0,ctx.currentTime);
      master.gain.linearRampToValueAtTime(.026,ctx.currentTime+1.5);
      master.connect(ctx.destination);
      for(const f of [110,164.81,220,277.18,329.63,493.88]){
        for(const offset of [0,.12+f/2400]){
          const osc=ctx.createOscillator(),level=ctx.createGain();
          level.gain.value=110/f;
          osc.frequency.value=f+offset;
          osc.connect(level).connect(master);osc.start();
        }
      }
    }
    const ctx=audio.current;
    void (playing?ctx.suspend():ctx.resume()).then(()=>setPlaying(ctx.state==="running"));
  }
  return <button type="button" className="orbit-sound" aria-label={playing?"关闭环境音":"开启环境音"} aria-pressed={playing} onClick={toggle}>
    <span aria-hidden="true">{[6,14,20,10,16,7].map((height,i)=><i key={i} style={{height,animationDelay:-i*.23+"s"}}/>)}</span>
    Sound {playing?"on":"off"}
  </button>;
}

export default function AccountAtmosphere({children,filing}:{children:ReactNode;filing:ReactNode}){
  const [index,setIndex]=useState(0),[paused,setPaused]=useState(false);
  const halo=useRef<HTMLCanvasElement>(null);
  const host=useRef<HTMLDivElement>(null),art=useRef<ReturnType<typeof mountOrbit>|null>(null);
  useEffect(()=>{
    const orbit=mountOrbit(host.current!,halo.current!);
    art.current=orbit;
    return ()=>{orbit.dispose();art.current=null;};
  },[]);
  useEffect(()=>{art.current?.setVariant(index);},[index]);
  useEffect(()=>{art.current?.pause(paused);},[paused]);
  const step=(direction:number)=>setIndex(i=>(i+works.length+direction)%works.length);
  return <main className="account-page" data-orbit={index} data-paused={paused}>
    <header className="account-header">
      <a className="orbit-logo" href="/" aria-label="纸上paperwall 首页"><PaperwallBrand/></a>
      <Sound/>
    </header>
    <section className="orbit-gallery" aria-label="交互纸雕">
      <div className="orbit-halo" aria-hidden="true"><canvas ref={halo}/></div>
      <div className="orbit-object" ref={host} role="img" aria-label={works[index]+" · 拖动旋转纸雕"}/>
      <div className="orbit-controls">
        <div className="orbit-nav">
          <button type="button" aria-label="上一件纸雕" onClick={()=>step(-1)}><ArrowLeft/></button>
          <button type="button" aria-label="下一件纸雕" onClick={()=>step(1)}><ArrowRight/></button>
        </div>
        <div className="orbit-title" aria-live="polite"><span key={index}>{works[index]}</span><small>0{index+1} <b>/</b> 03</small></div>
        <button type="button" className="orbit-pause" aria-label={paused?"播放动效":"暂停动效"} onClick={()=>setPaused(v=>!v)}>{paused?<Play/>:<Pause/>}</button>
      </div>
    </section>
    {children}
    <footer className="account-footer">{filing}</footer>
  </main>;
}