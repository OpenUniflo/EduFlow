import {z} from "zod";
import type {SupabaseClient} from "@supabase/supabase-js";
import {reviewDecision,type ReviewCriterion} from "../../src/shared/learning/reviewDecision.js";
import type {ReceiptReview} from "../../src/shared/learning/practiceLifecycle.js";
import {resolveReview} from "./platformReview.js";
import {ApiError} from "./http.js";
import {dataOrThrow} from "./query.js";

const proof=z.strictObject({id:z.string().min(1),version:z.number().int().positive(),location:z.string().trim().min(1).max(2000)});
const platformWrite=z.strictObject({
  action:z.enum(["review-personal-goal","supplement-work-proofs"]),
  requestId:z.uuid(),attemptId:z.uuid(),resultId:z.uuid(),courseRevision:z.string().min(1).nullable(),
  judgments:z.unknown().optional(),proofs:z.array(proof).max(100).default([]),
});
const classroomWrite=z.strictObject({
  requestId:z.uuid(),releaseId:z.uuid(),feedback:z.string().trim().min(1).max(5000),judgments:z.unknown(),
});
function conflict(){
  return new ApiError(409,"review_conflict","提交、评阅依据或请求内容已变化，请重新核对。");
}
function denied(){
  return new ApiError(403,"reviewer_authority_required","需要独立评审权限。");
}
function missing(){
  return new ApiError(404,"review_attempt_not_found","没有找到该提交。");
}

/** A current, already decided receipt can only replay the same request.
 * Under lock the database checks its actor, payload, original result and request ID.
 * Revoked invitations and superseded submissions do not grant replay rights. */
export async function savePlatformReview(db:SupabaseClient,actor:string,input:unknown){
  const identity=z.object({attemptId:z.uuid()}).safeParse(input);
  if(!identity.success)throw new ApiError(400,"invalid_review","请选择有效的提交。");
  const {entry}=await resolveReview(db,actor,identity.data.attemptId).catch(error=>{
    if(error instanceof ApiError && error.status===404)throw denied();
    throw error;
  });
  if(!entry)throw missing();
  if(!entry.review.current || entry.review.missing.length)
    throw new ApiError(409,"practice_terms_changed",entry.readOnlyReason??"请重新核对原题面和验收标准。");
  const parsed=platformWrite.safeParse(input);
  if(!parsed.success)throw new ApiError(422,"invalid_review","需要原评价版本、完整的分项判定和请求标识。");
  const p=parsed.data;
  if((entry.courseRevision??null)!==p.courseRevision)throw conflict();
  const args={p_reviewer:actor,p_attempt:p.attemptId,p_expected_result:p.resultId,
    p_revision:p.courseRevision,p_request:p.requestId,p_proofs:p.proofs};
  if(p.action==="supplement-work-proofs"){
    const replay=p.proofs.every(item=>entry.recordedProofs?.some(
      old=>old.id===item.id && old.version===item.version));
    if((!entry.review.canSupplement && !replay) || entry.resultId!==p.resultId || p.judgments!==undefined || !p.proofs.length)
      throw conflict();
    const result=await db.rpc("supplement_work_proofs",args);
    if(result.error?.code==="42501")throw denied();
    if(result.error?.code==="P0002" && result.error.message.includes("formal_attempt_not_found"))throw missing();
    if(result.error)throw conflict();
    return {count:result.data};
  }
  const decision=reviewDecision(entry.criteria as ReviewCriterion[],p.judgments);
  if(!decision)
    throw new ApiError(409,"invalid_rubric_judgments","请按原标准逐项填写判定和依据。");
  if(entry.review.canGrade && entry.resultId!==p.resultId)throw conflict();
  const result=await db.rpc("review_work_and_standards",{...args,p_judgments:decision.judgments});
  if(result.error?.code==="42501")throw denied();
  if(result.error?.code==="P0002")throw missing();
  if(result.error?.code==="22023" || result.error?.code==="23514")
    throw new ApiError(409,"invalid_rubric_judgments","提交或量规已变更，请刷新后重新核对分项。");
  if(["23505","PT409","40001"].includes(result.error?.code??""))throw conflict();
  return {result:dataOrThrow(result.data,result.error,"Criterion review")[0]};
}

export async function saveClassReview(db:SupabaseClient,actor:string,id:string,releaseId:string,
  review:ReceiptReview,criteria:string[],input:unknown){
  if(!review.current || review.missing.length)
    throw new ApiError(409,review.access==="audit"?"submission_withdrawn":review.missing.length?"missing_review_basis":
      "review_conflict",review.readOnlyReason??"请选择当前待评提交。");
  const parsed=classroomWrite.safeParse(input);
  const decision=parsed.success && reviewDecision(criteria.map(rubric=>({rubric})),parsed.data.judgments);
  if(!parsed.success || !decision)
    throw new ApiError(422,"invalid_criterion","请按原标准逐项填写判定和依据。");
  const p=parsed.data;
  if(p.releaseId!==releaseId)throw conflict();
  const result=await db.rpc("review_class_submission",{p_actor:actor,p_submission:id,p_release:releaseId,
    p_request:p.requestId,p_feedback:p.feedback,p_judgments:decision.judgments});
  if(result.error?.code==="42501")throw new ApiError(404,"class_not_found","没有找到你可以访问的班级作业。");
  if(result.error?.message?.includes("class_submission_withdrawn"))
    throw new ApiError(409,"submission_withdrawn","本次提交已撤回，不能再评价。");
  if(result.error?.message?.includes("class_submission_already_reviewed"))
    throw new ApiError(409,"already_reviewed","本次提交已评价。");
  if(["22023","23505","23514","PT409","40001"].includes(result.error?.code??""))throw conflict();
  const row=dataOrThrow(result.data,result.error,"Class review")[0];
  if(!row || row.submission_id!==id || row.submission_status!==decision.status)throw conflict();
  return {saved:true,receipt:{id,status:row.submission_status,feedback:row.submission_feedback,
    criterionReview:row.criterion_review,reviewed_at:row.reviewed_at}};
}
