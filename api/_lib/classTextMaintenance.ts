import type {SupabaseClient} from "@supabase/supabase-js";
import {z} from "zod";
import {allRows} from "./query.js";
import {ApiError} from "./http.js";

export const unavailableMaintenance=()=>new ApiError(404,"course_not_found","课程不存在或维护许可已失效。");
const row=z.object({
  course_id:z.string(),course_revision:z.string(),draft_revision:z.number().int().positive(),title:z.string(),
  mandate:z.uuid(),allow_save:z.boolean(),expires_at:z.string(),checked_at:z.string(),
  points:z.array(z.object({id:z.string(),title:z.string(),body:z.string()})).nullable(),
});
export const textEdit=z.strictObject({
  expectedRevision:z.number().int().positive(),
  maintenance:z.strictObject({id:z.uuid(),point:z.string().min(1).max(180),body:z.string().max(50000)}),
});

// Narrow projection from the same live mandate as the transaction. Neither
// permissions on a class nor ownership of the source materials are implied.
export async function maintainedText(db:SupabaseClient,actor:string,courseId?:string,content=false){
  const rows=await allRows(db.rpc("class_text_access",{p_actor:actor,p_course:courseId??null,p_content:content})
    .order("course_id"),"Read class maintenance permissions");
  return rows.flatMap(item=>{
    const grant=row.parse(item);
    const remaining=Date.parse(grant.expires_at)-Date.parse(grant.checked_at);
    if(!(remaining>0) || (courseId && grant.course_id!==courseId))return [];
    const maintenance={id:grant.mandate,expiresAt:grant.expires_at,remaining};
    return [{courseId:grant.course_id,title:grant.title,points:grant.points,authority:{
      actor,courseId:grant.course_id,canEdit:grant.allow_save,canPublish:false,maintenance,
      courseRevision:grant.course_revision,draftRevision:grant.draft_revision,
    }}];
  });
}
