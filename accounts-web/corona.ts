// The corona uses the same clock as the leaves. Only its optics move:
// the centre of the installation stays anchored as the highlights pass.
const vertex = `#version 300 es
out vec2 uv;
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  uv=vec2(p.x,1.-p.y);
  gl_Position=vec4(p*2.-1.,0.,1.);
}`;

const fragment = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 frag;
uniform float time;
uniform vec2 response;
uniform vec2 size;
uniform bool compact;
uniform vec3 styleMix;

float bell(float v){return exp(-v*v);}
// Periodic distance prevents a visible seam where atan wraps at +/- pi.
float arc(float a,float centre,float width){
  return bell(2.*sin(.5*(a-centre))/width);
}
void main(){
  float t=time;
  vec2 p=uv-vec2(.258,.467);
  p.x*=1.6;
  p.y*=1.+.29*(1.-smoothstep(.8,1.55,size.x/size.y));
  if(compact){
    p=uv-vec2(.49,.49);
    p*=vec2(1.08,1.31);
  }
  p-=response*vec2(.009,.007);
  float a=atan(p.y,p.x);
  float r=length(vec2(p.x+.17*p.y,p.y*.86));
  float roll=sin(.31*t+.4);
  float bend=.023*sin(3.*a+.4+.32*roll)+.007*sin(2.*a-.52*t);
  float d=r-.518-bend-.009*sin(.4*t+a*2.);
  float aa=1.3/min(size.x,size.y);
  float rim=d+.003*sin(5.*a-.73*t);
  float crown=arc(a,-.75+.34*sin(t*.42)+response.x*.14,.51);
  float bounce=arc(a,2.53+.3*cos(.33*t)+response.y*.11,.5);
  float wave=arc(a,.65*t-.94,.32)+.72*arc(a,.65*t+2.2,.42);
  float glint=arc(a,-.42*t+.55,.21)+.67*arc(a,-.42*t-2.59,.28);
  float power=.085+.88*crown+.63*bounce+.46*wave;
  float violet=sin(3.*a+.65*t+9.*d);
  vec3 base=vec3(.014,.037,.139);
  vec3 blue=mix(vec3(.038,.155,.74),vec3(.078,.29,.99),.5+.5*sin(3.*a-.37*t));
  blue+=styleMix.y*vec3(.065,.012,0.)+styleMix.z*vec3(-.018,.06,-.02);
  // Diffuse transmitted light, followed by the much narrower boundary layer.
  float diffuse=bell((d+.052+.017*violet)/(.145+.012*roll));
  vec3 col=base+blue*(.83*diffuse+.19*bell(d/.31));
  col+=vec3(.18,.39,.52)*power*bell(d/.163);
  col+=vec3(.25,.52,.59)*power*bell(rim/.045);
  col+=vec3(.24,.55,.65)*power*bell(rim/.010);
  col+=vec3(.38,.65,.78)*(power+.42*glint)*bell(rim/(.0023+aa));

  // A pair of offset refractions travel in opposite directions. Their
  // separation and spectral split vary continuously around the aperture.
  float inner=d+.035+.021*sin(2.*a+.49*t)+.011*sin(a-.48*t);
  float outer=d-.027-.019*sin(3.*a-.32*t+1.);
  float fan=arc(a,.63+.55*sin(.28*t),.67)+.84*arc(a,-2.2+.53*sin(.38*t),.62);
  col+=vec3(.06,.22,.52)*(fan+.32*wave)*(bell(inner/.023)+.6*bell(inner/(aa+.002)));
  col+=vec3(.26,.19,.71)*(.15+.68*glint+.23*crown)*bell(outer/.019);
  col+=vec3(.18,.36,.51)*(.65*glint+.14*fan)*bell(outer/(aa+.0013));
  col+=vec3(.18,.19,.51)*(.12+.72*wave)*bell((inner+.018+.009*violet)/.008);
  col+=vec3(.16,.24,.58)*(.07+fan)*bell((outer-.014)/.005);
  float streak=.5+.5*cos(4.*a+16.*r-.49*t);
  col+=vec3(.035,.096,.20)*streak*streak*bell((d+.074)/.115);
  // Keep the form in a quiet, deep-blue part of the frame.
  if(!compact){
    col=mix(col,vec3(.017,.043,.155),smoothstep(.405,.724,uv.x)*.985);
    vec2 dusk=(uv-vec2(1.04,1.16))/vec2(.47,.45);
    col+=vec3(.078,.085,.26)*exp(-dot(dusk,dusk))*(.91+.09*sin(.36*t));
  }else{
    col*=1.-.36*smoothstep(.68,1.,uv.y);
  }
  float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
  frag=vec4(col+(grain-.5)*.015,1.);
}`;

function init(gl:WebGL2RenderingContext){
  const program=gl.createProgram();
  if(!program)return null;
  for(const [kind,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const){
    const shader=gl.createShader(kind);
    if(!shader){gl.deleteProgram(program);return null;}
    gl.shaderSource(shader,source);
    gl.compileShader(shader);gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){gl.deleteProgram(program);return null;}
  gl.useProgram(program);
  const uniform=(name:string)=>gl.getUniformLocation(program,name);
  return {program,time:uniform("time"),size:uniform("size"),response:uniform("response"),
    compact:uniform("compact"),styleMix:uniform("styleMix")};
}

export function createCorona(canvas:HTMLCanvasElement,requestFrame:()=>void){
  const gl=canvas.getContext("webgl2",{alpha:false,antialias:false,depth:false,powerPreference:"low-power"});
  if(!gl)return;
  let state=init(gl);
  if(!state)return;
  const small=matchMedia("(max-width:800px)");
  let last=-1;
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    const ratio=Math.min(devicePixelRatio,Math.sqrt((small.matches?480000:1520000)/(w*h)));
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
    last=-1;requestFrame();
  }
  const observer=new ResizeObserver(resize);
  observer.observe(canvas);
  const lost=(event:Event)=>{event.preventDefault();state=null;canvas.classList.remove("is-lit");};
  const restore=()=>{state=init(gl);resize();};
  canvas.addEventListener("webglcontextlost",lost);
  canvas.addEventListener("webglcontextrestored",restore);
  resize();
  return {
    draw(t:number,x:number,y:number,mix:number[],live:boolean){
      if(!state||(live&&t-last<.029))return;
      last=t;
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.uniform1f(state.time,t);
      gl.uniform2f(state.size,canvas.width,canvas.height);
      gl.uniform1i(state.compact,Number(small.matches));
      gl.uniform2f(state.response,Math.sin(x),Math.sin(y));
      gl.uniform3fv(state.styleMix,mix);
      gl.drawArrays(gl.TRIANGLES,0,3);
      if(!canvas.classList.contains("is-lit"))canvas.classList.add("is-lit");
    },
    dispose(){
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost",lost);
      canvas.removeEventListener("webglcontextrestored",restore);
      if(state)gl.deleteProgram(state.program);
    }
  };
}