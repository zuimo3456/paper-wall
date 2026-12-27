export type ClothNode={x:number;y:number;z:number;vx:number;vy:number;vz:number;rx:number;ry:number;fixed:boolean};
export type ClothContact={u:number;v:number;x:number;y:number;z:number};
type Link={a:number;b:number;length:number;stiffness:number};
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n));

// A sheet rather than a chain: structural, shear and bending constraints run in
// both directions. Barycentric weights pin the exact picked triangle point,
// matching the rendered surface instead of moving an entire horizontal row.
export class PaperCloth{
  readonly nodes:ClothNode[]=[];
  readonly links:Link[]=[];
  readonly triangles:Uint16Array;
  readonly columns:number;
  readonly rows:number;
  readonly width:number;
  readonly height:number;
  grab:ClothContact|null=null;
  private target:ClothContact|null=null;
  private weights:{index:number;weight:number}[]=[];
  private before:Float64Array;
  private readonly diagonals:{a:ClothNode;b:ClothNode;rx:number;ry:number;rz:number;min:number}[]=[];
  private windX=0;
  private windZ=0;
  private patch:{index:number;influence:number}[]=[];
  constructor(width:number,height:number,columns=16,rows=24){
    this.width=width;this.height=height;this.columns=columns;this.rows=rows;
    for(let y=0;y<=rows;y++)for(let x=0;x<=columns;x++){
      const rx=x*width/columns,ry=y*height/rows;
      this.nodes.push({x:rx,y:ry,z:0,vx:0,vy:0,vz:0,rx,ry,fixed:y===0});
    }
    this.before=new Float64Array(this.nodes.length*3);
    const add=(a:number,b:number,stiffness:number)=>{const p=this.nodes[a],q=this.nodes[b];this.links.push({a,b,stiffness,length:Math.hypot(p.rx-q.rx,p.ry-q.ry)});};
    const tris:number[]=[];
    for(let y=0;y<=rows;y++)for(let x=0;x<=columns;x++){
      const a=this.index(x,y);
      if(x<columns)add(a,this.index(x+1,y),1);
      if(y<rows)add(a,this.index(x,y+1),1);
      if(x<columns&&y<rows){
        const b=this.index(x+1,y),c=this.index(x,y+1),d=this.index(x+1,y+1);
        add(a,d,.72);add(b,c,.72);tris.push(a,b,c,b,d,c);
      }
      if(x+2<=columns)add(a,this.index(x+2,y),.13);
      if(y+2<=rows)add(a,this.index(x,y+2),.13);
    }
    this.triangles=new Uint16Array(tris);
    // Cache rest geometry in solver order. Avoid rediscovering neighbours
    // and recomputing rest vectors nine times per 120 Hz physics step.
    for(let y=0;y<=rows;y++)for(let x=0;x<=columns;x++){
      const a=this.nodes[this.index(x,y)];
      for(const [dx,dy] of [[1,0],[0,1],[-1,1],[1,1]]){
        if(x+dx<0||x+dx>columns||y+dy>rows)continue;
        const b=this.nodes[this.index(x+dx,y+dy)],rx=b.rx-a.rx,ry=b.ry-a.ry;
        this.diagonals.push({a,b,rx,ry,rz:ry*1.15,min:.28*(rx*rx+ry*ry)});
      }
    }
  }
  index(x:number,y:number){return y*(this.columns+1)+x;}
  hold(value:ClothContact){
    const u=clamp(value.u,.01,.99),v=clamp(value.v,1.5/this.rows,.995);
    if(!this.grab||Math.abs(this.grab.u-u)>.0001||Math.abs(this.grab.v-v)>.0001){
      const gx=u*this.columns,gy=v*this.rows,x=Math.floor(gx),y=Math.floor(gy),tx=gx-x,ty=gy-y;
      this.weights=tx+ty<=1
        ?[{index:this.index(x,y),weight:1-tx-ty},{index:this.index(x+1,y),weight:tx},{index:this.index(x,y+1),weight:ty}]
        :[{index:this.index(x+1,y),weight:1-ty},{index:this.index(x+1,y+1),weight:tx+ty-1},{index:this.index(x,y+1),weight:1-tx}];
      // Read the exact barycentric contact but distribute its pull like a
      // fingertip. A single vertex must not tunnel through adjacent cells.
      this.patch=[];
      for(let j=Math.max(1,y-3);j<=Math.min(this.rows,y+4);j++)for(let i=Math.max(0,x-3);i<=Math.min(this.columns,x+4);i++){
        const d2=(i-gx)**2+(j-gy)**2;
        if(d2<16)this.patch.push({index:this.index(i,j),influence:Math.exp(-d2/4)});
      }
      const contact=this.contact();this.grab={u,v,...contact};
    }
    const anchorX=u*this.width,length=v*this.height*.997,dx=value.x-anchorX,dy=value.y,distance=Math.hypot(dx,dy,value.z),ratio=Math.min(1,length/Math.max(distance,.001));
    // Give a heavily compressed pull room to roll out from the wall. A
    // target behind the pinned edge would otherwise force several layers
    // into the same place. Ordinary drags follow the selected point exactly.
    const y=dy*ratio,clearance=length*.34;
    const z=clamp(Math.max(value.z*ratio,(clearance-y)/1.15),0,320);
    this.target={u,v,x:anchorX+dx*ratio,y:Math.max(y,clearance-1.15*z),z};
  }
  contact(){let x=0,y=0,z=0;for(const a of this.weights){const p=this.nodes[a.index];x+=p.x*a.weight;y+=p.y*a.weight;z+=p.z*a.weight;}return {x,y,z};}
  release(){this.target=null;this.grab=null;this.weights=[];this.windX=0;this.windZ=0;}
  gust(x:number,z:number){this.windX=clamp(x,-.65,.65);this.windZ=clamp(z,0,.7);}
  private constrainGrab(){
    if(!this.grab)return;
    const current=this.contact();
    const dx=this.grab.x-current.x,dy=this.grab.y-current.y,dz=this.grab.z-current.z;
    const gain=Math.min(.90,2.5/Math.max(.001,Math.sqrt(dx*dx+dy*dy+dz*dz)));
    for(const a of this.patch){
      const p=this.nodes[a.index],k=gain*a.influence;
      p.x+=dx*k;p.y+=dy*k;p.z+=dz*k;
    }
  }
  private untwist(){
    // Test the sheet from an oblique angle so a curl can turn beyond vertical.
    for(const edge of this.diagonals){
        const {a,b,rx,ry,rz,min}=edge;
        const gap=min-(b.x-a.x)*rx-(b.y-a.y)*ry-(b.z-a.z)*rz;
        if(gap<=0)continue;
        const k=.85*gap/((a.fixed?1:2)*(rx*rx+ry*ry+rz*rz));
        if(!a.fixed){a.x-=rx*k;a.y-=ry*k;a.z-=rz*k}
        b.x+=rx*k;b.y+=ry*k;b.z+=rz*k;
    }
  }
  // A weak second difference keeps the sheet smooth. Increase resistance
  // only at a sharp kink; the rest of the paper can keep rippling.
  private bend(){
    const stride=this.columns+1;
    for(let i=stride;i<this.nodes.length;i++){
      const p=this.nodes[i];
      for(let axis=0;axis<2;axis++){
        if(axis===0?(i%stride===0||i%stride===this.columns):i+stride>=this.nodes.length)continue;
        const step=axis===0?1:stride,a=this.nodes[i-step],b=this.nodes[i+step];
        const dx=a.x+b.x-2*p.x,dy=a.y+b.y-2*p.y,dz=a.z+b.z-2*p.z;
        const d2=dx*dx+dy*dy+dz*dz,limit=axis===0?this.width/this.columns:this.height/this.rows;
        const k=.006+.14*Math.max(0,1-.44*limit/Math.sqrt(d2+.001));
        p.x+=2*k*dx;p.y+=2*k*dy;p.z+=2*k*dz;
        if(!a.fixed){a.x-=k*dx;a.y-=k*dy;a.z-=k*dz;}
        b.x-=k*dx;b.y-=k*dy;b.z-=k*dz;
      }
    }
  }
  // Fixed solver cadence keeps the same bending response at 30 and 165 Hz.
  private elapsed=0;
  step(dt:number){
    this.elapsed+=Math.min(1/30,Math.max(0,dt));
    if(this.elapsed+1e-10<1/120)return false;
    do{this.elapsed-=1/120;this.integrate();}while(this.elapsed+1e-10>=1/120);
    return true;
  }
  private integrate(){
    const f=.5,damping=Math.pow(this.grab ? .95 : .976,f);
    const springX=this.grab ? .0025 : .0006;
    const springY=this.grab ? .002 : .00045;
    const springZ=this.grab ? .0015 : .0003;
    if(this.target&&this.grab){
      const dx=this.target.x-this.grab.x,dy=this.target.y-this.grab.y,dz=this.target.z-this.grab.z;
      const mix=Math.min(1-Math.pow(.6,f),f*36/Math.max(.001,Math.sqrt(dx*dx+dy*dy+dz*dz)));
      this.grab.x+=(this.target.x-this.grab.x)*mix;this.grab.y+=(this.target.y-this.grab.y)*mix;this.grab.z+=(this.target.z-this.grab.z)*mix;
    }
    for(let i=0;i<this.nodes.length;i++){
      const p=this.nodes[i];this.before[i*3]=p.x;this.before[i*3+1]=p.y;this.before[i*3+2]=p.z;if(p.fixed)continue;
      const t=p.ry/this.height;
      p.vx=(p.vx+((p.rx-p.x)*springX+this.windX*t)*f)*damping;
      p.vy=(p.vy+((p.ry-p.y)*springY+.004)*f)*damping;
      p.vz=(p.vz+(-p.z*springZ+this.windZ*t)*f)*damping;
      p.x+=p.vx*f;p.y+=p.vy*f;p.z+=p.vz*f;
    }
    for(let iteration=0;iteration<9;iteration++){
      for(const link of this.links){
        const a=this.nodes[link.a],b=this.nodes[link.b],dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,distance=Math.max(.00001,Math.sqrt(dx*dx+dy*dy+dz*dz));
        const wa=a.fixed?0:1,wb=b.fixed?0:1,total=wa+wb;if(!total)continue;
        const correction=(distance-link.length)/distance*link.stiffness/total;
        if(wa){a.x+=dx*correction;a.y+=dy*correction;a.z+=dz*correction;}if(wb){b.x-=dx*correction;b.y-=dy*correction;b.z-=dz*correction;}
      }
      this.constrainGrab();
      if(iteration%3===2)this.bend();
      this.untwist();
      for(const p of this.nodes)if(p.z<0)p.z=0;
    }
    for(let i=0;i<this.nodes.length;i++){
      const p=this.nodes[i];if(p.fixed)continue;p.z=Math.max(0,p.z);
      p.vx=clamp((p.x-this.before[i*3])/f,-16,16);p.vy=clamp((p.y-this.before[i*3+1])/f,-16,16);p.vz=clamp((p.z-this.before[i*3+2])/f,-16,16);
    }
    this.windX*=Math.pow(.93,f);this.windZ*=Math.pow(.93,f);
  }
  get settled(){return !this.grab&&this.nodes.every(p=>Math.hypot(p.x-p.rx,p.y-p.ry,p.z)<1.8&&Math.hypot(p.vx,p.vy,p.vz)<.16);}
}
