import { expect, it } from "vitest";
import { classroomCourseRuntime } from "../../src/features/course/classroom/courseCatalog";
import { courseMap, teachingOrder, type ClassCourseMap } from "../../src/features/course/classroom/courseMap";
import { issuedCourseMap } from "./classCourseGraph";
import { classPointProgress } from "./classPointProgress";
import { projectPlatformCourse, releaseTables } from "./platformEdition";
import { platformTasks } from "./platformTasks";
import { buildClassTasks, readAnswerArtifact } from "./classPractice";

const map:ClassCourseMap = {
  title:"Sample",chapters:[{id:"chapter",title:"First",nodes:[{
    id:"draft-p",title:"Practice",content:"",materials:[],
    tasks:[{id:"a",title:"Task",required:true,practiceOnly:true}],
  }]}],
};
function sample(){
  const runtime = classroomCourseRuntime(map,"room","course",1);
  Object.assign(runtime.assignments[0],{
    description:"Sample",expectedOutput:"Result",acceptanceCriteria:["Valid"],
    workflowTemplateId:"template",classPractice:{minimumRuns:1,cases:[{name:"Case",id:"case",input:{}}]},
  });
  return runtime;
}
const titles = new Map([["draft-p","Practice"]]);
const privatePoints = new Set(titles.keys());
it("retains placement through both projections without a knowledge target",()=>{
  const runtime=sample();
  expect(runtime.assignmentCoverages).toEqual([]);
  const result=buildClassTasks(runtime,titles,{},privatePoints);
  expect(result.excluded).toEqual([]);
  expect(result.tasks[0]).toMatchObject({practicePointId:"draft-p",knowledge:[]});
  const projected=courseMap(runtime,new Map([["draft-p",{title:"Practice",description:""}]]));
  expect(projected.chapters[0].nodes[0].tasks).toEqual(map.chapters[0].nodes[0].tasks);
});
it("uses the edition’s teaching order for co-located practices despite reversed storage and delivery order",()=>{
  const runtime=sample();
  const later={...runtime.assignments[0],order:1,mode:"instruction" as const,completionCriterion:"submitted" as const};
  const first={...later,id:"z",title:"First",order:0};
  runtime.assignments=[later,first];
  const tasks=buildClassTasks(runtime,titles,{},privatePoints,true).tasks;
  const projected=courseMap(runtime,new Map([["draft-p",{title:"Practice",description:""}]]));
  const ids=(m:ClassCourseMap)=>m.chapters[0].nodes[0].tasks.map(t=>t.id);
  const frozen={...structuredClone(projected),teaching:teachingOrder(runtime)};
  frozen.chapters[0].nodes[0].tasks=runtime.assignments.map(({id,title,completionCriterion})=>
    ({id,title,mode:"instruction" as const,required:true,practiceOnly:true,completionCriterion}));
  const grant={id:"grant",courseId:runtime.course.id,courseTitle:map.title,classId:"room",className:"Room",revision:1,publishedAt:"2026-01-01"};
  const rows=runtime.assignments.map(({id,title})=>({taskId:id,title,id:"delivery-"+id,roundId:"round-"+id,
    roundNumber:1,revision:1,publishedAt:grant.publishedAt}));
  const next=classPointProgress("student",grant,frozen,rows,1,new Set());
  const platform=projectPlatformCourse({id:grant.courseId},releaseTables.map(key=>
    key==="course_curricula"?[{course_id:grant.courseId}]:
    key==="course_assignments"?[first,later].map(task=>({...task,course_id:grant.courseId,display_order:task.order})):[]),frozen);
  expect(next).toMatchObject({nextTaskId:"z",nextPractice:{taskId:"z",deliveryId:"delivery-z"}});
  expect(ids(issuedCourseMap(frozen,rows,1))).toEqual(["z","a"]);
  expect(ids(issuedCourseMap(frozen,rows.slice(0,1),1))).toEqual(["a"]);
  expect(ids(platform!.editionMap!)).toEqual(["z","a"]);
  expect(ids(projected)).toEqual(["z","a"]);
  expect(tasks.map(t=>t.id)).toEqual(["z","a"]);
  expect(ids(frozen)).toEqual(["a","z"]);
  expect(ids(issuedCourseMap({...frozen,teaching:undefined},rows,1))).toEqual(["a","z"]);
});
it("rejects unverified, detached and conflicting positions",()=>{
  const runtime=sample();
  expect(buildClassTasks(runtime,titles).tasks).toEqual([]);
  expect(buildClassTasks({...runtime,curriculumCoverages:[]},titles,{},privatePoints).tasks).toEqual([]);
  runtime.assignmentCoverages.push({id:"link",assignmentId:"a",nodeId:"draft-p",role:"assess"});
  expect(buildClassTasks(runtime,titles,{},privatePoints).tasks).toEqual([]);
});

it("only offers general tasks on enabled releases and never inherits old workflow settings",()=>{
  const runtime=sample();
  runtime.assignments[0].mode="instruction";
  expect(buildClassTasks(runtime,titles,{},privatePoints).tasks).toEqual([]);
  const result=buildClassTasks(runtime,titles,{},privatePoints,true);
  expect(result.tasks[0]).toMatchObject({mode:"instruction",cases:[],minimumRuns:0,knowledge:[],workflowTemplateId:""});
  const projected=courseMap(runtime,new Map([["draft-p",{title:"Practice",description:""}]]));
  expect(classroomCourseRuntime(projected,"room","course",1).assignments[0].mode).toBe("instruction");
  runtime.assignments[0].acceptanceCriteria=[];
  expect(buildClassTasks(runtime,titles,{},privatePoints,true).excluded[0].field).toBe("criteria");
});

it("validates the frozen answer and rejects credentials, attachments, unsafe links and empty submissions",()=>{
  const answer = (text:string)=>({version:2,response:{kind:"answer",text}});
  const valid = answer("Summary\n链接：https://example.invalid/result");
  expect(readAnswerArtifact(valid)).toEqual(valid);
  for(const text of ["  ", "a".repeat(12001), "链接：javascript:alert(1)", "https://user:password@example.invalid",
    "链接：https://example.invalid/?token=private", "Bearer abcdefghijkl", "blob:https://example.invalid"]) {
    expect(()=>readAnswerArtifact(answer(text))).toThrow();
  }
  expect(()=>readAnswerArtifact({...valid,pack:{}})).toThrow();
  expect(()=>readAnswerArtifact({...valid,response:{...valid.response,attachments:[]}})).toThrow();
});

it("keeps the independent run minimum on both audiences without exposing expected answers",()=>{
  const runtime=sample(), task=runtime.assignments[0];
  task.completionCriterion="submitted";
  const cases=["first","second"].map(id=>({id,name:id,input:{},expected:{private:true}}));
  task.classPractice={minimumRuns:3,cases,guidance:{source:"preset",criteria:[{id:"one",name:"Result",description:""}]}};
  const generate=()=>buildClassTasks(runtime,titles,{},privatePoints,true);
  expect(generate().tasks[0]).toMatchObject({minimumRuns:3,cases});
  const projected=platformTasks(runtime)[0];
  expect(projected.practice).toMatchObject({minimumRuns:3,cases:[{id:"first"},{id:"second"}]});
  expect(projected.practice?.cases[0]).not.toHaveProperty("expected");
  const schema={type:"object",properties:{answer:{type:"string"}}};
  const compiled=generate().tasks.map(t=>({...t,inputSchema:schema,outputSchema:schema}));
  const publication=platformTasks(runtime,{issues:[],tasks:compiled})[0];
  expect(publication.practice).toMatchObject({minimumRuns:3,inputSchema:schema,outputSchema:schema,cases:[{id:"first"},{id:"second"}]});
  expect(publication.practice?.cases[0]).not.toHaveProperty("expected");
  expect(publication.practice).not.toHaveProperty("acceptanceCriteria");
  expect(()=>platformTasks(runtime,{issues:[],tasks:[]})).toThrow();
  for(const invalid of [[],[cases[0],cases[0]]]){
    task.classPractice.cases=invalid;
    expect(generate().excluded[0]).toMatchObject({field:"cases",id:task.id});
    expect(()=>platformTasks(runtime)).toThrow(/案例/);
  }
});
