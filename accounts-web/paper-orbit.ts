import {createCorona} from "./corona";

// A stack of leaves swept around a closed curve. Each blade has its own
// local frame; only the four corners are transformed on the CPU.
type V = [number,number,number];
type Leaf = {corners:V[];depth:number;angle:number;normal:V;half?:-1|1};
export type PaperEdition = {fragment:string;duration:number};
const {sin,cos,PI}=Math;
const N=176;
const blend=(a:number,b:number,u:number)=>a+(b-a)*u;
const along=(a:V,b:V,m:number):V=>[a[0]+m*b[0],a[1]+m*b[1],a[2]+m*b[2]];
const turn=([x,y,z]:V,p:number,q:number,r:number):V=>{
  const a=y*cos(p)-z*sin(p),b=y*sin(p)+z*cos(p);
  const c=x*cos(q)+b*sin(q);
  return [c*cos(r)-a*sin(r),c*sin(r)+a*cos(r),b*cos(q)-x*sin(q)];
};
function geometry(time:number,x:number,y:number,mix:number[],intro:number,pleated:boolean){
  const [helix,bloom,eclipse]=mix;
  const unfurl=1-helix*helix-bloom*bloom-eclipse*eclipse;
  const p=.68*helix+.28*bloom+1.08*eclipse+.105*sin(time*.34)+y;
  const q=.31*cos(time*.25)+x;
  const open=pleated?1-Math.pow(1-intro,3):intro;
  const r=-.44+.12*sin(time*.29)+.3*eclipse+.72*(1-open);
  // Two ends of a fan separate, then meet at the far side of the loop.
  const t=Math.min(1,intro/.92);
  const spread=pleated?.115+.885*t*t*(6+t*(-8+3*t)):1;
  const leaves:Leaf[]=[];
  for(let i=0;i<N;i++){
    const rest=2*PI*i/N;
    const a=PI+(rest-PI)*spread, s=sin(a),c=cos(a);
    const lobe=cos(3*a-time*.36),pulse=sin(2*a+time*.4);
    const radius=1.03+helix*.085*pulse+bloom*.24*lobe+eclipse*.055*cos(4*a);
    const z=helix*.34*pulse+bloom*.23*sin(3*a-time*.36)+eclipse*.13*sin(2*a-time*.42);
    const twist=helix*(1.5*a+.46*sin(time*.68)+.57)+bloom*(2*a-.74*sin(time*.44))+eclipse*(.5*a+.84*sin(time*.32));
    const w=(.58*helix+(.39+.1*lobe)*bloom+.73*eclipse)*(1-.52*unfurl);
    const h=(.255*helix+.34*bloom+.16*eclipse)*(1-.48*unfurl);
    const opening=pleated?0:(1-intro)*(.16+.08*cos(2*a));
    const center=turn([c*(radius+opening)+1-spread,s*(radius+opening),z],p,q,r);
    const u=turn([c*cos(twist),s*cos(twist),sin(twist)],p,q,r);
    const v=turn([-c*sin(twist),-s*sin(twist),cos(twist)],p,q,r);
    const normal=turn([-s,c,0],p,q,r);
    if(pleated){
      // Both wings share the same spine. Rotating their tangents and normals
      // preserves the sheet width as the crease relaxes along the fan.
      const delay=.42*Math.abs(rest-PI)/PI;
      const phase=Math.min(1,Math.max(0,(intro-delay)/.58));
      const fold=.074+.025*sin(3*a+time*.37)+.92*(1-phase)**3*(1+3*phase)-.085*sin(PI*phase)**2;
      const cf=cos(fold),sf=sin(fold);
      const ridge0=along(center,v,-h),ridge1=along(center,v,h);
      for(const half of [-1,1] as const){
        const wing=along([u[0]*cf,u[1]*cf,u[2]*cf],normal,-half*sf);
        const face=along([normal[0]*cf,normal[1]*cf,normal[2]*cf],u,half*sf);
        const edge0=along(ridge0,wing,half*w),edge1=along(ridge1,wing,half*w);
        const corners=half<0?[edge0,ridge0,ridge1,edge1]:[ridge0,edge0,edge1,ridge1];
        leaves.push({corners,depth:(edge0[2]+ridge1[2])*.5,normal:face,angle:a,half});
      }
      continue;
    }
    const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([j,k])=>along(along(center,u,w*j),v,h*k));
    leaves.push({corners,depth:center[2],normal,angle:a});
  }
  return leaves.sort((a,b)=>b.depth-a.depth);
}
const vertex=`#version 300 es
in vec3 pos;
in vec2 coord;
in vec4 face;
out vec2 uv;
out vec3 point;
flat out vec4 info;
void main(){
  uv=coord;point=pos;info=face;
  gl_Position=vec4(pos.xy*.485,-pos.z*.215,1.-pos.z*.115);
}`;
const fragment=`#version 300 es
precision highp float;
in vec2 uv;
in vec3 point;
flat in vec4 info;
uniform vec3 tint;
uniform float time;
out vec4 color;
float lobe(float x,float w){return exp(-abs(x)*w);}
void main(){
  vec2 q=abs(uv);
  vec2 metric=vec2(1.,.5);
  vec2 b=(q-1.)*metric+.048;
  float d=length(max(b,0.))+min(max(b.x,b.y),0.)-.048;
  float aa=max(fwidth(d),.0001);
  if(d>0.)discard;
  float a=info.w;
  vec3 n=info.xyz;
  float face=abs(n.z);
  float sweep=.28*sin(time*.47);
  float strip=point.x*.64+point.y*.72+point.z*.48;
  float shine=lobe(strip-.53-sweep,5.)+.53*lobe(strip+1.12+sweep,6.);
  float front=smoothstep(-1.45,1.35,point.z);
  float rim=1.-smoothstep(.0,1.05*aa,-d);
  float bevel=exp(d*26.);
  float gleam=lobe(dot(n,normalize(vec3(.65,.3,.63))),6.);
  float fres=pow(1.-face,3.);
  float glow=clamp(.44+.52*cos(a*3.+time*.46)+.25*point.y,0.,1.);
  float occlusion=.14+.86*pow(max(q.x,q.y),3.);
  float key=clamp(.44+.34*point.y-.19*point.x+.28*n.x,0.,1.);
  vec3 ink=vec3(.009,.01,.017);
  vec3 metal=mix(tint,vec3(1.,.98,.94),.18+.66*key);
  vec3 base=ink+(.03+.17*front+.32*key+.76*shine)*occlusion*metal;
  base+=tint*(.07+.5*glow)*(.32+.68*front)*(.22+.78*bevel);
  base+=vec3(.8,.89,1.)*(.06*gleam+.095*fres+.15*shine*key);
  vec3 edge=mix(tint,vec3(1.,.99,.92),clamp(shine*.94+key*.45+gleam*.27,0.,1.));
  base+=edge*bevel*(.32+.42*glow+.24*shine);
  base=mix(base,edge*(.85+.55*shine+.7*gleam),rim*.92);
  base*=.30+.7*front;
  base+=vec3(.98,.87,.68)*lobe(strip+.11+.31*sin(time*.52),12.)*bevel*.56;
  base+=.008*fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
  color=vec4(base,1.);
}`;
const tint=[[1,.243,.032],[.29,.37,1],[.24,.85,.73]];
function renderer(canvas:HTMLCanvasElement,edition?:PaperEdition){
  const gl=canvas.getContext("webgl2",{alpha:true,antialias:true,powerPreference:"low-power"});
  if(!gl)return null;
  const program=gl.createProgram()!;
  for(const [kind,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,edition?.fragment??fragment]] as const){
    const shader=gl.createShader(kind)!;
    gl.shaderSource(shader,code);gl.compileShader(shader);
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){gl.deleteProgram(program);return null;}
  gl.useProgram(program);
  const count=edition?2*N:N;
  const vertices=new Float32Array(count*4*9);
  const buffer=gl.createBuffer(),indices=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,vertices.byteLength,gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indices);
  const triangles=Array.from({length:count},(_,i)=>[0,1,2,0,2,3].map(j=>i*4+j)).flat();
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(triangles),gl.STATIC_DRAW);
  for(const [name,size,start] of [["pos",3,0],["coord",2,3],["face",4,5]] as const){
    const loc=gl.getAttribLocation(program,name);
    gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,size,gl.FLOAT,false,36,start*4);
  }
  const clock=gl.getUniformLocation(program,"time"),ink=gl.getUniformLocation(program,"tint");
  gl.enable(gl.DEPTH_TEST);
  return {
    draw(leaves:Leaf[],time:number,color:number[]){
      let k=0;
      for(const {corners,normal,angle,half} of leaves)for(let j=0;j<4;j++){
        vertices.set(corners[j],k);k+=3;
        const horizontal=j===1||j===2?1:-1;
        vertices[k++]=half?(horizontal+half)*.5:horizontal;vertices[k++]=j>1?1:-1;
        vertices.set(normal,k);k+=3;vertices[k++]=angle;
      }
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.bufferSubData(gl.ARRAY_BUFFER,0,vertices);
      gl.uniform3fv(ink,color);gl.uniform1f(clock,time);
      gl.drawElements(gl.TRIANGLES,triangles.length,gl.UNSIGNED_SHORT,0);
    },
    dispose(){gl.deleteBuffer(buffer);gl.deleteBuffer(indices);gl.deleteProgram(program);}
  };
}

// A painter's pass over the same geometry on devices without WebGL 2.
function fallback(canvas:HTMLCanvasElement){
  const ctx=canvas.getContext("2d")!;
  return {draw(leaves:Leaf[],time:number,color:number[]){
    const w=canvas.width/2;
    ctx.clearRect(0,0,2*w,2*w);
    for(let i=leaves.length-1;i>=0;i--){
      const leaf=leaves[i];
      const corners=leaf.corners.map(([x,y,z])=>[w+w*x*.485/(1-.115*z),w-w*y*.485/(1-.115*z)]);
      const light=.56+.38*sin(3*leaf.angle+time*.45)+.2*leaf.depth;
      const rgb=(scale:number,white:number)=>"rgb("+color.map(v=>Math.min(255,Math.floor((v*scale+white)*255))).join(",")+")";
      const grad=ctx.createLinearGradient(corners[0][0],corners[0][1],corners[2][0],corners[2][1]);
      grad.addColorStop(0,rgb(light,.16));grad.addColorStop(.26,rgb(.15*light,.035));grad.addColorStop(.68,rgb(.27*light,.085));grad.addColorStop(1,rgb(light,.42));
      ctx.beginPath();for(const [x,y] of corners)ctx.lineTo(x,y);ctx.closePath();
      ctx.fillStyle=grad;ctx.fill();ctx.strokeStyle=rgb(light,.22);ctx.lineWidth=w*.0024;ctx.stroke();
    }
  },dispose(){}};
}

export function mountOrbit(host:HTMLElement,background:HTMLCanvasElement,edition?:PaperEdition){
  const canvas=document.createElement("canvas");
  host.appendChild(canvas);
  let engine=renderer(canvas,edition);
  if(!engine){
    const alternate=document.createElement("canvas");
    canvas.replaceWith(alternate);
    engine=fallback(alternate);
  }
  const surface=host.querySelector("canvas")!;
  const compact=matchMedia("(max-width: 800px)");
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  let frame=0,last=0,time=0,angle=0,tilt=0,dx=0,dy=0,target=0,paused=false,dragging=false;
  const duration=edition?.duration??1.6;
  let hoverX=0,hoverY=0,previousX=0,previousY=0,elapsed=reduced.matches?duration:0;
  const weights=[1,0,0];
  function schedule(){if(!frame&&!document.hidden)frame=requestAnimationFrame(draw);}
  const corona=createCorona(background,schedule);
  function draw(now:number){
    frame=0;
    const live=!paused&&!reduced.matches;
    const dt=last?Math.min(.06,(now-last)/1000):.016;
    if(live&&last&&now-last<(compact.matches?30:15)){schedule();return;}
    last=now;
    if(live){time+=dt;elapsed+=dt;}
    const smooth=reduced.matches?1:1-Math.exp(-dt*5);
    for(let i=0;i<3;i++)weights[i]=blend(weights[i],Number(i===target),smooth);
    angle=blend(angle,dx+hoverX,smooth);tilt=blend(tilt,dy+hoverY,smooth);
    const color=tint[0].map((_,c)=>weights.reduce((sum,m,i)=>sum+m*tint[i][c],0));
    if(reduced.matches)elapsed=duration;
    const progress=Math.min(1,elapsed/duration);
    const geo=geometry(time,angle,tilt,weights,edition?progress:1-Math.pow(1-progress,4),!!edition);
    corona?.draw(time,angle,tilt,weights,live);
    engine!.draw(geo,time,color);
    if(live||weights[target]<.9999||Math.abs(angle-dx-hoverX)+Math.abs(tilt-dy-hoverY)>.001)schedule();
  }
  const resize=()=>{
    const d=Math.max(1,Math.min(1380,Math.round(host.clientWidth*Math.min(2,devicePixelRatio))));
    surface.width=surface.height=d;schedule();
  };
  const observer=new ResizeObserver(resize);observer.observe(host);
  function start(e:PointerEvent){
    if(e.button!==0)return;
    host.setPointerCapture(e.pointerId);dragging=true;previousX=e.clientX;previousY=e.clientY;
  }
  function move(e:PointerEvent){
    if(!dragging){
      if(e.pointerType==="mouse"&&!paused&&!reduced.matches){
        const box=host.getBoundingClientRect();
        hoverX=((e.clientX-box.left)/box.width-.5)*.42;
        hoverY=((e.clientY-box.top)/box.height-.5)*.32;
      }
      return;
    }
    dx+=(e.clientX-previousX)*4/host.clientWidth;
    dy=Math.max(-1.35,Math.min(1.35,dy+(e.clientY-previousY)*3/host.clientWidth));
    previousX=e.clientX;previousY=e.clientY;schedule();
  }
  function end(){dragging=false;}
  function leave(){if(!paused){hoverX=0;hoverY=0;}}
  host.addEventListener("pointerleave",leave);
  host.addEventListener("pointerdown",start);host.addEventListener("pointermove",move);host.addEventListener("lostpointercapture",end);
  reduced.addEventListener("change",schedule);document.addEventListener("visibilitychange",schedule);
  resize();
  return {
    setVariant(value:number){target=value;dx=0;dy=0;schedule();},
    pause(value:boolean){paused=value;if(value&&!edition)elapsed=duration;schedule();},
    replay(){elapsed=0;dx=dy=angle=tilt=hoverX=hoverY=0;schedule();},
    dispose(){
      observer.disconnect();cancelAnimationFrame(frame);corona?.dispose();engine!.dispose();surface.remove();
      host.removeEventListener("pointerleave",leave);host.removeEventListener("pointerdown",start);host.removeEventListener("pointermove",move);host.removeEventListener("lostpointercapture",end);
      reduced.removeEventListener("change",schedule);document.removeEventListener("visibilitychange",schedule);
    }
  };
}
