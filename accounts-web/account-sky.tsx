import {useEffect,useRef} from "react";

type Grain={x:number;y:number;size:number;phase:number;pink:boolean;px:number;py:number};
const fraction=(value:number)=>value-Math.floor(value);

export default function AccountSky(){
  const canvasRef=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=canvasRef.current,root=canvas?.parentElement,context=canvas?.getContext("2d");
    if(!canvas||!root||!context)return;
    const coarse=matchMedia("(pointer:coarse)").matches;
    const reduced=matchMedia("(prefers-reduced-motion:reduce)").matches;
    const count=coarse?55:130,grains:Grain[]=Array.from({length:count},(_,index)=>{
      const x=fraction((index+1)*.61803398875),y=fraction((index+1)*.75487766625);
      return {x,y,size:1.5+fraction(index*.317)*2.8,phase:index*.71,pink:index%7===0,px:0,py:0};
    });
    let width=0,height=0,frame=0,last=0;
    const pointer={x:0,y:0,active:false};
    function resize(){
      width=canvas!.clientWidth;height=canvas!.clientHeight;
      const ratio=Math.min(coarse?1.5:2,devicePixelRatio||1);
      canvas!.width=Math.round(width*ratio);canvas!.height=Math.round(height*ratio);
      context!.setTransform(ratio,0,0,ratio,0,0);
      for(const grain of grains){grain.px=grain.x*width;grain.py=grain.y*height;}
    }
    function draw(time:number){
      if(!width||!height)return;
      context!.clearRect(0,0,width,height);
      for(let index=0;index<grains.length;index++){
        const grain=grains[index];
        const flowX=Math.sin(time*.00047+grain.phase)*13+Math.sin(grain.y*12+time*.00024)*13;
        const flowY=(time*(.008+grain.size*.003)+Math.cos(time*.00043+grain.phase)*12)%(height+80)-40;
        const baseX=grain.x*width+flowX,baseY=(grain.y*height+flowY+height+80)%(height+80)-40;
        let targetX=baseX,targetY=baseY;
        if(pointer.active){
          const dx=baseX-pointer.x,dy=baseY-pointer.y,distance=Math.hypot(dx,dy),reach=190;
          if(distance<reach){const force=(1-distance/reach)**2;
            targetX+=(dx/(distance||1)*54-dy/(distance||1)*27)*force;
            targetY+=(dy/(distance||1)*54+dx/(distance||1)*27)*force;
          }
        }
        if(Math.abs(grain.py-targetY)>height*.7){grain.px=targetX;grain.py=targetY;}
        grain.px+=(targetX-grain.px)*.13;grain.py+=(targetY-grain.py)*.13;
        const pink=grain.pink;
        context!.fillStyle=pink?"rgba(243,67,139,.76)":index%3===0?"rgba(255,255,255,.85)":"rgba(38,139,205,.53)";
        context!.beginPath();context!.arc(grain.px,grain.py,grain.size,0,Math.PI*2);context!.fill();
        if(index%6===0){
          context!.strokeStyle=pink?"rgba(243,67,139,.25)":"rgba(255,255,255,.43)";
          context!.lineWidth=1;context!.beginPath();context!.moveTo(grain.px-11,grain.py+4);context!.lineTo(grain.px-2,grain.py+1);context!.stroke();
        }
      }
      for(let index=0;index<17;index++){
        const x=fraction((index+1)*.41176)*width+Math.sin(time*.00032+index)*15;
        const y=fraction((index+1)*.73205)*height+Math.cos(time*.00034+index)*14;
        const dx=x-pointer.x,dy=y-pointer.y,distance=Math.hypot(dx,dy);
        const push=pointer.active&&distance<260?(1-distance/260)*60:0;
        const px=x+(dx/(distance||1))*push,py=y+(dy/(distance||1))*push;
        const size=index%4===0?24:13;
        context!.save();context!.translate(px,py);context!.rotate(Math.sin(time*.0005+index)*.25+index*.7);
        context!.fillStyle=index%5===0?"rgba(255,101,163,.22)":"rgba(255,255,255,.32)";
        context!.strokeStyle=index%5===0?"rgba(243,67,139,.39)":"rgba(71,164,214,.32)";
        context!.lineWidth=1;context!.fillRect(-size/2,-size*.7,size,size*1.4);context!.strokeRect(-size/2,-size*.7,size,size*1.4);
        context!.restore();
      }
    }
    function tick(time:number){frame=0;if(document.hidden)return;if(!coarse||time-last>30){draw(time);last=time;}if(!reduced)frame=requestAnimationFrame(tick);}
    const move=(event:PointerEvent)=>{const box=root!.getBoundingClientRect();pointer.x=event.clientX-box.left;pointer.y=event.clientY-box.top;pointer.active=true;};
    const leave=()=>{pointer.active=false;};
    resize();if(reduced)draw(0);else frame=requestAnimationFrame(tick);
    if(!coarse&&!reduced){root.addEventListener("pointermove",move,{passive:true});root.addEventListener("pointerleave",leave);}
    window.addEventListener("resize",resize);
    const visibility=()=>{if(!document.hidden&&!reduced&&!frame)frame=requestAnimationFrame(tick);};
    document.addEventListener("visibilitychange",visibility);
    return()=>{cancelAnimationFrame(frame);document.removeEventListener("visibilitychange",visibility);window.removeEventListener("resize",resize);root.removeEventListener("pointermove",move);root.removeEventListener("pointerleave",leave);};
  },[]);
  return <canvas ref={canvasRef} className="account-sky" aria-hidden="true"/>;
}
