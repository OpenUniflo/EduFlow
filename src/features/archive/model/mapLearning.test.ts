import {expect,it} from "vitest";
import {mapLearningEntries} from "./mapLearning";
import type {MicroLearningPath} from "../../learning/micro/microLearning";

it("offers only standalone Learn paths, preserving path identity and reading existing progress",()=>{
  const path={id:"optional",title:"Sample",knowledgeId:"n",mode:"learn",required:false,
    status:"published",scope:"global",units:[{steps:[{}]}]} as MicroLearningPath;
  const paths=[path,{...path,id:"required",required:true},{...path,id:"course",courseId:"c"},
    {...path,id:"hidden",scope:"course" as const},{...path,id:"empty",units:[]},
    {...path,id:"draft",status:"draft" as const},{...path,id:"other",knowledgeId:"other"}];
  expect(mapLearningEntries("n",{listPathsForKnowledge:()=>paths,
    getPathProgress:pathId=>({pathId,status:pathId==="required"?"in_progress":"completed",updatedAt:"2026-01-01"})}))
    .toEqual([{id:"required",completed:false,label:"继续学习 · Sample"},{id:"optional",completed:true,label:"复习 · Sample"}]);
});
