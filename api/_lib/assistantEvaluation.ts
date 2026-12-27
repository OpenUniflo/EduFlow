import { assignmentReviewCriteria } from "../../src/shared/learning/assignmentAttempt.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dataOrThrow } from "./query.js";
import { ApiError } from "./http.js";
import { historicalPendingResult, pendingAiEvaluation, savedPracticeFeedback } from "../../src/shared/learning/assignmentPresentation.js";
import { readAssignmentEvaluationStatus } from "./assignmentAiEvaluation.js";
import { createServerSupabase } from "./supabase.js";

/** Project feedback for an already authorized, active attempt. Omit quotes,
 * raw response, reviewer identity, input and output values. */
export async function assistantEvaluation(client:SupabaseClient,actor:string,attemptId:string,resultId?:string) {
  const query=client.from("performance_results").select("outcome,feedback,evaluated_at")
    .eq("user_id",actor).eq("attempt_id",attemptId);
  if(resultId)query.eq("id",resultId);
  const result=await query.order("version",{ascending:false}).limit(1).maybeSingle();
  const row=dataOrThrow(result.data,result.error,"Selected attempt review");
  if(!row)return null;
  const status=await reviewedAttemptStatus(attemptId,row,resultId?{client,actor,resultId}:undefined);
  return {outcome:row.outcome,evaluatedAt:row.evaluated_at,...(status?{pendingLabel:status==="historical"?historicalPendingResult.label:pendingAiEvaluation(status).label}:{}),
    ...projectedFeedback(row.feedback,row.outcome,status)};
}

/** Use only after an owner-scoped Result lookup, for the one selected attempt.
 * Never attach internal evaluation metadata or diagnostics to an assistant turn. */
export async function reviewedAttemptStatus(attemptId:string,result?:{outcome?:unknown;feedback?:unknown},
  selected?:{client:SupabaseClient;actor:string;resultId:string}) {
  if(result?.outcome!=="pending")return undefined;
  if(selected){
    const latest=await selected.client.from("performance_results").select("id")
      .eq("user_id",selected.actor).eq("attempt_id",attemptId)
      .order("version",{ascending:false}).limit(1).maybeSingle();
    const current=dataOrThrow(latest.data,latest.error,"Current result identity");
    if(!current)throw new ApiError(404,"practice_attempt_unavailable","找不到这份提交或已无查看权限。");
    if(current.id!==selected.resultId)return "historical";
  }
  const feedback=result.feedback as {code?:unknown}|undefined;
  if(feedback?.code!=="ai_evaluation_pending")return undefined;
  return (await readAssignmentEvaluationStatus(createServerSupabase(),attemptId))?.status ?? "not_started";
}

export function projectedFeedback(value:unknown,outcome:unknown,status?:string) {
  const feedback=value && typeof value==="object" ? value as Record<string,unknown> : undefined;
  const note=outcome==="pending" && status==="historical" ? historicalPendingResult.detail :
    outcome==="pending" && feedback?.code==="ai_evaluation_pending"
    ? pendingAiEvaluation(status).detail : savedPracticeFeedback(typeof value==="string"?value:feedback?.message,feedback?.code,outcome);
  const criteria=assignmentReviewCriteria(feedback);
  return {
    feedback:typeof note==="string"?note.slice(0,3000):undefined,
    criteria:Array.isArray(criteria)?criteria.slice(0,20).flatMap(item=>
      typeof item?.criterion==="string" && typeof item?.passed==="boolean" ? [{
        criterion:item.criterion.slice(0,500),passed:item.passed,
        reason:typeof item.reason==="string"?item.reason.slice(0,500):undefined,
      }] : []) : []};
}
