import {mountOrbit} from "../accounts-web/paper-orbit";
import {paperFinish} from "./paper-finish";

// Keep installed personal PWAs launched at their original start URL on the private app.
if ((matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & {standalone?:boolean}).standalone)
  && location.pathname === "/") {
  location.replace("/personal" + location.search + location.hash);
} else {
  const el = <T extends HTMLElement = HTMLElement>(selector:string) => document.querySelector<T>(selector)!;
  const hero = el(".hero");
  const headline=hero.querySelector<HTMLElement>(".constellation");
  const orbit = mountOrbit(el(".sculpture"), el<HTMLCanvasElement>(".sky canvas"),
    headline ? paperFinish : undefined);
  const works = ["Helix", "Bloom", "Eclipse"];
  let index = 0, paused = false, visible = true;
  function step(n:number){
    index = (index + n + works.length) % works.length;
    orbit.setVariant(index);
    el(".caption span").textContent = "0" + (index+1);
    el(".caption b").textContent = works[index];
  }
  el("#prev").onclick = () => step(-1);
  el("#next").onclick = () => step(1);
  const button = el("#pause");
  function playback(){
    button.setAttribute("aria-label",paused ? "播放动效" : "暂停动效");
    button.classList.toggle("paused",paused);
    hero.classList.toggle("still",paused || !visible);
    orbit.pause(paused || !visible);
  }
  button.onclick = () => { paused = !paused; playback(); };
  const replay = hero.querySelector<HTMLButtonElement>("#replay");
  if(replay)replay.onclick=()=>{
    paused=false;
    orbit.replay();
    playback();
    if(headline){
      // Finished keyframes are absent from getAnimations(). Recreate the
      // animation timeline, keeping the actual heading and its accessible name.
      headline.classList.add("resetting");
      void headline.offsetWidth;
      headline.classList.remove("resetting");
    }
  };
  el(".controls").hidden = false;
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    playback();
  });
  observer.observe(el(".sculpture"));
}
