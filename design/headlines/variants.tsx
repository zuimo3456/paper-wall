import React from "react";
import {ArrowUpRight,LayoutGrid, RotateCcw} from "lucide-react";
import {PaperwallBrand} from "../../app/paperwall-brand";

// Original block lettering. Each turn exposes a darker reverse or a lit cut edge.
function Fold(){
  return <svg className="folded" viewBox="0 0 243 110" aria-hidden="true">
    <g fill="url(#face)">
      <path d="M6 45L27 7L43 5L21 43Z"/>
      <path fill="url(#turn)" d="M6 45L40 33L36 46L13 54Z"/>
      <path d="M5 74L34 25L50 20L21 69Z"/>
      <path fill="url(#turn)" d="M5 74L42 60L40 73L12 83Z"/>
      <path d="M5 95L41 81L39 94L3 108Z"/>
    </g>
    <g fill="url(#face)">
      <path fill="url(#turn)" d="M47 89L78 74L80 86L56 102L47 103Z"/>
      <path d="M47 103L51 20L66 16L62 94Z"/>
      <path fill="url(#turn)" d="M50 36L51 20L108 4L105 18Z"/>
      <path d="M53 52L110 40L108 54L52 65Z"/>
      <path fill="url(#edge)" d="M73 27L87 23L94 68L108 98L91 102L79 70Z"/>
      <path fill="url(#turn)" d="M91 102L115 73L110 97Z"/>
    </g>
    <g fill="url(#face)">
      <path fill="url(#turn)" d="M167 46L222 32L218 48L166 60Z"/>
      <path d="M156 94L163 9L182 4L174 94Z"/>
      <path d="M123 88H238L227 103H119Z"/>
      <path fill="url(#turn)" d="M227 103L238 88L233 102Z"/>
    </g>
  </svg>;
}
const ideas=[
  ["A","极简留白",<><span>把想法<span className="punct">，</span></span><span>贴在纸上<i/></span></>],
  ["B","纸页拼贴",<><span>把想法，</span><span>贴在<b className="slip">纸上</b></span></>],
  ["C","冰蓝琉璃",<><span className="lead">把想法，贴在</span><span className="ice"><b>纸上</b></span></>],
  ["D","时装刊头",<><span className="latin">Ideas on</span><span className="latin"><em>paper.</em></span><span className="translation">把想法，贴在纸上</span></>],
  ["E","星轨",<><span>把<b className="focus">想法<i/></b></span><span>贴在纸上</span></>],
  ["F","折纸构成",<><span className="lead">把想法，贴在</span><Fold/></>],
] as const;

export function Board(){
  return <>
    <svg width="0" height="0" className="paints" aria-hidden="true"><defs>
      <linearGradient id="face" x1="0" y1="0" x2=".22" y2="1"><stop stopColor="#fff"/><stop offset=".54" stopColor="#fffbf3"/><stop offset="1" stopColor="#c1ccf4"/></linearGradient>
      <linearGradient id="turn" x1="0" y1=".8" x2="1" y2=".1"><stop stopColor="#bc4825"/><stop offset=".54" stopColor="#ff8852"/><stop offset="1" stopColor="#ffdab1"/></linearGradient>
      <linearGradient id="edge"><stop stopColor="#adbae2"/><stop offset=".48" stopColor="#fff8ec"/><stop offset="1" stopColor="#f9c6a8"/></linearGradient>
    </defs></svg>
    <div id="overview">
      <div className="mast">
        <div className="brand" aria-label="paperwall"><PaperwallBrand/></div>
        <span className="sep"/>标题选稿
        <button data-replay=""><RotateCcw size={16}/>重播动效</button>
      </div>
      <div className="set">
        {ideas.map(([id,name,content])=>
          <button className="choice" key={id} data-id={id} aria-label={id+" "+name+"，查看完整首屏"}>
            <span className="mat"><span className={"art version-"+id}>{content}</span></span>
            <span className="label"><b>{id}</b>{name}<ArrowUpRight size={17}/></span>
          </button>)}
      </div>
      <div className="note">点击任一方案查看官网首屏<span/>使用 ← → 切换，Esc 返回</div>
    </div>
    <div className="switcher" hidden>
      <button id="all" aria-label="返回全部方案"><LayoutGrid size={17}/><span>全部</span></button>
      {ideas.map(([id,name])=><button key={id} data-id={id} aria-label={id+" "+name} title={name}>{id}</button>)}
      <button data-replay="" aria-label="重播动效"><RotateCcw size={16}/></button>
    </div>
  </>;
}
