import {newId} from "./new-id.ts";
import type {Paper} from "./wall-model";

type Steps=Paper["stages"];
export const templates=[
  {name:"复习备考",steps:["划定复习范围","梳理核心知识","限时练习","复盘错题"]},
  {name:"项目推进",steps:["明确交付目标","拆分任务","完成初版","测试与验收","交付并复盘"]},
  {name:"内容创作",steps:["确定选题","整理素材","完成初稿","校对与发布"]}
];

export function duplicateSteps(stages:Steps,keepDone:boolean):Steps{
  return stages.map(({text,done})=>({id:newId(),text,done:keepDone&&done}));
}

// Fill an empty slot or insert after the current step. Never replace authored text.
export function insertLines(stages:Steps,index:number,input:string):Steps{
  const rows=input.split(/\r\n?|\n/).map(line=>line.trim())
    .filter(Boolean).map(line=>{
      const value=line.replace(/^(?:[-*+•]\s+|\d+[.)]\s+|\d+[、）]\s*)/,"");
      const check=value.match(/^\[([ xX])\]\s*/);
      const text=value.slice(check?.[0].length??0).trim();
      if(!text||text.length>300)throw new Error("每行需要 1 到 300 个字，请调整后再粘贴。");
      return {id:newId(),text,done:!!check&&check[1]!==" "};
    });
  if(!rows.length)return stages;
  const at=index+(stages[index]?.text.trim()?1:0);
  const combined=[...stages.slice(0,at),...rows,...stages.slice(at)].filter(s=>s.text.trim());
  if(combined.length>30)throw new Error("合计超过 30 步，原步骤已保留。请分成两张计划。");
  return combined;
}
