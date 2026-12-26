import type {SupabaseClient} from "@supabase/supabase-js";
import {allRows, dataOrThrow} from "./query.js";
import {ApiError} from "./http.js";

export const unavailableDraft=()=>new ApiError(404,"course_not_found","课程不存在或无权编辑。");

// The directory and individual editor use the same ownership decision as the
// locked save. Temporary maintainers receive a separate, text-only projection.
export async function courseAuthor(db:SupabaseClient,actor:string,courseId:string) {
  const result=await db.rpc("course_authoring_scope",{p_actor:actor,p_course:courseId}).maybeSingle();
  return dataOrThrow(result.data as {
    course_id:string;course_type:string;class_scoped:boolean;author_user_id:string|null;
    lifecycle:string;revision:string;draft_revision:number;
  }|null,result.error,"Course author lookup");
}

export async function standardAuthoringIds(db:SupabaseClient,actor:string) {
  const rows=await allRows(db.rpc("course_authoring_scope",{p_actor:actor,p_course:null})
    .eq("class_scoped",false).eq("course_type","standard").order("course_id"),
  "Standard course author lookup");
  return rows.map(row=>String(row.course_id));
}
