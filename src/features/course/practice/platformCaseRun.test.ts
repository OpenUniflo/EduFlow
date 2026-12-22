import {it,expect} from "vitest";
import {matchesPlatformCase} from "./platformCaseRun";

const launch={courseId:"course",assignmentId:"task",workflowTemplateId:"template",releaseId:"revision",
  caseId:"case",outputInputs:{a:"v1",b:"selected"}};
const run={workflowId:"work",status:"success" as const,mode:"live" as const,launchContext:launch};
it("restores the exact input versions independent of selection order",()=>{
  expect(matchesPlatformCase(run,"work",{...launch,outputInputs:{b:"selected",a:"v1"}})).toBe(true);
});
it("rejects unrelated or stale runs of the same work",()=>{
  for(const change of [{deliveryId:"class"},{courseId:"other"},{assignmentId:"other"},{caseId:"other"},
    {workflowTemplateId:"other"},{releaseId:"old"},{outputInputs:{a:"v2",b:"selected"}},{outputInputs:undefined}]){
    expect(matchesPlatformCase({...run,launchContext:{...launch,...change}},"work",launch)).toBe(false);
  }
  expect(matchesPlatformCase({...run,status:"failed"},"work",launch)).toBe(false);
  expect(matchesPlatformCase(run,"copy",launch)).toBe(false);
});
