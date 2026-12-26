import type {SupabaseClient} from "@supabase/supabase-js";
import type {IssuedMicroPoint} from "../../src/shared/learning/courseLearnPaths.js";
import {fetchAllNavigationRows,fetchNavigationRowsByChunks} from "./rowChunks.js";
import {planCPreview} from "./planCPreview.js";
import {createServerSupabase} from "./supabase.js";

/** As with the native reader, the supplied path must already be visible
 * under this learner's RLS and the requested course context. */
export function permitsIssuedPath(point:IssuedMicroPoint|undefined,pathId:string,revision:number){
  return !point || (point.binding==="edition" || point.binding==="legacy") &&
    point.paths.some(path=>path.available && path.id===pathId && path.revision===revision);
}

/** The learner's RLS client chooses the audience. Only the server checks
 * proofs. Neither a content snapshot nor a private rule leaves the DB. */
export async function issuedMicro(client:SupabaseClient,actor:string,courseId?:string | readonly string[]){
  if(!planCPreview())return [];
  const audience=()=>client.from("courses").select("id,course_type,class_scoped,lifecycle")
    .eq("lifecycle","published").eq("course_type","standard").eq("class_scoped",false);
  const rows=typeof courseId==="string" || courseId===undefined
    ? await fetchAllNavigationRows((courseId ? audience().eq("id",courseId) : audience()).order("id"),"Issued Micro audience")
    : await fetchNavigationRowsByChunks([...courseId],batch=>audience().in("id",batch).order("id"),"Issued Micro audience");
  const ids=rows.map(row=>String(row.id));
  if(!ids.length)return [];
  const server=createServerSupabase();
  const facts=await fetchNavigationRowsByChunks(ids,batch=>server.rpc("issued_platform_micro",{p_actor:actor,p_courses:batch})
    .order("course_id").order("point_id").order("path_id"),"Issued course Micro");
  const points=new Map<string,IssuedMicroPoint>();
  for(const row of facts){
    const courseId=String(row.course_id),pointId=String(row.point_id),revision=String(row.course_revision);
    if(!ids.includes(courseId))continue;
    const key=JSON.stringify([courseId,pointId]);
    const point:IssuedMicroPoint=points.get(key)??{courseId,pointId,revision,
      binding:row.binding as IssuedMicroPoint["binding"],paths:[]};
    if(row.binding==="unknown" || point.revision!==revision)point.binding="unknown";
    if(row.path_id)point.paths.push({id:String(row.path_id),revision:Number(row.path_revision),
      sourceCourseId:row.source_course_id===null?undefined:String(row.source_course_id),
      required:row.required===true,available:row.available===true,started:row.started===true,
      ...(typeof row.original_title==="string"?{title:row.original_title}:{}),
      ...(typeof row.estimated_minutes==="number"?{estimatedMinutes:row.estimated_minutes}:{}),
      completedAt:row.completed_at?Date.parse(String(row.completed_at)):undefined});
    points.set(key,point);
  }
  return [...points.values()].map(point=>point.binding==="unknown"?{...point,paths:[]}:point);
}
