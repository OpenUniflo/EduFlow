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
    last.revision!==artifact.revision || !isDeepStrictEqual(last.output,artifact.output) ||
    rows.length<parsed.data.minimumRuns || new Set(rows.map(r=>r.runId)).size!==rows.length ||
    parsed.data.cases.some(c=>!rows.some(r=>r.caseId===c.id)) ||
    rows.some(r=>!parsed.data.cases.some(c=>c.id===r.caseId && c.name===r.name)))
    throw new ApiError(422,"incomplete_cases","请覆盖全部指定案例，并选够要求的不同运行。");
}
