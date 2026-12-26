import { describe, expect, it } from "vitest";
import { coursePositions } from "../../src/features/learning/state/pointProgress";
import { classPointProgress } from "./classPointProgress";
import type { TeachingCondition } from "../../src/shared/learning/teachingPrerequisites";

const date = "2026-01-01";
const grant = { id:"g",courseId:"c",courseTitle:"Sample",classId:"a",className:"A",revision:1,publishedAt:date };
const ids = ["a","b"];
const assignments = ids.map(id=>({id,pointPlacement:{nodeId:id,required:true},completionCriterion:"accepted" as const}));
const issued = ids.map(taskId=>({id:taskId,taskId,publishedAt:date,revision:1}));
type Status = "submitted" | "accepted" | "needs_revision";

function pair(condition:TeachingCondition, status?:Status, mastered=false, optional=false, withdrawn=false) {
  const edges=[{id:"edge",source:"a",target:"b",strength:"hard" as const,condition}];
  const latest=status && {status,created_at:date,reviewed_at:date,withdrawn_at:withdrawn?date:null};
  const knowledge=new Map<string,string>(mastered?[["a","mastered"]]:[]);
  const platforms=coursePositions({ids,knowledge,edges,coverages:[],micro:new Map(),
    assignments:assignments.map(task=>({...task,pointPlacement:{nodeId:task.id,required:!optional || task.id!=="a"}})),
    statuses:new Map(status && !withdrawn?[["a",status]]:[]),
  });
  const nodes=ids.map(id=>({id,title:id,content:"",materials:[],revisionId:id+"-1",
    tasks:[{id,title:id,required:!optional || id!=="a",practiceOnly:true,completionCriterion:"accepted" as const}]}));
  for(const classId of ["a","other"]) {
    const classroom=classPointProgress("student",{...grant,classId,id:classId},
      {title:"Course",chapters:[{id:"chapter",title:"One",nodes}],relations:edges},
      [{...issued[0],latest},issued[1]],1,new Set(knowledge.keys()),new Set(knowledge.keys()));
    expect(classroom.learned).toEqual([...platforms.completed]);
    expect(classroom.optional).toEqual(ids.filter(id=>platforms.positions.get(id)?.optional));
    expect(classroom.blocked??[]).toEqual([...platforms.blocked]);
    expect(classroom.awaitingReview).toEqual(ids.filter(id=>platforms.positions.get(id)?.review));
    expect(classroom.returned??[]).toEqual(ids.filter(id=>platforms.positions.get(id)?.returned));
  }
  expect(knowledge.size).toBe(Number(mastered));
  return platforms;
}

describe("one platform course and two independently scoped class grants",()=>{
  it("A48 excludes optional points and never unlocks by merely attaching a revision",()=>{
    for(const status of [undefined,"submitted","accepted"] as const) {
      const view=pair({kind:"completed"},status,false,true);
      expect(view.positions.get("a")?.optional).toBe(true);
      expect(view.completed.size).toBe(0);
      expect(view.accessible.has("b")).toBe(false);
    }
  });
  it("A49 rechecks the gate at every event without creating or deleting mastery",()=>{
    for(const status of [undefined,"submitted","needs_revision","submitted","accepted"] as const) {
      expect(pair({kind:"completed"},status).accessible.has("b")).toBe(status==="accepted");
    }
    expect(pair({kind:"completed"},"accepted",false,false,true).accessible.has("b")).toBe(false);
  });
  it("A52 distinguishes completed, mastered, and a specific approved task",()=>{
    expect(pair({kind:"mastered"},"accepted").accessible.has("b")).toBe(false);
    expect(pair({kind:"mastered"},"submitted",true).accessible.has("b")).toBe(true);
    expect(pair({kind:"completed"},"submitted",true).accessible.has("b")).toBe(false);
    expect(pair({kind:"accepted",taskId:"a"},"accepted",false,true).accessible.has("b")).toBe(true);
    expect(pair({kind:"accepted",taskId:"other"},"accepted").accessible.has("b")).toBe(false);
    expect(pair({kind:"accepted",taskId:"a"},"accepted",true,false,true).accessible.has("b")).toBe(false);
  });
});

it("A52 a blocked completion cannot suppress independently proven mastery or a named pass",()=>{
  const points=coursePositions({
    ids:["before","p","completion","mastery","receipt","soft"],
    knowledge:new Map([["p","mastered"]]),micro:new Map(),
    assignments:[{id:"work",pointPlacement:{nodeId:"p",required:true}}],
    statuses:new Map([["work","accepted"]]),coverages:[],
    edges:[
      {source:"p",target:"completion",strength:"hard"},
      {source:"p",target:"mastery",strength:"hard",condition:{kind:"mastered"}},
      {source:"p",target:"receipt",strength:"hard",condition:{kind:"accepted",taskId:"work"}},
      {source:"p",target:"soft",strength:"soft"},
      {source:"before",target:"p",strength:"hard"},
    ],
  });
  expect([...points.blocked]).toEqual(["p","completion"]);
  expect([...points.sources.get("completion")!]).toEqual(["p"]);
  expect(points.completed.has("p")).toBe(false);
  expect([...points.accessible]).toEqual(["before","mastery","receipt","soft"]);
});

it("A49 repeated placement does not weaken a required approval or invent its date",()=>{
  const repeated={id:"a",title:"A",materials:[],content:"",tasks:[
    {id:"a",title:"Task",required:true,practiceOnly:true,completionCriterion:"accepted" as const},
    {id:"a",title:"Task",required:true,practiceOnly:true,completionCriterion:"submitted" as const},
  ]};
  const map={title:"Course",chapters:[{id:"chapter",title:"One",nodes:[repeated]}]};
  const check=(reviewed_at?:string,snapshot=map)=>classPointProgress("s",grant,snapshot,[{...issued[0],
    latest:{status:"accepted",created_at:date,reviewed_at}}],1,new Set());
  expect(check().learned).toEqual([]);
  expect(check("2026-01-02")).toMatchObject({learned:[],waits:{a:"unverified"}});
  const consistent=structuredClone(map);
  consistent.chapters[0].nodes[0].tasks[1].completionCriterion="accepted";
  const separate={title:map.title,chapters:repeated.tasks.map((task,i)=>({
    id:"chapter-"+i,title:"Placement",nodes:[{...repeated,tasks:[task]}]}))};
  expect(check(undefined,separate).learned).toEqual([]);
  expect(check("2026-01-02",separate)).toMatchObject({learned:["a"],times:{a:{completedAt:Date.parse("2026-01-02")}}});
  expect(check(undefined,consistent).learned).toEqual([]);
  expect(check("2026-01-02",consistent)).toMatchObject({learned:["a"],times:{a:{completedAt:Date.parse("2026-01-02")}}});
});

it("A34 counts a started task as learning without inventing a receipt or credit",()=>{
  const scope=coursePositions({ids:["a"],knowledge:new Map(),edges:[],coverages:[],micro:new Map(),
    assignments:assignments.slice(0,1),statuses:new Map([["a","started"]])});
  expect(scope.positions.get("a")).toMatchObject({inProgress:true,complete:false,missingTasks:["a"]});
  const node={id:"a",title:"A",content:"",materials:[],tasks:[{id:"a",title:"A",practiceOnly:true,required:true}]};
  const result=classPointProgress("s",grant,{title:"C",relations:[],chapters:[{id:"1",title:"one",nodes:[node]}]},
    [{...issued[0],started:true}],1,new Set());
  expect(result.learning).toEqual(["a"]);
  expect(result.learned).toEqual([]);
  expect(result.awaitingReview).toEqual([]);
});
