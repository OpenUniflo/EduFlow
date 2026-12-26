import {expect,it} from "vitest";
import {parseAssignmentResponse} from "./assignmentEvaluator.js";
import {createWorkflowV2,createEditorV2} from "../../src/features/workflow/domain/v2/factory.js";
import {portablePackage} from "../../src/features/workflow/domain/v2/workflowPackage.js";
import {settingsSchema} from "../../src/features/course/classroom/practiceSettings.js";
import {caseDeclarations,readWorkArtifact} from "../../src/features/course/classroom/workArtifact.js";
import type {PracticeTask} from "../../src/features/course/classroom/model.js";
import {selectionKey} from "../../src/features/course/practice/resultContract.js";
import {checkSelectedSubmission,selectedSubmission,selectedReceipt} from "../../src/features/course/practice/resultDelivery.js";

function sample(minimumRuns=3,includeDefinition=false){
  const optional={caseId:"one",field:"enabled",type:"boolean" as const,required:false};
  const task:PracticeTask={
    courseId:"sample",id:"task",workflowTemplateId:"template",mode:"workflow",
    courseTitle:"Sample",title:"Practice",description:"",materials:[],requirements:[],
    expectedOutput:"Selected",acceptanceCriteria:["Complete"],knowledge:[],prerequisites:[],
    submissionMode:"results",minimumRuns,includeDefinition,
    cases:["one","two"].map(id=>({id,name:id,input:{}})),
    resultFields:[optional,{caseId:"one",field:"/stats/score",type:"number",required:true},
      ...(minimumRuns ? [{caseId:"two",field:"answer",type:"string" as const,required:true}] : [])],
    outputSchema:{type:"object",properties:{stats:{type:"object",properties:{
      score:{type:"number"},private:{type:"string"}}},answer:{type:"string"},enabled:{type:"boolean"}}},
  };
  const definition={...createWorkflowV2("Private name"),workflowId:task.workflowTemplateId,revision:5,outputSchema:task.outputSchema!};
  const document={definition,editor:createEditorV2(definition),resourceHints:[]};
  const pack=portablePackage({format:"eduflow.workflow",version:2,root:document,children:[]},"pinned");
  const runs=["one","two","one"].map((caseId,i)=>({
    caseId,runId:crypto.randomUUID(),startedAt:"",finishedAt:new Date(i*1000).toISOString(),
    input:{},output:{answer:caseId==="two"?"selected":"unselected",enabled:false,stats:{score:i,private:"hidden"}},
    document,steps:[],references:[],
  }));
  const root={version:1,workflowId:definition.workflowId,revision:definition.revision,pack};
  const context={owner:"learner",task,releaseId:"release",inputs:{}};
  const make=(optIn:boolean)=>readWorkArtifact({...root,caseResults:caseDeclarations(task,root,runs,{},context.releaseId,
    new Set(optIn?[selectionKey(optional)]:[]))},task);
  return {task,context,make};
}

it("projects the newest result per requested case, with extra runs as proofs and private siblings left local",async()=>{
  const {task,make,context}=sample();
  const result=await selectedSubmission(make(false),context);
  expect(result.caseResults.map(row=>row.output)).toEqual([{"/stats/score":2},{answer:"selected"},null]);
  expect(JSON.stringify(result)).not.toMatch(/hidden|unselected|Private name|outputSchema/);
  expect((await selectedSubmission(make(true),context)).caseResults[0].output).toEqual({"/stats/score":2,enabled:false});
  expect(await checkSelectedSubmission(result,task,context)).toEqual(result);
  expect(selectedReceipt(result)).not.toHaveProperty("confirmation");
  for(const output of [{},{"/stats/score":"wrong"},{"/stats/score":{private:"hidden"}},{"/stats/score":8},{"/stats/score":2,extra:true}]){
    const changed={...result,caseResults:result.caseResults.map((item,i)=>i?item:{...item,output})};
    await expect(checkSelectedSubmission(changed,task,context)).rejects.toThrow();
  }
  await expect(checkSelectedSubmission(result,task,{...context,owner:"another"})).rejects.toThrow();
  expect(parseAssignmentResponse({kind:"workflow",runId:result.caseResults[2].runId,resultArtifact:result,output:"hidden"})).toBeNull();
});

it("accepts a result without extra proof requirements and exposes definitions only with explicit release consent",async()=>{
  const {make,task,context}=sample(0,true);
  expect(settingsSchema.safeParse(task).success).toBe(true);
  for(const field of ["stats","unknown"]){
    expect(settingsSchema.safeParse({...task,resultFields:[{caseId:"one",field,type:"number",required:true}]}).success).toBe(false);
  }
  const result=await selectedSubmission(make(false),context);
  expect(result.caseResults).toHaveLength(1);
  expect(result.pack).toBeDefined();
  await expect(checkSelectedSubmission(result,task,context)).resolves.toEqual(result);
  await expect(checkSelectedSubmission(result,{...task,includeDefinition:false},context)).rejects.toThrow();
});

it("accepts only independent same-scope declarations and pins source versions without sharing a definition",async()=>{
  const {task,context,make}=sample();
  task.submissionMode="proofs";
  delete task.resultFields;
  delete task.includeDefinition;
  expect(settingsSchema.safeParse({...task,cases:[]}).success).toBe(false);
  expect(settingsSchema.safeParse({...task,minimumRuns:0}).success).toBe(false);
  expect(settingsSchema.safeParse({...task,includeDefinition:true}).success).toBe(false);
  expect(settingsSchema.safeParse(task).success).toBe(true);
  const work=make(false);
  const inputs={source:crypto.randomUUID()};
  const bindings=work.caseResults!.map(row=>({runId:row.runId,caseId:row.caseId,workflowId:work.workflowId,
    revision:work.revision,fields:{source:{snapshot:inputs.source,digest:"f".repeat(64)}}}));
  const selection={...context,inputs,bindings};
  const result=await selectedSubmission(work,selection);
  const receipt=selectedReceipt(await checkSelectedSubmission(result,task,selection));
  expect(receipt.releaseId).toBe(context.releaseId);
  expect(receipt.inputVersions).toEqual(bindings.map(b=>({runId:b.runId,fields:inputs})));
  expect(JSON.stringify(receipt)).not.toMatch(/pack|private|digest|prompt|outputSchema|hidden/);
  expect(receipt.caseResults.map(row=>row.output)).toEqual([null,null,null]);
  const [first,second,last]=result.caseResults;
  for (const rows of [[first,second],[first,second,first],[first,{...first,runId:second.runId},last],
    [first,{...second,output:{answer:"private"}},last]]){
    await expect(checkSelectedSubmission({...result,caseResults:rows},task,selection)).rejects.toThrow();
  }
  await expect(checkSelectedSubmission({...result,inputVersions:result.inputVersions!.slice(1)},task,selection)).rejects.toThrow();
  await expect(checkSelectedSubmission(result,task,{...selection,releaseId:"other"})).rejects.toThrow();
});
