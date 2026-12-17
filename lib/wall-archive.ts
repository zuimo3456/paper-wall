// Prepare a folded copy before saving. The real paper stays put if saving fails.
export function animateArchive(el:HTMLElement){
  const slot=document.querySelector(".archive-button");
  if(!slot||matchMedia("(prefers-reduced-motion: reduce)").matches||!el.animate)return;
  const box=el.getBoundingClientRect(),end=slot.getBoundingClientRect();
  if(box.right<0||box.left>innerWidth||box.bottom<0||box.top>innerHeight)return;
  const ghost=document.createElement("div");
  ghost.inert=true;
  ghost.setAttribute("aria-hidden","true");
  ghost.className="studio archive-flight";
  Object.assign(ghost.style,{left:box.left+"px",top:box.top+"px",width:box.width+"px",height:box.height+"px"});
  const half=(lower:boolean)=>{
    const face=document.createElement("div"),copy=el.cloneNode(true) as HTMLElement;
    face.className=lower?"fold-bottom":"fold-top";
    copy.querySelectorAll(".paper-flex,.tape").forEach(node=>node.remove());
    copy.removeAttribute("data-flexing");
    copy.removeAttribute("data-paper-id");
    copy.classList.remove("is-flexing","is-dragging");
    Object.assign(copy.style,{left:"0",top:lower?"-100%":"0",width:el.offsetWidth+"px",height:el.offsetHeight+"px",
      padding:getComputedStyle(el).padding,transformOrigin:"0 0",animation:"none",transform:"scale("+box.width/el.offsetWidth+","+box.height/el.offsetHeight+")"});
    face.appendChild(copy);ghost.appendChild(face);return face;
  };
  half(false);
  const flap=half(true);
  const back=document.createElement("div");
  back.className="fold-back";back.style.backgroundColor=getComputedStyle(el).backgroundColor;
  ghost.appendChild(back);
  const dx=end.left+end.width/2-box.left-box.width/2,dy=end.top+end.height/2-box.top-box.height/4;
  return ()=>{
    document.body.appendChild(ghost);
    const hinge=[{transform:"rotateX(0deg)"},{transform:"rotateX(179deg)"}];
    flap.animate(hinge,{duration:380,easing:"ease-in-out",fill:"forwards"});
    back.animate([{transform:"rotateX(-180deg)"},{transform:"rotateX(-1deg)"}],{duration:380,easing:"ease-in-out",fill:"forwards"});
    const flight=ghost.animate([
      {transform:"none",opacity:1},
      {transform:"translate(3px,-15px) rotate(-5deg) scale(.92)",offset:.38,opacity:1},
      {transform:"translate("+dx+"px,"+dy+"px) rotate(12deg) scale(.035)",opacity:0}
    ],{duration:690,easing:"cubic-bezier(.46,0,.36,1)"});
    flight.finished.then(()=>ghost.remove(),()=>ghost.remove());
    slot.animate([{transform:"scale(1)"},{transform:"scale(1.12)"},{transform:"scale(1)"}],{delay:520,duration:260});
  };
}
