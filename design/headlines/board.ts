const find = <T extends HTMLElement = HTMLElement>(selector:string) => document.querySelector<T>(selector)!;
const overview = find("#overview"), sample = find("#sample"), switcher = find(".switcher");
const samples = Array.from(document.querySelectorAll<HTMLButtonElement>(".choice"));
const options = Array.from(document.querySelectorAll<HTMLButtonElement>(".switcher [data-id]"));
const label = "paperwall · 标题选稿";
let index=-1, mounted=false;
function replay(){
  const scope = index < 0 ? overview : sample;
  for (const heading of scope.querySelectorAll(".art")) {
    for (const animation of heading.getAnimations({subtree:true})) {
      animation.currentTime = 0;
      animation.play();
    }
  }
}
function select(next:number){
  const previous=index;
  index=next;
  overview.hidden=index>=0;
  switcher.hidden=sample.hidden=index<0;
  if(index<0){
    document.title = label;
    if(previous>=0) samples[previous].focus();
    return;
  }
  const chosen = samples[index];
  find(".display").replaceChildren(chosen.querySelector(".art")!.cloneNode(true));
  options.forEach((option,i)=>option.setAttribute("aria-pressed",String(i===index)));
  document.title = options[index].ariaLabel + " · " + label;
  window.scrollTo(0,0);
  options[index].focus({preventScroll:true});
  if(!mounted){
    mounted=true;
    void import("../../website/motion");
  }
}
function choose(i:number){
  if(i===index){replay();return;}
  const id=samples[i]?.dataset.id;
  history.replaceState(null,"",location.pathname+(id?"#"+id:""));
  select(i);
}
samples.forEach((choice,i)=>choice.onclick=options[i].onclick=()=>choose(i));
find("#all").onclick=()=>choose(-1);
for(const button of document.querySelectorAll<HTMLButtonElement>("[data-replay]"))button.onclick=replay;
document.addEventListener("keydown",event=>{
  if(event.metaKey||event.ctrlKey||event.altKey)return;
  const key=event.key;
  if(key==="Escape"&&index>=0)choose(-1);
  if(key==="ArrowRight"||key==="ArrowLeft"){
    event.preventDefault();
    choose((index+(key==="ArrowRight"?1:index<0?0:-1)+samples.length)%samples.length);
  }
  const i=samples.findIndex(item=>item.dataset.id===key.toUpperCase());
  if(i>=0)choose(i);
});
const route=()=>{
  const i=samples.findIndex(item=>item.dataset.id===location.hash.slice(1).toUpperCase());
  if(i>=0||!location.hash)select(i);
};
window.addEventListener("hashchange",route);
route();
