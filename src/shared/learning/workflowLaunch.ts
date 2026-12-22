/** Browser run provenance is a selection guard. The server independently verifies
 * the learner, active grant, course requirements and any linked snapshots. */
export type WorkflowLaunchContext = {
  courseId: string;
  assignmentId: string;
  workflowTemplateId: string;
  courseRevision?: string;
  actionRunId?: string;
  deliveryId?: string;
  releaseId?: string;
  caseId?: string;
  rubricVersion?: number;
  outputInputs?: Record<string, string>;
};

export function sameWorkflowLaunch(
  actual: WorkflowLaunchContext | null | undefined,
  expected: WorkflowLaunchContext | null | undefined,
): boolean {
  if (!actual || !expected) return actual === expected;
  const inputs = actual.outputInputs ?? {};
  const other = expected.outputInputs ?? {};
  return (
    actual.courseId === expected.courseId &&
    actual.assignmentId === expected.assignmentId &&
    actual.workflowTemplateId === expected.workflowTemplateId &&
    actual.courseRevision === expected.courseRevision &&
    actual.actionRunId === expected.actionRunId &&
    actual.deliveryId === expected.deliveryId &&
    actual.releaseId === expected.releaseId &&
    actual.caseId === expected.caseId &&
    actual.rubricVersion === expected.rubricVersion &&
    Object.keys(inputs).length === Object.keys(other).length &&
    Object.entries(inputs).every(
      ([key, value]) => Object.prototype.hasOwnProperty.call(other, key) && other[key] === value,
    )
  );
}
