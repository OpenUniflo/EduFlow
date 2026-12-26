import {readOutputSnapshot} from "../learningPoints/outputSnapshot";
import {verifyCaseHistory} from "../practice/verifyCaseHistory";
import { expect, it } from "vitest";
import { createEditorV2, createNodeV2, createWorkflowV2 } from "../../workflow/domain/v2/factory";
import { portablePackage, packageNeeds } from "../../workflow/domain/v2/workflowPackage";
import { publicTask } from "./assessment";
import type { PracticeRun, PracticeTask } from "./model";
import { caseDeclarations, readWorkArtifact } from "./workArtifact";

function example() {
  const definition = createWorkflowV2();
  const node = createNodeV2("core.llm","ask");
  Object.assign(node.config,{providerRef:"private-provider",modelRef:"private-model"});
  definition.nodes.push(node);
  const source={definition,editor:createEditorV2(definition),runs:[{output:"private-output"}]};
  const pack=portablePackage({format:"eduflow.workflow",version:2,root:{...source,resourceHints:[]},children:[]});
  return {version:1,workflowId:"draft-1",revision:7,pack};
}

const task = {cases:[]} as unknown as PracticeTask;
it("accepts a saved definition without a prior run or a configured teacher model",()=>{
  const work=example();
  const frozen=readWorkArtifact(JSON.parse(JSON.stringify(work)),task);
  expect(frozen).toEqual(work);
  expect(packageNeeds(frozen.pack)).toHaveLength(1);
  expect(JSON.stringify(frozen)).not.toContain("private-");
});
it("rejects extra student data, private resource bindings, and incompatible outputs",()=>{
  const work=example();
  for (const key of ["runs","input","output","metrics","selfReview","files","credentials"])
    expect(()=>readWorkArtifact({...work,[key]:{}},task)).toThrow();
  expect(()=>readWorkArtifact(work,{...task,outputSchema:{type:"object",properties:{missing:{type:"string"}}}})).toThrow();
  const dirty=structuredClone(work);
  Object.assign(dirty.pack.root,{runs:[{input:"student input"}]});
  expect(()=>readWorkArtifact(dirty,task)).toThrow();
  const model=work.pack.root.definition.nodes.find(node=>node.id==="ask")!;
  Object.assign(model.config,{providerRef:"learner-only",modelRef:"local-model"});
  expect(()=>readWorkArtifact(work,task)).toThrow();
});
it("keeps private targets out of student data even without a rubric",()=>{
  const source={...task,cases:[{id:"c",name:"one",input:{},expected:{answer:1}}]};
  expect(publicTask(source).cases[0]).not.toHaveProperty("expected");
  expect(source.cases[0].expected.answer).toBe(1);
});

it("selects the minimum distinct matching runs without including local inputs or results",()=>{
  const work=example();
  const required:PracticeTask={...task,submissionMode:"runs",minimumRuns:3,
    cases:["a","b"].map(id=>({id,name:id,input:{}}))};
  const definition={...work.pack.root.definition,workflowId:work.workflowId,revision:work.revision};
  const run=(caseId:string):PracticeRun=>({caseId,runId:crypto.randomUUID(),input:{},output:"private-output",
    document:{definition,editor:createEditorV2(definition)},steps:[],references:[],
    startedAt:"2026-01-02T00:00:00Z",finishedAt:"2026-01-02T00:00:05Z"});
  const a=run("a"), b=run("b"), again=run("a");
  const invalid=[
    {...run("a"),input:{private:1}},
    {...run("b"),outputInputs:{source:"stale"}},
    {...run("a"),releaseId:"previous"},
    {...run("b"),document:{...b.document,definition:{...definition,revision:6}}},
  ];
  const select=(runs:PracticeRun[])=>caseDeclarations(required,work,[...invalid,...runs],{},"current");
  const caseResults=select([a,a,b,again,run("a")]);
  expect(caseResults?.map(r=>r.runId)).toEqual([a.runId,b.runId,again.runId]);
  const submitted=readWorkArtifact({...work,caseResults},required);
  expect(JSON.stringify(submitted)).not.toContain("private-");
  expect(()=>readWorkArtifact(submitted,task)).toThrow();
  expect(()=>readWorkArtifact({...work,caseResults:select([a,a,b])},required)).toThrow();
  expect(()=>readWorkArtifact({...work,caseResults:caseResults?.map(r=>({...r,output:"extra"}))},required)).toThrow();
});

it("keeps independently saved outputs separate from proof requirements",()=>{
  const configured:PracticeTask={...task,submissionMode:"runs",minimumRuns:1,
    outputContract:{outputs:[{id:"w",type:"workflow",name:"Work"}],references:[]}};
  const value=example();
  const body={type:"workflow",generatedAt:new Date().toISOString(),value};
  expect(readOutputSnapshot(configured,"w",body)).toEqual(body);
  expect(()=>readWorkArtifact(value,configured)).toThrow();
  expect(()=>readOutputSnapshot(configured,"w",{...body,value:{...value,caseResults:[]}})).toThrow();
});

it("reopens each selected run with its original task, release and upstream sources before confirmation",async()=>{
  const definition=createWorkflowV2(),references=[createWorkflowV2()];
  const document={definition,editor:createEditorV2(definition)};
  const rows:PracticeRun[]=["a","b"].map(caseId=>({caseId,document,references,runId:crypto.randomUUID(),
    input:{},output:"local",startedAt:"",finishedAt:"",steps:[]}));
  const context={deliveryId:"d",releaseId:"r",outputInputs:{reference:"s"}};
  const check=(first:PracticeRun)=>verifyCaseHistory({async classRun(runId,caseId,launch){
    expect(launch).toMatchObject({...context,caseId,assignmentId:"t",courseId:"c"});
    return runId===first.runId ? first : rows[1];
  }},{...task,id:"t",courseId:"c"},context,{definition,references},rows);
  await check(rows[0]);
  await expect(check({...rows[0],references:[]})).rejects.toThrow();
  await expect(check({...rows[0],input:{changed:true}})).rejects.toThrow();
});
