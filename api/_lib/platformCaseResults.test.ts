import {it,expect} from "vitest";
import {parseAssignmentResponse} from "./assignmentEvaluator.js";
import {validatePlatformCases} from "./platformCaseResults.js";

const cases=["a","b"].map(id=>({id,name:id,input:{}}));
const settings={cases,minimumRuns:2};
const rows=cases.map(({id,name},i)=>({caseId:id,name,runId:`10000000-0000-4000-8000-00000000000${i}`,output:{answer:id},revision:3}));
const artifact={workflowId:"w",name:"Test",revision:3,templateId:"t",definition:{workflowId:"w",revision:3},
  output:rows[1].output,caseResults:rows};
const runId=rows[1].runId;
it("preserves reviewed case results for exact idempotent replay",()=>{
  const submitted={kind:"workflow",runId,browserArtifact:artifact};
  expect(parseAssignmentResponse(submitted)).toEqual(submitted);
  expect(parseAssignmentResponse({kind:"workflow",runId,workflowSnapshot:{...artifact,origin:"browser"}})).toEqual(submitted);
  expect(()=>validatePlatformCases(settings,runId,artifact)).not.toThrow();
  expect(()=>validatePlatformCases(undefined,runId,{...artifact,caseResults:undefined})).not.toThrow();
});
it("rejects missing, substituted, duplicate and unrelated case results",()=>{
  for(const caseResults of [undefined,rows.slice(1),[rows[1],rows[1]],
    [{...rows[0],caseId:"other"},rows[1]],[{...rows[0],runId},rows[1]],
    [{...rows[0],name:"other"},rows[1]],[rows[0],{...rows[1],output:"changed"}]]) {
    expect(()=>validatePlatformCases(settings,runId,{...artifact,caseResults})).toThrow();
  }
  expect(()=>validatePlatformCases({...settings,minimumRuns:3},runId,artifact)).toThrow();
  expect(()=>validatePlatformCases(undefined,runId,artifact)).toThrow();
  expect(()=>validatePlatformCases(settings,runId)).toThrow();
  expect(parseAssignmentResponse({kind:"workflow",runId,browserArtifact:{...artifact,caseResults:[{...rows[0],grade:100}]}})).toBeNull();
});
