import assert from "node:assert/strict";
import {arrangePapers,fitBounds} from "../lib/wall-layout.ts";
import {overlaps,paperBounds} from "../lib/paper-placement.ts";
import {paperSchema} from "../lib/wall-model.ts";
import {wallSurfaceStyle,zoomAt} from "../lib/wall-camera.ts";
import {randomUUID} from "node:crypto";

const anchor={x:739,y:431};
const start={x:-422,y:81,scale:1};
const surface=wallSurfaceStyle(start,start);
let camera=start;
for(let i=0;i<480;i++){
  const factor=Math.exp((Math.floor(i/80)%2?1:-1)*.0252);
  const next=zoomAt(camera,factor,anchor);
  for(const axis of ["x","y"]){
    assert.ok(Math.abs((anchor[axis]-camera[axis])/camera.scale-(anchor[axis]-next[axis])/next.scale)<1e-8);
  }
  const style=wallSurfaceStyle(next,next);
  assert.equal(style.width,surface.width);
  assert.equal(style.height,surface.height);
  if(camera.scale===next.scale)assert.equal(next,camera);
  camera=next;
}
assert.equal(camera.scale,1.8);
assert.equal(zoomAt(start,.01,anchor).scale,.3);
const overview={...start,scale:.17};
assert.equal(zoomAt(overview,.5,anchor),overview);
assert.equal(wallSurfaceStyle(overview,overview).width,wallSurfaceStyle({...overview,scale:.24},{...overview,scale:.24}).width);
console.log("PASS anchored wheel reversal, zoom limits and stable wall dimensions");

const recent=paperBounds({x:56,y:62},326,538,-1.3);
const sample=Array.from({length:15},(_,i)=>({id:randomUUID(),zone:["学习","创作","生活"][i%3],x:i*17,y:112,width:304,height:260+(i%4)*133,tilt:i%2?5:-5}));
const {moves,boxes}=arrangePapers(sample,recent,4);
assert.equal(moves.length,sample.length);
assert.equal(moves[1].id,sample[3].id);
for(const [i,a] of boxes.entries())for(const b of boxes.slice(i+1))assert.ok(!overlaps(a,b));
for(const [width,height] of [[320,510],[390,776],[1024,650],[1920,1080]]){
  const view=fitBounds(boxes,width,height);
  for(const b of boxes){
    assert.ok(b.left*view.scale+view.x>=0 && b.right*view.scale+view.x<=width);
    assert.ok(b.top*view.scale+view.y>=0 && b.bottom*view.scale+view.y<=height-78);
  }
}
assert.equal(arrangePapers(sample,{...recent,right:6000},4),null);
const paper={id:randomUUID(),kind:"paper",color:"sage",x:0,y:0,tilt:0,note:"",title:"示例",archivedAt:null,createdAt:0,stages:[{id:randomUUID(),text:"检查",done:false}]};
assert.deepEqual(paperSchema.parse(paper),paper);
assert.equal(paperSchema.parse({...paper,zone:" 创作 "}).zone,"创作");
assert.ok(!paperSchema.safeParse({...paper,zone:"过长".repeat(15)}).success);
console.log("PASS zone order, 15 non-overlapping rotated sheets, four viewport sizes, out-of-bounds rejection, legacy and new schemas");
if(process.argv.includes("--integration")){
  const {registerVerified,request,jar,base}=await import("./account-test-client.mjs");
  const cookies=jar();
  await registerVerified("zones-"+randomUUID()+"@example.invalid","分区验收",randomUUID(),cookies);
  const put=(item,revision)=>request("/api/items",{method:"PUT",cookies,body:{item,revision}});
  const read=async()=>{const res=await fetch(base+"/api/items",{headers:{"X-Paper-Zones":"1",Cookie:[...cookies].map(pair=>pair.join("=")).join("; ")}});return (await res.json()).items[0];};
  assert.equal((await put({...paper,zone:"学习"},0)).status,200);
  const legacy=(await request("/api/items",{cookies})).data.items[0];
  assert.ok(!Object.hasOwn(legacy,"zone"));
  assert.equal((await put({...paper,title:"旧版修改"},1)).status,200);
  assert.equal((await read()).zone,"学习");
  assert.equal((await put({...paper,zone:"生活"},1)).status,409);
  assert.equal((await put({...paper,zone:""},2)).status,200);
  assert.equal((await read()).zone,"");
  console.log("PASS real PostgreSQL zone roundtrip, legacy edit, stale write refusal and explicit zone clearing");
}
