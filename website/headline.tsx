import React from "react";

function Letters({text, start}:{text:string; start:number}){
  return <>{[...text].map((glyph,i)=>
    <span className="glyph" key={glyph} style={{animationDelay:(start+i*85)+"ms"}}>{glyph}</span>
  )}</>;
}

export function Headline(){
  return <h1 className="constellation" aria-label="把想法，贴在纸上">
    <span className="verse" aria-hidden="true">
      <Letters text="把" start={70}/>
      <span className="thought">
        <Letters text="想法" start={155}/>
        <span className="trajectory">
          <svg viewBox="0 0 240 100" preserveAspectRatio="none">
            <defs>
              <linearGradient id="filament" x1="0" x2="1" y2=".4">
                <stop stopColor="#f9ac66" stopOpacity=".42"/>
                <stop offset=".47" stopColor="#ffc598"/>
                <stop offset=".83" stopColor="#fff3d6"/>
                <stop offset="1" stopColor="#ffa365" stopOpacity=".68"/>
              </linearGradient>
            </defs>
            <ellipse cx="120" cy="50" rx="120" ry="50" pathLength="1" stroke="url(#filament)" vectorEffect="non-scaling-stroke"/>
          </svg>
          <span className="comet"/>
        </span>
      </span>
    </span>
    <span className="verse" aria-hidden="true"><Letters text="贴在纸上" start={355}/></span>
  </h1>;
}
