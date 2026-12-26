import {executionShape} from "../classroom/assessment";
import {sameInput, type PracticeTask, type PracticeRun} from "../classroom/model";
import type { CourseAssignment } from "../types";
import {sameWorkflowLaunch} from "@/shared/learning/workflowLaunch";
import type {WorkflowLaunchContext,WorkflowRunV2} from "../../workflow/domain/v2/types";

type Candidate=Pick<WorkflowRunV2,"workflowId"|"launchContext"|"mode"|"status">;

/** History is shared by a learner's work. A successful run of the same
 * template is not sufficient to choose it for a particular assignment. */
export function matchesPlatformCase(run:Candidate,workflowId:string,expected:WorkflowLaunchContext) {
  const actual=run.launchContext;
  return run.status==="success" && run.mode==="live" && run.workflowId===workflowId &&
    !!actual && !actual.deliveryId && !!expected.releaseId && !!expected.caseId &&
    sameWorkflowLaunch(actual,expected);
}

// A local case key partitions file choices and run history only. Never pass
// it to the output APIs as a server-issued delivery or release.
export function localPlatformCases(assignment: CourseAssignment, revision: string) {
  const {classPractice, workflowTemplateId, courseId, id, title, description, expectedOutput, requirements, acceptanceCriteria} = assignment;
  if (!revision || assignment.mode !== "workflow" || !workflowTemplateId || !classPractice ||
      (classPractice.submissionMode!=="definition" && (!classPractice.cases.length ||
      assignment.outputContract?.outputs.length || assignment.outputContract?.references.length))) return;
  const task: PracticeTask = {
    ...classPractice, id, courseId, title, description, expectedOutput, requirements, acceptanceCriteria,
    mode: "workflow", workflowTemplateId, courseTitle: "", knowledge: [], materials: [], prerequisites: [],
  };
  return {id: JSON.stringify([courseId,id]), releaseId: revision, task};
}

export type CaseSelection = {run: WorkflowRunV2; row: PracticeRun; key: string};

// Reconcile only a successful history read for this work. A failed read
// cannot distinguish a retired run from a temporarily unavailable one.
export function reconcileCaseHistory(
  choices: CaseSelection[], key: string, workflowId: string, releaseId: string,
  history: readonly Pick<WorkflowRunV2,"runId"|"workflowId">[],
) {
  const available = new Set(history.filter(run=>run.workflowId===workflowId).map(run=>run.runId));
  const next = choices.filter(item=>item.key!==key || item.run.workflowId!==workflowId ||
    item.run.launchContext?.releaseId!==releaseId || available.has(item.row.runId));
  return next.length===choices.length ? choices : next;
}

// A saved output describes its original run. Submission coverage, on the
// other hand, must match the current selection of upstream versions.
export function platformRunLists(
  choices: readonly CaseSelection[], key: string, workflowId: string | undefined,
  releaseId: string | undefined, inputs: Record<string,string>,
) {
  const current: CaseSelection[] = [];
  const earlier: PracticeRun[] = [];
  for (const item of choices) {
    if (!releaseId || !workflowId || item.key !== key || item.run.workflowId !== workflowId ||
        item.run.launchContext?.releaseId !== releaseId || item.run.launchContext.deliveryId) continue;
    if (sameInput(item.row.outputInputs,inputs)) current.push(item);
    else earlier.push(item.row);
  }
  return {current, outputs:[...current.map(item=>item.row), ...earlier]};
}

export function addCaseSelection(selected: CaseSelection[], next: CaseSelection, additional: boolean) {
  const shape = (item: CaseSelection) => executionShape(item.row.document.definition, item.row.references);
  const definition = shape(next);
  const retained = selected.filter(item =>
    item.key === next.key && item.row.runId !== next.row.runId &&
    item.run.workflowId === next.run.workflowId &&
    item.run.launchContext?.releaseId === next.run.launchContext?.releaseId &&
    (additional || item.row.caseId !== next.row.caseId || !sameInput(item.row.outputInputs, next.row.outputInputs)) &&
    item.row.document.definition.revision===next.row.document.definition.revision &&
    sameInput(shape(item), definition)
  );
  return [...retained, next];
}
