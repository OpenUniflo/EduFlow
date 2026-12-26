import {expect,it} from "vitest";
import {parseAssignmentResponse} from "./assignmentEvaluator.js";
import {validatePlatformCases} from "./platformCaseResults.js";
import {definitionConfirmation,definitionSubmission} from "../../src/features/course/practice/definitionDelivery.js";
import {practiceSettings} from "../../src/features/course/classroom/practiceSettings.js";
import {readWorkArtifact,type WorkArtifact} from "../../src/features/course/classroom/workArtifact.js";
import {createWorkflowV2,createEditorV2,createNodeV2} from "../../src/features/workflow/domain/v2/factory.js";
import {portablePackage} from "../../src/features/workflow/domain/v2/workflowPackage.js";
import {submissionReferences} from "../../src/features/course/learningPoints/outputContract.js";

const task={courseId:"sample",id:"task",workflowTemplateId:"template",mode:"workflow"};
const settings={submissionMode:"definition" as const,cases:[],minimumRuns:0};
function savedWork():WorkArtifact {
  const root={...createWorkflowV2("Root"),workflowId:task.workflowTemplateId,revision:7};
  const child={...createWorkflowV2("Child"),workflowId:"child",revision:3};
  root.nodes.splice(1,0,{...createNodeV2("core.subgraph","call"),label:"Call",config:{
    workflowRef:{workflowId:child.workflowId,revision:child.revision},environmentRef:"browser",
  }});
  root.transitions=[{id:"a",from:"start",outlet:"next",to:"call"},{id:"b",from:"call",outlet:"next",to:"end"}];
  const doc=(definition:typeof root)=>({definition,editor:createEditorV2(definition),resourceHints:[]});
  const pack=portablePackage({format:"eduflow.workflow",version:2,root:doc(root),children:[doc(child)]},"pinned");
  return {version:1,workflowId:root.workflowId,revision:root.revision,pack};
}

it("allows zero runs only for explicitly configured definitions",()=>{
  expect(practiceSettings({...task,classPractice:settings}).valid).toBe(true);
  for(const changed of [{...settings,minimumRuns:1},{...settings,submissionMode:"runs"},{minimumRuns:0,cases:[]}]){
    expect(practiceSettings({...task,classPractice:changed}).valid).toBe(false);
  }
  const links=["workflow","data"].map(input=>({taskId:"previous",outputId:input,input,required:true}));
  expect(submissionReferences(links,"definition")).toEqual(links.slice(0,1));
  expect(submissionReferences(links,"runs")).toEqual(links);
  expect(submissionReferences(links,undefined)).toEqual(links);
});

it("pins the same complete definition and child versions for class and platform without execution data",async()=>{
  const work=savedWork();
  expect(readWorkArtifact(work,settings)).toEqual(work);
  const response=await definitionSubmission(work,"student",task,{},"edition");
  const {browserArtifact}=response;
  expect(browserArtifact.revision).toBe(7);
  expect(browserArtifact.references?.[0].revision).toBe(3);
  expect(parseAssignmentResponse(response)).toEqual(response);
  expect(()=>validatePlatformCases(settings,undefined,browserArtifact)).not.toThrow();
  expect(()=>validatePlatformCases(settings,crypto.randomUUID(),browserArtifact)).toThrow();
  expect(()=>validatePlatformCases(undefined,undefined,browserArtifact)).toThrow();
  expect(()=>readWorkArtifact({...work,revision:8},settings)).toThrow();
  expect(()=>readWorkArtifact({...work,pack:{...work.pack,children:[]}},settings)).toThrow();
  for(const changed of [{references:undefined},{revision:8},{references:[{...browserArtifact.references![0],revision:4}]}]){
    expect(()=>validatePlatformCases(settings,undefined,{...browserArtifact,...changed})).toThrow();
  }
  for(const field of ["output","logs","input","runId","resourceHints","caseResults"]){
    expect(parseAssignmentResponse({...response,browserArtifact:{...browserArtifact,[field]:"private"}})).toBeNull();
    expect(()=>readWorkArtifact({...work,[field]:"private"},settings)).toThrow();
  }
  const {confirmation,...content}=browserArtifact;
  expect(await definitionConfirmation("student",task,{},content)).toBe(confirmation);
  expect(await definitionConfirmation("other",task,{},content)).not.toBe(confirmation);
  expect(await definitionConfirmation("student",task,{workflow:"different"},content)).not.toBe(confirmation);
});
