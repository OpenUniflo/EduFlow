import type {SupabaseClient} from "@supabase/supabase-js";
import {fetchNavigationRowsByChunks} from "./rowChunks.js";

export async function reviewBasis(server:SupabaseClient,actor:string,attemptIds:string[]) {
  const rows=await fetchNavigationRowsByChunks(attemptIds,ids=>server.rpc("review_submission_basis",{
    p_attempts:ids,p_reviewer:actor,
  }).order("attempt_id"),"Practice review terms");
  return new Map(rows.map(row=>[String(row.attempt_id),{
    assignmentTitle:row.title,criteria:row.criteria,termsChanged:row.changed,
    courseRevision:row.revision,brief:row.brief,readOnlyReason:row.available?undefined:"缺少提交时的验收标准，暂时只能查看。",
  }]));
}
