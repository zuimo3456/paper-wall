type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

// Only the frost layer fades. Feather the sides of each opening and ease in
// with distance, so touching an edge does not switch the whole bar on/off.
export function frostMask(bar: Box, papers: Box[]) {
  const layers: string[] = [];
  for (const paper of papers) {
    const top = Math.max(paper.top, bar.top), bottom = Math.min(paper.bottom, bar.bottom);
    const left = Math.max(paper.left, bar.left), right = Math.min(paper.right, bar.right);
    if (right <= left || bottom <= top) continue;
    const amount = Math.min(1, (bottom-top)/24, (right-left)/36);
    const tint = 'rgb(0 0 0 / ' + (1 - amount * .89).toFixed(2) + ')';
    const x = Math.round(paper.left-bar.left), end = Math.round(paper.right-bar.left);
    const feather = Math.min(16, Math.floor((end-x)/3));
    layers.push(`linear-gradient(90deg,#000 ${x-feather}px,${tint} ${x+feather}px ${end-feather}px,#000 ${end+feather}px)`);
  }
  return layers.join(',');
}

export function installWallGlass(plane: HTMLElement, bounds: (paper: HTMLElement) => Box) {
  const shell = plane.closest<HTMLElement>(".studio")!;
  let frame = 0, moving = false;
  let papers: HTMLElement[] = [], bars: HTMLElement[] = [];
  function schedule() {
    if (!frame) frame = requestAnimationFrame(paint);
  }
  function paint() {
    frame = 0;
    // Batch all layout reads before writes. Never trigger a React render on pan.
    const boxes = papers.filter(el=>!el.classList.contains("zone-hidden")).map(bounds);
    const masks = bars.map(bar => frostMask(bar.getBoundingClientRect(), boxes));
    if (moving) {
      moving = [plane,...papers].some(el => el.getAnimations().some(a =>
        a instanceof CSSTransition && a.playState === "running" &&
        ["left","top","transform"].includes(a.transitionProperty)));
      if (moving) schedule();
    }
    bars.forEach((bar, i) => {
      if (bar.style.getPropertyValue("--frost-mask") === masks[i]) return;
      if (masks[i]) bar.style.setProperty("--frost-mask", masks[i]);
      else bar.style.removeProperty("--frost-mask");
    });
  }
  const sizes = new ResizeObserver(schedule);
  const motion = new MutationObserver(schedule);
  function refresh() {
    sizes.disconnect();
    motion.disconnect();
    papers = Array.from(plane.querySelectorAll<HTMLElement>(":scope > .paper"));
    bars = Array.from(shell.querySelectorAll<HTMLElement>(":scope > .topbar,:scope > .wall-controls,:scope > .arrange-bar"));
    for (const el of [...bars, ...papers, shell]) sizes.observe(el);
    for (const el of [plane, ...papers]) {
      motion.observe(el, {attributes:true, attributeFilter:["style","data-flex-depth","inert"]});
    }
    schedule();
  }
  // Paper insertion/deletion and the arrange preview can replace entire bars.
  const children = new MutationObserver(refresh);
  children.observe(shell, {childList:true});
  children.observe(plane, {childList:true});
  // CSS transitions during layout preview change the box without changing style.
  function transition(event: TransitionEvent) {
    if (!(event.target instanceof HTMLElement) ||
        (event.target !== plane && event.target.parentElement !== plane) ||
        !["left","top","transform"].includes(event.propertyName)) return;
    moving = true;
    schedule();
  }
  plane.addEventListener("transitionrun", transition);
  plane.addEventListener("animationend", schedule);
  refresh();
  return () => {
    if (frame) cancelAnimationFrame(frame);
    sizes.disconnect();
    motion.disconnect();
    children.disconnect();
    plane.removeEventListener("transitionrun", transition);
    plane.removeEventListener("animationend", schedule);
    for (const bar of bars) bar.style.removeProperty("--frost-mask");
  };
}
