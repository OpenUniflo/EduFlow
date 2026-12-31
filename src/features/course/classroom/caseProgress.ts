import {sameWorkflowLaunch} from "@/shared/learning/workflowLaunch";
import type {WorkflowRunV2} from "@/features/workflow/domain/v2/types";
import {sameCaseInput} from "@/features/workflow/domain/v2/files";
import {requiredCases} from "../practice/resultContract";
import {sameInput,type PracticeSettings,type PracticeDelivery} from "./model";
import {latestCaseAttempts} from "./practicePresentation";
import type {Attempt} from "./taskReview";

type Work={definition:{workflowId:string;revision:number};digest:string};

/** Present the same release, work, revision and inputs that submission can
 * select. Repeated runs meet a minimum but never cover a different case. */
export function caseProgress(task:PracticeSettings, work:Work|undefined, history:readonly Attempt[],
  releaseId:string, inputs:Record<string,string>){
  const needed=requiredCases(task);
  const eligible=new Map<string,Attempt>();
  for(const row of history){
    const sample=task.cases.find(c=>c.id===row.caseId);
    const def=row.document.definition;
    if(!work||!sample||!row.runId||eligible.has(row.runId)||row.releaseId!==releaseId||
      row.digest!==work.digest||def.workflowId!==work.definition.workflowId||def.revision!==work.definition.revision||
      !sameInput(row.outputInputs??{},inputs)||!sameCaseInput(sample.input,row.input,sameInput))continue;
    eligible.set(row.runId,row);
  }
  const rows=[...eligible.values()];
  const recent=latestCaseAttempts(rows,task.cases,releaseId,work);
  const missing=needed.filter(c=>!recent.some(row=>row.caseId===c.id));
  const count=rows.filter(row=>needed.some(c=>row.caseId===c.id)).length;
  const minimum=Math.max(needed.length,task.minimumRuns);
  const required=task.submissionMode==="runs" || task.submissionMode==="proofs" || task.submissionMode==="results";
  const next=required ? missing[0]??(count<minimum ? needed[0] : undefined) : undefined;
  return {recent,eligible,missing,next,count,minimum,covered:needed.length-missing.length,total:needed.length};
}

// A cached task snapshot may outlive its originating local run. Keep it
// readable in history, but exclude it from progress and submission.
export function presentCaseProofs(d:Pick<PracticeDelivery,"id"|"releaseId"|"task">,history:readonly Attempt[],runs:readonly WorkflowRunV2[]){
  const byId=new Map(runs.map(run=>[run.runId,run]));
  return new Set(history.filter(row=>{
    const run=byId.get(row.runId);
    return run?.status==="success" && run.finishedAt && run.mode==="live"
      && run.workflowId===row.document.definition.workflowId && run.revision===row.document.definition.revision
      && sameWorkflowLaunch(run.launchContext,{
        deliveryId:d.id,releaseId:d.releaseId,assignmentId:d.task.id,courseId:d.task.courseId,
        workflowTemplateId:d.task.workflowTemplateId,caseId:row.caseId,outputInputs:row.outputInputs,
      });
  }).map(row=>row.runId));
}
