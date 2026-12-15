import { expect, it } from "vitest";
import { createEditorV2, createNodeV2, createWorkflowV2 } from "../../workflow/domain/v2/factory";
import { portablePackage, packageNeeds } from "../../workflow/domain/v2/workflowPackage";
import { publicTask } from "./assessment";
import type { PracticeTask } from "./model";
import { readWorkArtifact } from "./workArtifact";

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
