import {assignmentLocations,type AttemptLocation} from "../../src/shared/learning/records.js";
import {fetchNavigationRowsByChunks} from "./rowChunks.js";
import {createServerSupabase} from "./supabase.js";
import {planCPreview} from "./planCPreview.js";

type Row=Record<string,unknown>;
export async function ownerAttemptLocations(actor:string,attempts:Row[]) {
  const result=new Map<string,AttemptLocation>();
  if(!planCPreview() || !attempts.length)return result;
  const byId=new Map(attempts.map(row=>[String(row.id),row]));
  const server=createServerSupabase();
  const rows=await fetchNavigationRowsByChunks([...byId.keys()],ids=>server.rpc("owner_attempt_locations",{
    p_actor:actor,p_attempts:ids,
  }).order("attempt_id"),"Submission locations");
  for(const row of rows) {
    const id=String(row.attempt_id);
    const attempt=byId.get(id);
    if(!attempt)continue;
    const course_id=String(attempt.course_id),assignment_id=String(attempt.assignment_id);
    const scoped=(items:unknown)=>Array.isArray(items)?items.map(item=>({...item,course_id})):[];
    const coverage=Array.isArray(row.coverage)?row.coverage.map(link=>({course_id,assignment_id,node_id:link[0]})):[];
    const position=assignmentLocations(coverage,scoped(row.positions),scoped(row.lessons),scoped(row.chapters),
      [{course_id,id:assignment_id,point_placement:row.placement}]).get(course_id+":"+assignment_id);
    result.set(id,{...position,title:row.assignment_title?String(row.assignment_title):undefined,
      courseTitle:row.course_title?String(row.course_title):undefined,revision:row.revision?String(row.revision):undefined});
  }
  return result;
}
