import {expect,it} from "vitest";
import {submissionSummary} from "./resultPresentation";

it("uses the result name and unit while preserving the effective minimum and case order",()=>{
  const label=submissionSummary({minimumRuns:1,submissionMode:"results",
    cases:[{id:"a",name:"甲",input:{}},{id:"b",name:"乙",input:{}}],
    outputSchema:{type:"object",properties:{amount:{type:"number",title:"记录量","x-unit":"件"}}},
    resultFields:[{caseId:"b",field:"amount",type:"number",required:false},
      {caseId:"a",field:"amount",type:"number",required:true}]});
  expect(label).toContain("至少 2 次");
  expect(label).toContain("甲 · 记录量（件） · 必交。乙 · 记录量（件） · 选交。");
  expect(label).not.toMatch(/amount|number/);
});
