import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "./http.js";
import { allRows, dataOrThrow } from "./query.js";

export async function reviewerOptions(db: SupabaseClient, owner: string, attempt: string) {
  const result = await db.from("private_workflow_reviews").select("reviewer_id,learning_attempts!inner(user_id,withdrawn_at)")
    .eq("attempt_id", attempt).eq("learning_attempts.user_id", owner).is("learning_attempts.withdrawn_at", null).maybeSingle();
  const request = dataOrThrow(result.data, result.error, "本次冻结提交");
  if (!request) throw new ApiError(404, "private_review_unavailable", "此提交没有可共享的冻结量规。可撤回后重新提交。");
  const people = await allRows(db.from("profiles").select("id,display_name").in("role", ["teacher","admin"]).neq("id",owner).order("id"), "可选评审者");
  return { selected: request.reviewer_id, people: people.map(p => ({id:p.id,name:p.display_name || "评审者 " + String(p.id).slice(0, 8)})) };
}

export async function invitedWorkflowReviews(db: SupabaseClient, reviewer: string, course?:string) {
  let query = db.from("pending_private_workflow_reviews").select("*").eq("reviewer_id",reviewer);
  if (course) query=query.eq("course_id",course);
  const rows=await allRows(query.order("submitted_at",{ascending:false}).order("attempt_id"),"受邀评审");
  return rows.map(r=>({learnerUserId:r.user_id,learnerName:r.display_name || "学习者",courseId:r.course_id,assignmentId:r.assignment_id,
    assignmentTitle:r.assignment_title,courseTitle:"私有课 · 学习者邀请",status:"submitted",attemptId:r.attempt_id,
    attemptNumber:r.attempt_number,submittedAt:r.submitted_at,response:r.response,criteria:r.criteria,standards:r.standards}));
}
