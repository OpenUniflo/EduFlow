import type { SupabaseClient } from "@supabase/supabase-js";
import {changedPractice} from "./practiceLinks.js";
import { planCPreview } from "./planCPreview.js";
import { ApiError } from "./http.js";
import { dataOrThrow } from "./query.js";
import { unavailableDraft } from "./courseAuthoringScope.js";

export const previewDraft=()=>new ApiError(409,"preview_draft","这份草稿包含预览版的课程设置，请在预览版中打开和发布。");
export function requireDraftFormat(payload:unknown) {
  if((payload as {platformPointVersion?:unknown}|undefined)?.platformPointVersion===1 && !planCPreview())throw previewDraft();
}

/** The transaction locks the actual course and revision before checking who
 * may write. Revision zero only creates a draft, never overwrites one. */
export async function writeCourseDraft(db: SupabaseClient, courseId: string, actor: string,
  payload: {state: unknown; previewRuntime: unknown} | {maintenance:unknown}, expectedRevision: number) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new ApiError(400, "invalid_authoring_revision", "expectedRevision is required");
  }
  const result=await db.rpc("save_course_draft",{
    p_actor:actor,p_course:courseId,p_expected:expectedRevision,p_change:payload,
  });
  if(result.error?.code==="PT409"){
    if(result.error.message==="practice_location_changed")throw changedPractice();
    if(result.error.message==="practice_source_changed")
      throw new ApiError(409,"practice_source_changed","未安排任务与当前课程不一致，请重新打开课程后核对。");
    if(result.error.message==="preview_draft")throw previewDraft();
  }
  if(result.error?.code==="42501") throw unavailableDraft();
  if(result.error?.code==="23505" || result.error?.code==="40001") {
    throw new ApiError(409, "authoring_draft_conflict", "草稿已变化，请重新打开后再保存。");
  }
  if(result.error?.code==="22023") throw new ApiError(400,"invalid_authoring_draft","草稿与课程不一致。");
  return dataOrThrow(result.data,result.error,"Authoring draft write") as {revision:number;updatedAt:string};
}
