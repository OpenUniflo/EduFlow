import { assignmentReviewCriteria } from "../../src/shared/learning/assignmentAttempt.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dataOrThrow } from "./query.js";

/** Project feedback for an already authorized, active attempt. Omit quotes,
 * raw response, reviewer identity, input and output values. */
export async function assistantEvaluation(client:SupabaseClient,actor:string,attemptId:string,resultId?:string) {
  const query=client.from("performance_results").select("outcome,feedback,evaluated_at")
    .eq("user_id",actor).eq("attempt_id",attemptId);
  if(resultId)query.eq("id",resultId);
  const result=await query.order("version",{ascending:false}).limit(1).maybeSingle();
  const row=dataOrThrow(result.data,result.error,"Selected attempt review");
  if(!row)return null;
  return {outcome:row.outcome,evaluatedAt:row.evaluated_at,...projectedFeedback(row.feedback)};
}

export function projectedFeedback(value:unknown) {
  const feedback=value && typeof value==="object" ? value as Record<string,unknown> : undefined;
  const note=typeof value==="string"?value:feedback?.message;
  const criteria=assignmentReviewCriteria(feedback);
  return {
    feedback:typeof note==="string"?note.slice(0,3000):undefined,
    criteria:Array.isArray(criteria)?criteria.slice(0,20).flatMap(item=>
      typeof item?.criterion==="string" && typeof item?.passed==="boolean" ? [{
        criterion:item.criterion.slice(0,500),passed:item.passed,
        reason:typeof item.reason==="string"?item.reason.slice(0,500):undefined,
      }] : []) : []};
}
