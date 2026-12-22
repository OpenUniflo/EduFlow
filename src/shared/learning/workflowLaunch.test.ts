import { expect, it } from "vitest";
import { sameWorkflowLaunch } from "./workflowLaunch";

it("isolates browser assignment history across revisions, actions and deliveries", () => {
  const launch = {
    courseId: "course",
    assignmentId: "task",
    workflowTemplateId: "work",
    courseRevision: "r2",
  };
  for (const change of [
    { courseRevision: undefined },
    { courseRevision: "r1" },
    { actionRunId: "action" },
    { deliveryId: "class" },
    { releaseId: "release" },
    { caseId: "case" },
    { rubricVersion: 1 },
    { outputInputs: { source: "v1" } },
  ]) {
    expect(sameWorkflowLaunch({ ...launch, ...change }, launch)).toBe(false);
  }
  expect(sameWorkflowLaunch(undefined, launch)).toBe(false);
  expect(sameWorkflowLaunch({ ...launch }, launch)).toBe(true);
});
