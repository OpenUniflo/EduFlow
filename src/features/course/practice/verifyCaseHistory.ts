import {executionShape,stableJson} from "../classroom/assessment";
import {sameInput,type PracticeRun,type PracticeTask} from "../classroom/model";
import type {WorkflowLaunchContext,WorkflowDefinitionV2} from "../../workflow/domain/v2/types";

interface RunHistory {
  classRun(id:string,caseId:string,context:WorkflowLaunchContext):Promise<PracticeRun>;
}

// Re-read local, successful launches under the signed-in account. These checks
// protect the learner's selection. They do not turn it into a verified score.
export async function verifyCaseHistory(
  history:RunHistory, task:PracticeTask,
  context:Pick<WorkflowLaunchContext,"deliveryId"|"releaseId"|"courseRevision"|"outputInputs">,
  work:{definition:WorkflowDefinitionV2;references:WorkflowDefinitionV2[]},
  selected:readonly PracticeRun[],
) {
  const expected=stableJson(executionShape(work.definition,work.references));
  for(const row of selected){
    const fresh=await history.classRun(row.runId,row.caseId,{
      ...context,courseId:task.courseId,assignmentId:task.id,
      caseId:row.caseId,workflowTemplateId:task.workflowTemplateId,
    });
    if(fresh.runId!==row.runId || fresh.caseId!==row.caseId ||
       fresh.document.definition.revision!==work.definition.revision ||
       stableJson(executionShape(fresh.document.definition,fresh.references))!==expected ||
       !sameInput(fresh.input,row.input) || !sameInput(fresh.output,row.output))
      throw Error("所选案例的运行、输入或工作流版本已变化，请重新选择。");
  }
}
