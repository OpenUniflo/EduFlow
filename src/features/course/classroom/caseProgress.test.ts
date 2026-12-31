import {expect,it} from "vitest";
import {caseProgress,presentCaseProofs} from "./caseProgress";
import type {Attempt} from "./taskReview";
import type {PracticeSettings} from "./model";

const task:PracticeSettings={submissionMode:"proofs",minimumRuns:1,cases:[
  {id:"a",input:{n:1},name:"甲"},{id:"b",input:{n:2},name:"乙"},
]};
const work={digest:"same",definition:{workflowId:"w",revision:4}};
const row=(id:string,index:number,revision=4)=>({
  caseId:task.cases[index].id,runId:id,document:{definition:{...work.definition,revision}},
  input:task.cases[index].input,digest:"same",releaseId:"release",
} as Attempt);
it("keeps a fixed denominator and excludes other revisions even with the same execution digest",()=>{
  const history=[row("old",0,2),{...row("other",0),releaseId:"old"},{...row("wrong",0),input:{n:9}},
    {...row("binding",0),outputInputs:{source:"changed"}}];
  const state=()=>caseProgress(task,work,history,"release",{});
  expect(state()).toMatchObject({covered:0,total:2,minimum:2,next:{id:"a"}});
  history.push(row("second",1),row("second",1));
  expect(state()).toMatchObject({covered:1,total:2,count:1,next:{id:"a"}});
  history.push(row("first",0));
  expect(state()).toMatchObject({covered:2,total:2,count:2,next:undefined});
  expect(state().recent.map(r=>r.caseId)).toEqual(["a","b"]);
  expect(caseProgress({...task,minimumRuns:3},work,history,"release",{}).next?.id).toBe("a");
});
it("does not turn definition-only work or optional result cases into extra proof requirements",()=>{
  expect(caseProgress({...task,submissionMode:"definition"},work,[],"release",{}).next).toBeUndefined();
  const result=caseProgress({...task,submissionMode:"results",minimumRuns:0,resultFields:[
    {caseId:"b",field:"n",type:"number",required:true}
  ]},work,[row("second",1)],"release",{});
  expect(result).toMatchObject({covered:1,total:1,next:undefined});
});

it("checks the local proof against the active release, work, case and version after reopening",()=>{
  const launch={deliveryId:"d",releaseId:"release",courseId:"course",assignmentId:"task",workflowTemplateId:"template"};
  const delivery={id:"d",releaseId:"release",task:{...task,id:"task",courseId:"course",workflowTemplateId:"template"}} as Parameters<typeof presentCaseProofs>[0];
  const history=[row("first",0),row("second",1)];
  const proofs=history.map(attempt=>({
    runId:attempt.runId,mode:"live",status:"success",finishedAt:"2026-01-01T00:00:00Z",
    launchContext:{...launch,caseId:attempt.caseId},...work.definition,
  })) as unknown as Parameters<typeof presentCaseProofs>[2];
  const check=(runs:typeof proofs)=>[...presentCaseProofs(delivery,history,runs)];
  expect(check([])).toEqual([]);
  expect(check(proofs.slice(1))).toEqual(["second"]);
  expect(check(proofs)).toEqual(["first","second"]);
  for(const changed of [{revision:5},{status:"failed" as const},{workflowId:"other"},
    {launchContext:{...launch,caseId:"a",deliveryId:"other"}},{launchContext:{...launch,caseId:"b"}}]){
    expect(check([{...proofs[0],...changed}])).toEqual([]);
  }
});
