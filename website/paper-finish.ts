import type {PaperEdition} from "../accounts-web/paper-orbit";

// Tone the outer cut edges and the matte surface separately. Grain lives in
// page coordinates so that it follows the drag instead of flickering onscreen.
export const paperFinish:PaperEdition={
  duration:2.65,
  fragment:`#version 300 es
precision highp float;
in vec2 uv;
in vec3 point;
flat in vec4 info;
uniform vec3 tint;
uniform float time;
out vec4 color;
float noise(vec2 p){
  vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
void main(){
  vec2 st=abs(uv);
  vec2 b=(st-1.)*vec2(1.,.54)+.021;
  float d=length(max(b,0.))+min(max(b.x,b.y),0.)-.021;
  float aa=max(fwidth(d),.0001);
  vec2 footprint=fwidth(uv);
  if(d>0.)discard;

  float a=info.w;
  vec3 n=info.xyz;
  vec3 lightDir=normalize(vec3(-.52,.75,.48));
  float facing=abs(dot(n,lightDir));
  float front=smoothstep(-1.6,1.45,point.z);
  float exposure=clamp(.44-.19*point.x+.28*point.y+.31*n.x,0.,1.);
  float occlusion=.09+.91*pow(max(st.x,st.y),3.);
  float strip=dot(point,vec3(.62,.67,.48));
  float pool=exp(-abs(strip-.47-.31*sin(time*.41))*3.6);
  float bounce=exp(-abs(strip+1.14+.22*sin(time*.35))*4.8);
  float turn=.5+.5*cos(a*3.+time*.39);
  float fold=exp(-st.x*86.);
  float bevel=exp(d*32.);
  float rim=1.-smoothstep(0.,max(.003,aa*.94),-d);

  vec3 white=vec3(1.,.968,.915);
  float grazing=pow(1.-abs(n.z),3.);
  float light=clamp(.08+.27*exposure+.55*pool+.16*bounce+.11*grazing,0.,.96);
  vec3 paper=mix(tint,white,light);
  vec3 shadow=vec3(.023,.022,.048)+tint*.047;
  vec3 base=shadow+paper*(.10+.18*facing+.3*exposure+.78*pool+.42*bounce)*occlusion;
  base+=tint*(.025+.10*turn+.04*front);
  base+=vec3(.10,.135,.21)*grazing*(.13+.58*front);
  base+=white*(.026+.065*facing)*fold;
  base*=.45+.55*front;
  vec3 edge=mix(tint,white,clamp(.09+.82*pool+.56*exposure+.49*bounce,0.,1.));
  base+=edge*(.17+.31*turn+.24*pool)*bevel;
  base=mix(base,edge*(.45+.37*front+.58*pool+.27*exposure+.12*bounce),rim*.94);
  float grain=noise(floor(uv*vec2(235.,148.))+floor(a*100.));
  float visible=1.-smoothstep(.008,.05,min(footprint.x,footprint.y));
  base+=(grain-.5)*.042*visible;
  color=vec4(base,1.);
}`
};
