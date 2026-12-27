// Build a standalone browser regression next to the 0.1.8 preview. No account/storage.
import {build} from "esbuild";
import {writeFileSync} from "node:fs";
const out="outputs/onboarding-018/review";
await build({stdin:{resolveDir:process.cwd(),contents:`
  import {dragPaperMotion,releasePaper,peelPaper,installPaperMotion} from "./lib/paper-motion.ts";
  import {paperTexture} from "./lib/paper-texture.ts";
  const root=document.querySelector("main"),log=document.querySelector("output");
  if(location.search==="?small")root.style.transform="scale(.3)";
  const papers=Array.from({length:6},(_,i)=>{
    const el=document.createElement("article");el.className="paper";
    el.innerHTML="<span class=tape></span> PLAN　0"+(i+1)+"<h2>纸张回弹测试</h2><p>依次掀起，独立回落</p>";
    el.style.height=(380+i*9)+"px";root.append(el);return el;
  });
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const active=()=>papers.filter(p=>p.dataset.flexing).length;
  async function check(){
    const cleanup=installPaperMotion(root);
    const stats=[],gaps=[];
    try{
      await Promise.all(papers.map(p=>paperTexture(p)));
      for(let i=0;i<papers.length;i++){
        const p=papers[i];
        if(i%2)dragPaperMotion(p,1.5,2);else peelPaper(p);
        for(let n=0;n<9;n++)await frame();
        releasePaper(p);
        stats.push(active());
        if(!p.dataset.flexing||+p.dataset.flexDepth<1)throw Error("sheet "+(i+1)+" missing deformation");
        if(active()!==i+1)throw Error("sheet "+(i+1)+" interrupted earlier motion");
        if(i>=3){
          const canvas=p.querySelector("canvas"),ctx=canvas.getContext("2d");
          if(ctx&&ctx.getImageData(canvas.width/2,canvas.height*.35,1,1).data[3]<128)throw Error("empty shared surface");
        }
        log.value=stats.join(" → ");
      }
      const first=papers[0].querySelector("canvas");
      peelPaper(papers[0]);await frame();
      if(!first||first!==papers[0].querySelector("canvas"))throw Error("re-grab reset");
      const depths=new Set(),start=performance.now();
      let last=start;
      while(active()&&performance.now()-start<20000){
        const time=await frame();
        if(active()>=3){gaps.push(time-last);depths.add(papers[4].dataset.flexDepth);}
        last=time;
      }
      if(depths.size<3||active()||root.querySelector(".paper-flex"))throw Error("motion or cleanup failed");
      gaps.sort((a,b)=>a-b);
      log.value="PASS "+stats.join(" → ")+" → 0 · re-grab · median frame "+gaps[Math.floor(gaps.length/2)].toFixed(1)+" ms";
    }catch(e){log.value="FAIL "+stats.join(" → ")+" · "+e.message;}
    finally{cleanup();}
  }
  check();
`},bundle:true,loader:{".woff2":"dataurl"},outfile:out+"/motion-check.js"});
writeFileSync(out+"/motion-check.html",`<!doctype html><meta charset="utf-8"><title>纸张回弹测试</title>
<style>body{background:#dfebf7;font:16px system-ui;color:#234}output{display:block;margin:12px}
main{display:grid;grid-template-columns:repeat(3,320px);gap:30px;transform-origin:top left;transform:scale(.68);width:max-content}
.paper{position:relative;box-sizing:border-box;padding:30px;background:#fff6cf;--paper:#fff6cf}
.tape{position:absolute;left:124px;top:-10px;width:74px;height:26px;background:#ccc5af}
.paper-flex{position:absolute;inset:0}.paper-flex-shadow{position:absolute;overflow:visible;opacity:.2}
.is-flexing{background:transparent;color:transparent}.is-flexing>:not(.paper-flex){opacity:0}
</style><output>准备纸张…</output><main class="wall-plane"></main><script src="./motion-check.js"></script>`);
