import { assignmentReviewCriteria } from "../../src/shared/learning/assignmentAttempt.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dataOrThrow } from "./query.js";

/** Project feedback for an already authorized, active attempt. Omit quotes,
 * raw response, reviewer identity, input and output values. */
export async function assistantEvaluation(client:SupabaseClient,actor:string,attemptId:string) {
  const result=await client.from("performance_results").select("outcome,feedback,evaluated_at")
    .eq("user_id",actor).eq("attempt_id",attemptId).order("version",{ascending:false}).limit(1).maybeSingle();
  const row=dataOrThrow(result.data,result.error,"Selected attempt review");
  if(!row)return null;
  const note=typeof row.feedback==="string"?row.feedback:row.feedback?.message;
  return {outcome:row.outcome,evaluatedAt:row.evaluated_at,
    feedback:typeof note==="string"?note.slice(0,3000):undefined,
    criteria:assignmentReviewCriteria(row.feedback).slice(0,20).map(({criterion,passed,reason})=>({
      criterion:criterion?.slice(0,500),passed,reason:reason?.slice(0,500)
    }))};
}
