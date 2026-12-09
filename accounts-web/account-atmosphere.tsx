import {useEffect,useRef} from "react";

const vertex=`#version 300 es
in vec2 position;
void main(){gl_Position=vec4(position,0.0,1.0);}`;

const fragment=`#version 300 es
precision highp float;
uniform vec2 resolution;
uniform float time;
uniform vec2 pointer;
uniform float pointerStrength;
out vec4 outColor;

float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),
             mix(hash(i+vec2(0.0,1.0)),hash(i+1.0),f.x),f.y);
}
float fog(vec2 p){
  float v=0.0,a=0.55;
  for(int i=0;i<3;i++){v+=a*noise(p);p=p*2.05+vec2(13.7,7.1);a*=0.49;}
  return v;
}
void main(){
  vec2 uv=gl_FragCoord.xy/resolution;
  float aspect=resolution.x/resolution.y;
  float t=time;
  vec2 delta=(uv-pointer)*vec2(aspect,1.0);
  float lens=pointerStrength*exp(-dot(delta,delta)*17.0);
  float refractionEdge=pointerStrength*exp(-pow((length(delta)-.19)/.09,2.0));
  vec2 refracted=uv+(uv-pointer)*lens*.095;
  vec2 q=vec2(refracted.x*aspect,refracted.y);
  float warp=fog(q*1.55+vec2(t*.025,-t*.010));
  vec2 flow=q+vec2((warp-.5)*.12,(warp-.5)*.065);
  float detail=fog(flow*2.55+vec2(-t*.032,t*.013));

  vec3 deep=vec3(.028,.069,.225);
  vec3 blue=vec3(.084,.265,.625);
  vec3 azure=vec3(.20,.46,.81);
  float sweep=smoothstep(-.18,1.30,uv.x*.86+uv.y*.47);
  vec3 color=mix(deep,blue,sweep);
  color=mix(color,azure,smoothstep(.35,1.22,uv.x*.76+uv.y*.56)*.44);
  vec2 lightCenter=vec2(.77+.075*sin(t*.24),.91+.035*cos(t*.19));
  float upperGlow=exp(-pow((uv.x-lightCenter.x)/.48,2.0)-pow((uv.y-lightCenter.y)/.49,2.0));
  color+=vec3(.14,.28,.48)*upperGlow;

  float pathA=refracted.y-(.14+.48*refracted.x+.085*sin(q.x*2.25+t*.30));
  float pathB=refracted.y-(.73-.18*refracted.x+.05*sin(q.x*3.1-t*.22));
  float bandA=exp(-pow(pathA/(.19+.023*detail),2.0));
  float bandB=exp(-pow(pathB/(.24+.02*warp),2.0));
  float atmosphere=(bandA*(.48+.40*detail)+bandB*(.54+.29*warp))*.62;
  atmosphere*=1.0-lens*.94;
  color+=vec3(.32,.53,.82)*atmosphere;
  float lightEdge=exp(-pow((pathA-.12)/.054,2.0))*(.43+.30*detail);
  color+=vec3(.20,.34,.51)*lightEdge*.37;

  float beam=exp(-pow((refracted.y-(.09+.68*refracted.x+.026*sin(q.x*4.4+t*.21)))/.11,2.0));
  color+=vec3(.25,.44,.72)*beam*(.18+.17*detail);
  float horizon=1.0-smoothstep(.0,.35,uv.y);
  color=mix(color,vec3(.015,.035,.105),horizon*.77);
  color-=vec3(.035,.06,.09)*lens;
  color+=vec3(.055,.10,.15)*refractionEdge;
  float grain=(hash(floor(gl_FragCoord.xy*.5))-.5)*.006;
  outColor=vec4(clamp(color+grain,0.0,1.0),1.0);
}`;

function compile(gl:WebGL2RenderingContext,type:number,source:string){
  const shader=gl.createShader(type);
  if(!shader)return null;
  gl.shaderSource(shader,source);gl.compileShader(shader);
  if(gl.getShaderParameter(shader,gl.COMPILE_STATUS))return shader;
  gl.deleteShader(shader);return null;
}

export default function AccountAtmosphere(){
  const canvasRef=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=canvasRef.current,root=canvas?.parentElement;
    if(!canvas||!root)return;
    const gl=canvas.getContext("webgl2",{alpha:false,antialias:false,powerPreference:"low-power"});
    if(!gl)return;
    const vs=compile(gl,gl.VERTEX_SHADER,vertex),fs=compile(gl,gl.FRAGMENT_SHADER,fragment);
    if(!vs||!fs)return;
    const program=gl.createProgram();if(!program)return;
    gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))return;
    gl.useProgram(program);
    const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    const position=gl.getAttribLocation(program,"position");gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
    const uniforms={resolution:gl.getUniformLocation(program,"resolution"),time:gl.getUniformLocation(program,"time"),pointer:gl.getUniformLocation(program,"pointer"),pointerStrength:gl.getUniformLocation(program,"pointerStrength")};
    const reduced=matchMedia("(prefers-reduced-motion:reduce)").matches;
    const coarse=matchMedia("(pointer:coarse)").matches;
    const point={x:.5,y:.5,tx:.5,ty:.5,strength:0,active:false};
    let frame=0,lastFrame=0;
    const resize=()=>{
      const rect=canvas.getBoundingClientRect(),ratio=Math.min(devicePixelRatio||1,coarse?1.1:1.4);
      canvas.width=Math.max(1,Math.round(rect.width*ratio));canvas.height=Math.max(1,Math.round(rect.height*ratio));
      gl.viewport(0,0,canvas.width,canvas.height);
      if(reduced&&!frame)frame=requestAnimationFrame(draw);
    };
    const draw=(now:number)=>{
      frame=0;if(document.hidden)return;
      if(!reduced&&now-lastFrame<30){frame=requestAnimationFrame(draw);return;}
      lastFrame=now;
      point.x+=(point.tx-point.x)*.14;point.y+=(point.ty-point.y)*.14;
      point.strength+=((point.active?1:0)-point.strength)*.09;
      gl.uniform2f(uniforms.resolution,canvas.width,canvas.height);
      gl.uniform1f(uniforms.time,reduced?0:now*.001);
      gl.uniform2f(uniforms.pointer,point.x,point.y);
      gl.uniform1f(uniforms.pointerStrength,reduced?0:point.strength);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      if(!reduced)frame=requestAnimationFrame(draw);
    };
    const move=(event:PointerEvent)=>{
      const rect=root.getBoundingClientRect(),x=(event.clientX-rect.left)/rect.width,y=1-(event.clientY-rect.top)/rect.height;
      if(!point.active){point.x=x;point.y=y;}
      point.tx=x;point.ty=y;point.active=true;
    };
    const leave=()=>{point.active=false;};
    const visible=()=>{if(!document.hidden&&!frame)frame=requestAnimationFrame(draw);};
    resize();if(!frame)frame=requestAnimationFrame(draw);
    if(!coarse&&!reduced){root.addEventListener("pointermove",move,{passive:true});root.addEventListener("pointerleave",leave);}
    window.addEventListener("resize",resize);document.addEventListener("visibilitychange",visible);
    return()=>{cancelAnimationFrame(frame);window.removeEventListener("resize",resize);document.removeEventListener("visibilitychange",visible);root.removeEventListener("pointermove",move);root.removeEventListener("pointerleave",leave);gl.deleteBuffer(buffer);gl.deleteProgram(program);gl.deleteShader(vs);gl.deleteShader(fs);};
  },[]);
  return <canvas ref={canvasRef} className="account-sky" aria-hidden="true"/>;
}
