import { expect, it } from "vitest";
import { groupStudentDeliveries } from "@/features/course/classroom/courseCatalog";
import { classSearchItems } from "@/features/course/classroom/courseDirectory";

const grant={id:"access/a",classId:"a",courseId:"course",className:"一班",courseTitle:"分析",revision:2,publishedAt:"2026-01-01"};
const task={...grant,id:"first",title:"练习",started:false,latest:null,taskId:"practice",roundNumber:1};
const counts=[{...grant,chapterCount:1,knowledgeCount:1,learnedCount:0,sections:[{id:"p&1",title:"样例",chapter:"第一章"}]}];

it("opens an issued reading without tasks and ignores other versions or classes",()=>{
  const groups=groupStudentDeliveries([], [grant,{...grant,classId:"b",id:"access/b",className:"二班"}]);
  const rows=classSearchItems(groups,counts,true);
  expect(rows.filter(r=>r.title==="样例").map(r=>r.path)).toEqual(["/classwork/access%2Fa/course?point=p%261"]);
  expect(rows.filter(r=>r.title==="分析").map(r=>r.meta).sort()).toEqual(["一班 · 第 2 版","二班 · 第 2 版"]);
  expect(classSearchItems(groups,[{...counts[0],revision:1}],true)).toHaveLength(2);
  expect(classSearchItems([],counts,true)).toEqual([]);
});

it("targets the current round in each class and omits details for an empty query",()=>{
  const groups=groupStudentDeliveries([task,{...task,id:"second",roundNumber:2},{...task,id:"other",classId:"b",className:"二班"}]);
  expect(classSearchItems(groups,[],false)).toHaveLength(2);
  const hits=classSearchItems(groups,[],true).filter(r=>r.title==="练习");
  expect(hits.map(h=>h.path).sort()).toEqual(["/classwork/other/course?task=other","/classwork/second/course?task=second"]);
});
