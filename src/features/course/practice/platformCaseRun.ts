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
