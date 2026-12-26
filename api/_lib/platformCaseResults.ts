import {caseSelectionComplete} from "../../src/features/course/classroom/model.js";
import {isDeepStrictEqual} from "node:util";
import type {BrowserSubmissionArtifact} from "../../src/shared/learning/assignmentAttempt.js";
import {settingsSchema} from "../../src/features/course/classroom/practiceSettings.js";
import {verifyDefinitionSubmission} from "../../src/features/course/practice/definitionDelivery.js";
import {ApiError} from "./http.js";

// Verify coverage against published requirements, never a learner's count or grade.
// The output remains learner-provided and needs teacher review.
export function validatePlatformCases(settings:unknown,runId:string|undefined,artifact?:BrowserSubmissionArtifact) {
  const rows=artifact?.caseResults;
  if(settings==null && !rows && runId && !artifact?.delivery)return;
  const parsed=settingsSchema.safeParse(settings);
  if(parsed.success && parsed.data.submissionMode==="definition"){
    if(artifact?.delivery!=="definition" || runId!==undefined)
      throw new ApiError(422,"definition_required","请仅提交已保存的工作流定义和固定版本子流程。");
    try { verifyDefinitionSubmission(parsed.data,artifact); }
    catch { throw new ApiError(422,"invalid_artifact","请核对工作流及子流程的固定版本、输入输出与隐私设置。"); }
    return;
  }
  const last=rows?.[rows.length-1];
  if(!parsed.success || !rows || !last || !artifact || last.runId!==runId ||
    !isDeepStrictEqual(last.output,artifact.output) ||
    !caseSelectionComplete(parsed.data,rows,(row,sample)=>
      row.revision===artifact.revision && row.name===sample.name &&
      (parsed.data.submissionMode!=="runs" || row.output===null)))
    throw new ApiError(422,"incomplete_cases","请覆盖全部指定案例，并选够要求的不同运行。");
}
