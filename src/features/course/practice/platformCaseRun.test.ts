import {it,expect} from "vitest";
import {localPlatformCases,matchesPlatformCase} from "./platformCaseRun";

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

it("partitions local cases by task and published revision without an output grant", () => {
  const assignment = {
    id: "a", courseId: "c", title: "Sample", description: "", order: 1,
    requirements: [], acceptanceCriteria: [], expectedOutput: "", mode: "workflow" as const,
    workflowTemplateId: "wf", classPractice: {minimumRuns: 1, cases: [{id: "one", name: "Example", input: {}}]},
  };
  const view = localPlatformCases(assignment, "published");
  expect(view?.task.cases).toEqual(assignment.classPractice.cases);
  expect(view?.releaseId).toBe("published");
  expect(localPlatformCases({...assignment, id: "other"}, "published")?.id).not.toBe(view?.id);
  expect(localPlatformCases(assignment, "")).toBeUndefined();
  expect(localPlatformCases({...assignment, outputContract: {outputs: [{id: "x", name: "X", type: "workflow"}], references: []}}, "published")).toBeUndefined();
  expect(localPlatformCases({...assignment, outputContract: {outputs: [], references: []}}, "published")).toEqual(view);
});
