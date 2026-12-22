import {expect,it} from "vitest";
import type {PracticeTask} from "../classroom/model";
import {readOutputSnapshot} from "./outputSnapshot";

const task:PracticeTask={
  id:"task",courseId:"c",title:"Sample",courseTitle:"Course",minimumRuns:1,workflowTemplateId:"starter",
  knowledge:[],materials:[],prerequisites:[],description:"",acceptanceCriteria:[],requirements:[],expectedOutput:"",
  cases:[{id:"test",name:"Test",input:{}}],
  outputSchema:{type:"object",properties:{text:{type:"string"},rows:{type:"array",items:{type:"integer"}}}},
  outputContract:{references:[],outputs:[{id:"result",field:"rows",name:"Result",type:"json"},
    {id:"message",field:"text",name:"Message",type:"text"}]},
};
const snapshot={type:"json",value:[1,2],generatedAt:"2026-01-01T12:00:00Z",caseId:"test",runId:crypto.randomUUID()};
it("accepts exactly one declared field and a run reference, never an inferred result",()=>{
  expect(readOutputSnapshot(task,"result",snapshot)).toEqual(snapshot);
  for(const override of [{runId:undefined},{caseId:"unknown"},{type:"text"},{value:["x"]},{other:"data"}])
    expect(()=>readOutputSnapshot(task,"result",{...snapshot,...override})).toThrow();
  expect(()=>readOutputSnapshot(task,"missing",snapshot)).toThrow();
});
it("rejects credentials and temporary references in the projected field",()=>{
  for(const value of ["Bearer abcdefghijkl","file:///private","https://example.invalid/?access_token=secret",
    "https://user:password@example.invalid/","https://example.invalid/?X-Amz-Signature=sample"])
    expect(()=>readOutputSnapshot(task,"message",{...snapshot,type:"text",value})).toThrow();
});
