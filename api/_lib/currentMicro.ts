import type { SupabaseClient } from "@supabase/supabase-js";
import { dataOrThrow } from "./query.js";
import { planCPreview } from "./planCPreview.js";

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
