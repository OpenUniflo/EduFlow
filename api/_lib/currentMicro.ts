import type { SupabaseClient } from "@supabase/supabase-js";
import { dataOrThrow } from "./query.js";
import { planCPreview } from "./planCPreview.js";
import { fetchNavigationRowsByChunks } from "./rowChunks.js";
import { createServerSupabase } from "./supabase.js";

type Row = Record<string, unknown>;
type Gap = { path_id:string; unit_id:string|null; required:boolean|null; missing:string|null; valid_ids:string[] };

/** Intersect with the caller's RLS-visible progress. Never hydrate private content via the server key. */
export async function currentMicroProgress(server:SupabaseClient,userId:string,paths:Row[],units:Row[]=[]) {
  if (!paths.length || !planCPreview()) return;
  const result=await server.rpc("micro_progress_gaps",{p_student:userId,p_paths:paths.map(p=>p.path_id)});
  const gaps=dataOrThrow(result.data as Gap[]|null,result.error,"Micro revision check");
  const byUnit=new Map(gaps.map(g=>[g.unit_id,g]));
  for(const unit of units){
    const gap=byUnit.get(String(unit.unit_id));
    if(gap && gap.path_id===unit.path_id) Object.assign(unit,{
      status:"in_progress",completed_at:null,completed_step_ids:gap.valid_ids,current_step_id:gap.missing
    });
  }
  const first=new Map<string,Gap>();
  for(const gap of gaps) if(gap.required!==false && !first.has(gap.path_id)) first.set(gap.path_id,gap);
  for(const path of paths){
    const gap=first.get(String(path.path_id));
    if(gap && path.status==="completed") Object.assign(path,{
      status:"in_progress",completed_at:null,current_unit_id:gap.unit_id,current_step_id:gap.missing
    });
  }
}


/** A course may append requirements, never replace a required global Learn path. */
export async function hasPendingMicro(client:SupabaseClient,userId:string,courseId:string,nodeIds:string[]) {
  if(!nodeIds.length || !planCPreview())return false;

  const [global,course,refs]=await Promise.all([
    fetchNavigationRowsByChunks(nodeIds,ids=>client.from("micro_learning_paths").select("id")
      .is("course_id",null).eq("scope","global").eq("status","published").eq("mode","learn")
      .eq("required",true).in("knowledge_id",ids).order("id"),"Base Micro requirements"),
    fetchNavigationRowsByChunks(nodeIds,ids=>client.from("micro_learning_paths").select("id")
      .eq("course_id",courseId).eq("class_edition",false).eq("status","published").eq("mode","learn")
      .eq("required",true).in("knowledge_id",ids).order("id"),"Course Micro requirements"),
    fetchNavigationRowsByChunks(nodeIds,ids=>client.from("personal_course_micro_references").select("id")
      .eq("owner_user_id",userId).eq("course_id",courseId).eq("required",true)
      .in("knowledge_id",ids).order("id"),"Referenced Micro requirements")
  ]);
  const required=new Set([...global,...course,...refs].map(p=>String(p.id)));
  if(!required.size)return false;
  const rows=await fetchNavigationRowsByChunks([...required],ids=>client.from("user_micro_path_progress")
    .select("path_id,status").eq("user_id",userId).eq("status","completed")
    .in("path_id",ids).order("path_id"),"Required Micro completion");
  if(rows.length!==required.size)return true;
  await currentMicroProgress(createServerSupabase(),userId,rows);
  return rows.some(r=>r.status!=="completed");
}
