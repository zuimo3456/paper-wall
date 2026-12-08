import {useEffect,useRef} from "react";

const vertexSource=`
attribute vec2 position;
void main(){gl_Position=vec4(position,0.0,1.0);}
`;

// A full-screen procedural sand surface. No image or video is downloaded.
const fragmentSource=`
precision highp float;
uniform vec2 resolution;
uniform vec2 pointer;
uniform float pointerActive;
uniform float time;

float hash(vec2 point){return fract(sin(dot(point,vec2(127.1,311.7)))*43758.5453);}
float strand(float y,float center,float width){float d=(y-center)/width;return exp(-d*d);}

void main(){
  vec2 uv=gl_FragCoord.xy/resolution;
  float aspect=resolution.x/resolution.y;
  vec2 delta=(uv-pointer)*vec2(aspect,1.0);
  float proximity=exp(-dot(delta,delta)*18.0)*pointerActive;

  // Broad currents bend the whole sand texture. The pointer adds a small eddy.
  vec2 flow=uv;
  flow.y+=sin(uv.x*7.0+time*.33+sin(uv.y*4.0-time*.21))*.034;
  flow.y+=sin(uv.x*13.0-time*.41+uv.y*5.0)*.012;
  flow.x+=sin(uv.y*8.0+time*.24)*.024+time*.008;
  flow+=vec2(-delta.y,delta.x)*proximity*.095;
  flow+=normalize(delta+vec2(.0001))*(proximity*.015);

  vec3 white=vec3(.94,.99,1.0);
  vec3 sky=vec3(.46,.80,.97);
  vec3 blue=vec3(.22,.61,.88);
  float depth=clamp(uv.x*.52+(1.0-uv.y)*.42,0.0,1.0);
  vec3 color=mix(white,sky,depth*.86);
  color=mix(color,blue,clamp(depth-.47,0.0,1.0)*.42);

  float tide=sin(flow.y*15.5+sin(flow.x*6.0+time*.18)*.83);
  float undertow=sin(flow.y*30.0-flow.x*4.0-time*.29);
  color=mix(color,white,smoothstep(.05,.95,tide)*.31);
  color=mix(color,sky,smoothstep(.44,.98,undertow)*.16);
  color+=vec3(.035,.055,.065)*proximity;

  // Nearly every small cell carries a subpixel grain: the surface stays dense.
  vec2 cell=flow*resolution/2.35;
  vec2 id=floor(cell);
  vec2 local=fract(cell)-.5;
  float seed=hash(id);
  float radius=mix(.22,.48,hash(id+vec2(19.7,42.3)));
  float grain=(1.0-smoothstep(radius-.09,radius+.09,length(local)))*step(.065,seed);
  vec3 grainColor=mix(vec3(.18,.56,.83),white,hash(id+vec2(9.3,7.7)));
  color=mix(color,grainColor,grain*.29);

  // Three hot-pink currents are accents, with a fine granular edge.
  float line1=.18+.035*sin(flow.x*5.5+time*.23)+.012*sin(flow.x*13.0-time*.19);
  float line2=.40+.045*sin(flow.x*4.8-time*.20+1.7);
  float line3=.91+.032*sin(flow.x*6.0+time*.16+3.0);
  float pinkLine=max(strand(flow.y,line1,.0025),max(strand(flow.y,line2,.0024),strand(flow.y,line3,.0025)));
  float pinkGlow=max(strand(flow.y,line1,.014),max(strand(flow.y,line2,.013),strand(flow.y,line3,.014)));
  vec3 hotPink=vec3(.97,.20,.52);
  color=mix(color,hotPink,clamp(pinkLine*.42+pinkGlow*.09+grain*pinkGlow*.18,0.0,.62));

  float fine=hash(floor(gl_FragCoord.xy*1.07))-.5;
  color+=fine*.014;
  gl_FragColor=vec4(clamp(color,0.0,1.0),.94);
}
`;

function shader(gl:WebGLRenderingContext,type:number,source:string){
  const item=gl.createShader(type);if(!item)return null;
  gl.shaderSource(item,source);gl.compileShader(item);
  if(gl.getShaderParameter(item,gl.COMPILE_STATUS))return item;
  gl.deleteShader(item);return null;
}

export default function AccountSky(){
  const canvasRef=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=canvasRef.current,root=canvas?.parentElement;
    if(!canvas||!root)return;
    const gl=canvas.getContext("webgl",{alpha:true,antialias:false,powerPreference:"low-power"});
    if(!gl)return; // The CSS ocean gradient remains visible on WebGL-free devices.
    const vertex=shader(gl,gl.VERTEX_SHADER,vertexSource),fragment=shader(gl,gl.FRAGMENT_SHADER,fragmentSource);
    if(!vertex||!fragment)return;
    const program=gl.createProgram();if(!program)return;
    gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)){gl.deleteProgram(program);return;}
    gl.useProgram(program);
    const buffer=gl.createBuffer();if(!buffer)return;
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    const position=gl.getAttribLocation(program,"position");
    gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
    const resolution=gl.getUniformLocation(program,"resolution"),pointerLocation=gl.getUniformLocation(program,"pointer");
    const activeLocation=gl.getUniformLocation(program,"pointerActive"),timeLocation=gl.getUniformLocation(program,"time");
    const coarse=matchMedia("(pointer:coarse)").matches,reduced=matchMedia("(prefers-reduced-motion:reduce)").matches;
    const pointer={x:.35,y:.58,active:false};
    let width=0,height=0,frame=0,last=0;
    function resize(){
      const ratio=Math.min(coarse?1:1.5,devicePixelRatio||1);
      width=Math.round(canvas!.clientWidth*ratio);height=Math.round(canvas!.clientHeight*ratio);
      canvas!.width=width;canvas!.height=height;gl!.viewport(0,0,width,height);
    }
    function draw(time:number){
      if(!width||!height)return;
      gl!.uniform2f(resolution,width,height);
      gl!.uniform2f(pointerLocation,pointer.x,pointer.y);
      gl!.uniform1f(activeLocation,pointer.active?1:0);
      gl!.uniform1f(timeLocation,time*.001);
      gl!.drawArrays(gl!.TRIANGLE_STRIP,0,4);
    }
    function tick(now:number){frame=0;if(document.hidden)return;if(!coarse||now-last>32){draw(now);last=now;}if(!reduced)frame=requestAnimationFrame(tick);}
    const move=(event:PointerEvent)=>{const box=root.getBoundingClientRect();pointer.x=(event.clientX-box.left)/box.width;pointer.y=1-(event.clientY-box.top)/box.height;pointer.active=true;};
    const leave=()=>{pointer.active=false;};
    const visible=()=>{if(!document.hidden&&!reduced&&!frame)frame=requestAnimationFrame(tick);};
    resize();if(reduced)draw(0);else frame=requestAnimationFrame(tick);
    if(!coarse&&!reduced){root.addEventListener("pointermove",move,{passive:true});root.addEventListener("pointerleave",leave);}
    window.addEventListener("resize",resize);document.addEventListener("visibilitychange",visible);
    return()=>{
      cancelAnimationFrame(frame);window.removeEventListener("resize",resize);document.removeEventListener("visibilitychange",visible);
      root.removeEventListener("pointermove",move);root.removeEventListener("pointerleave",leave);
      gl.deleteBuffer(buffer);gl.deleteProgram(program);gl.deleteShader(vertex);gl.deleteShader(fragment);
    };
  },[]);
  return <canvas ref={canvasRef} className="account-sky" aria-hidden="true"/>;
}
