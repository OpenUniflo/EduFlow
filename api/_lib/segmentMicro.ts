import {planCPreview} from "./planCPreview.js";
import type {SupabaseClient} from "@supabase/supabase-js";
import {selectCourseLearnPath,type CourseLearnPath} from "../../src/shared/learning/courseLearnPaths.js";
import type {FirstSegmentMicroAsset} from "../../src/shared/learning/firstSegment.js";
import {fetchNavigationRowsByChunks} from "./rowChunks.js";
import {currentMicroProgress} from "./currentMicro.js";
import {createServerSupabase} from "./supabase.js";

/** Preview only. Content and progress are discovered with the learner's credentials.
 * The service role checks revision gaps only for the already readable progress. */
export async function readSegmentMicro(client:SupabaseClient,userId:string,courseId:string,nodeIds:string[]) {
  const [paths,references]=await Promise.all([
    fetchNavigationRowsByChunks(nodeIds,ids=>client.from(planCPreview()?"learner_micro_paths":"micro_learning_paths")
      .select("id,knowledge_id,course_id,scope,required,title,estimated_minutes")
      .eq("status","published").eq("mode","learn").eq("class_edition",false)
      .in("knowledge_id",ids).order("id"),"Route learning paths"),
    fetchNavigationRowsByChunks(nodeIds,ids=>client.from("personal_course_micro_references")
      .select("id").eq("owner_user_id",userId).eq("course_id",courseId)
      .in("knowledge_id",ids).order("id"),"Route learning references")
  ]);
  const refs=new Set(references.map(row=>row.id));
  const byPoint=new Map<string,CourseLearnPath[]>();
  const required:string[]=[];
  for(const row of paths){
    if(row.course_id!==courseId && !(row.course_id==null && row.scope==="global") && !refs.has(row.id))continue;
    const id=String(row.id);
    const node=String(row.knowledge_id);
    const group=byPoint.get(node)??[];
    group.push({id,scope:String(row.scope),title:String(row.title),mode:"learn",status:"published",
      required:row.required===true,courseId:row.course_id==null?undefined:String(row.course_id),
      referenceCourseIds:refs.has(row.id)?[courseId]:undefined,
      estimatedMinutes:Number(row.estimated_minutes)||undefined});
    byPoint.set(node,group);
    if(row.required)required.push(id);
  }
  const progress=await fetchNavigationRowsByChunks(required,ids=>client.from("user_micro_path_progress")
    .select("path_id,status").eq("user_id",userId).eq("status","completed")
    .in("path_id",ids).order("path_id"),"Route learning progress");
  if(progress.length)await currentMicroProgress(createServerSupabase(),userId,progress);
  const completed=new Set(progress.filter(p=>p.status==="completed").map(p=>p.path_id));
  const result=new Map<string,FirstSegmentMicroAsset>();
  for(const [node,group] of byPoint){
    const {asset}=selectCourseLearnPath(group,courseId,id=>completed.has(id));
    if(asset)result.set(node,asset);
  }
  return result;
}
