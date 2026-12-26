import {expect,it} from "vitest";
import {editionDraft,editionRelations} from "./editionDraft";
import {referenceBody} from "../learningPoints/reference";

const node={id:"a",title:"A",revisionId:"r1",supplement:"Extra",content:"Body\n\nExtra",materials:[{id:"m",version:4,title:"M",content:""}],tasks:[]};
const edge={id:"old",source:"a",target:"b",strength:"hard" as const};
const map={title:"Test",chapters:[{id:"chapter",title:"Title",nodes:[node,
  {...node,id:"b",content:"Extra",readingRequired:true,minimumReadingSeconds:30}]}],relations:[edge]};
it("A58 reopens published content with its additions, required reading and local relations",()=>{
  const state=editionDraft("c",map,"edition1");
  expect(state).toMatchObject({baseRevision:"edition1",pointReferences:{a:{revisionId:"r1",description:"Body",supplement:"Extra"}},
    materialVersions:{m:4},requiredReadings:["b"],readingSeconds:{b:30}});
  expect(referenceBody(state.pointReferences!.b)).toBe("Extra");
  const current={...edge,id:"live",strength:"soft" as const};
  expect(editionRelations(map,state,[current])).toEqual([edge]);
  state.pointReferences!.a.revisionId="r2";
  expect(editionRelations(map,state,[current])).toEqual([current]);
});
it("A58 refuses inconsistent source proofs",()=>{
  const invalid={...node,content:"Unrelated"};
  expect(()=>editionDraft("c",{...map,chapters:[{...map.chapters[0],nodes:[invalid]}]})).toThrow();
});

it("A58 restores the selected edition or matching saved draft and rejects stale or foreign data",async()=>{
  const {restoreDraft}=await import("./restoreDraft");
  const {routeOnlyRuntime:runtime}=await import("../runtime/courseFoundation.fixture");
  const course={...runtime,editionMap:map,revision:"r1"};
  const restored=restoreDraft(course,{draft:null,baseMicroPaths:[]},true);
  expect(restored.state.pointReferences?.a.supplement).toBe("Extra");
  const sample={id:"case",name:"Sample",input:{question:"One"}};
  const task={id:"practice",courseId:course.course.id,mode:"workflow" as const,order:0,title:"Task",description:"Answer",
    requirements:[],acceptanceCriteria:["Check"],expectedOutput:"Text",workflowTemplateId:"template",
    pointPlacement:{nodeId:"a",required:true},classPractice:{minimumRuns:3,cases:[sample]}};
  const publicEdition={...course,assignments:[task]};
  const held={...task,id:"held",order:1,pointPlacement:undefined};
  const answer={task:task.id,template:"template",sample:sample.id,input:sample.input,expected:{answer:"Private"}};
  const source={course_id:course.course.id,revision:course.revision,unassigned:{assignments:[held]},answers:[answer]};
  const original=restoreDraft(publicEdition,{draft:null,baseMicroPaths:[],practiceSource:source},true).base;
  expect(original.assignments.map(a=>a.id)).toEqual(["practice","held"]);
  expect(original.assignments[0].classPractice?.cases[0].expected).toEqual(answer.expected);
  const {arrangedPracticeIds}=await import("./editionPractice");
  expect([...arrangedPracticeIds(original)]).toEqual(["practice"]);
  expect(publicEdition.assignments).toHaveLength(1);
  expect(sample).not.toHaveProperty("expected");
  for(const inconsistent of [{revision:"other"},{course_id:"other"},{unassigned:{assignments:[task]}},
    {answers:[answer,answer]},{answers:[{...answer,input:{question:"Changed"}}]}]){
    expect(()=>restoreDraft(publicEdition,{draft:null,baseMicroPaths:[],practiceSource:{...source,...inconsistent}},true)).toThrow(/不一致/);
  }
  const previewRuntime={...course,chapters:course.chapters.map(c=>({...c,title:"Edited chapter"}))};
  const draft={state:restored.state,previewRuntime,revision:3,updatedAt:"2026-01-01"};
  const read={draft,baseMicroPaths:[]};
  for(const preview of [true,false]){
    const reopened=restoreDraft(course,read,preview);
    expect(reopened.revision).toBe(3);
    expect(reopened.base.chapters[0].title).toBe("Edited chapter");
    expect(reopened.base.course).toBe(course.course);
  }
  expect(()=>restoreDraft({...course,revision:"r2"},read,true)).toThrow(/基版/);
  expect(()=>restoreDraft({...course,course:{...course.course,id:"other"}},read,true)).toThrow(/不匹配/);
});
