import {caseSelectionComplete} from "../../src/features/course/classroom/model.js";
import {isDeepStrictEqual} from "node:util";
import type {BrowserSubmissionArtifact} from "../../src/shared/learning/assignmentAttempt.js";
import {settingsSchema} from "../../src/features/course/classroom/practiceSettings.js";
import {ApiError} from "./http.js";

// Verify coverage against published requirements, never a learner's count or grade.
// The output remains learner-provided and needs teacher review.
export function validatePlatformCases(settings:unknown,runId:string,artifact?:BrowserSubmissionArtifact) {
  const rows=artifact?.caseResults;
  if(settings==null && !rows)return;
  const parsed=settingsSchema.safeParse(settings);
  const last=rows?.[rows.length-1];
  if(!parsed.success || !rows || !last || !artifact || last.runId!==runId ||
    !isDeepStrictEqual(last.output,artifact.output) ||
    !caseSelectionComplete(parsed.data,rows,(row,sample)=>
      row.revision===artifact.revision && row.name===sample.name &&
      (parsed.data.submissionMode!=="runs" || row.output===null)))
    throw new ApiError(422,"incomplete_cases","请覆盖全部指定案例，并选够要求的不同运行。");
}
