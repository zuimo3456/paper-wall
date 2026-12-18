export type View = {x:number;y:number;scale:number;overviewTop?:number};
const minScale=.3;
const maxScale=1.8;
// Shift the surface by two complete 960px mineral tiles to keep the grain aligned.
const wallPeriod=1920;

export function zoomAt(view:View,factor:number,anchor:{x:number;y:number}):View {
  // Fit-all can start below the interactive floor. Never jump out of it.
  const scale=Math.max(Math.min(view.scale,minScale),Math.min(maxScale,view.scale*factor));
  if(scale===view.scale&&!view.overviewTop)return view;
  const ratio=scale/view.scale;
  return {scale,x:anchor.x-(anchor.x-view.x)*ratio,y:anchor.y-(anchor.y-view.y)*ratio};
}

export function wallSurfaceStyle(camera:View,from:View) {
  // Keep one stable surface throughout normal zoom. Resizing the texture
  // on each wheel tick forces WebView2 to raster it again.
  // Only fit-all and layout preview may need more coverage.
  // Below 30% grow by whole octaves, so leaving overview also reuses tiles.
  const scale=Math.min(camera.scale,from.scale);
  const floor=scale>=minScale?minScale:minScale/2**Math.ceil(Math.log2(minScale/scale));
  const extent=(axis:"x"|"y")=>{
    const start=-from[axis]/from.scale,end=-camera[axis]/camera.scale;
    const origin=Math.floor(Math.min(start,end)/wallPeriod)*wallPeriod;
    const extra=Math.abs(end-start)+wallPeriod;
    return {origin,size:`calc(${100/floor}% + ${extra}px)`};
  };
  const x=extent("x"),y=extent("y");
  return {
    width:x.size,height:y.size,
    transform:`translate3d(${x.origin}px,${y.origin}px,0)`
  };
}
