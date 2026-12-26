import {planCPreview} from "./planCPreview.js";
import type {SupabaseClient} from "@supabase/supabase-js";
import {selectCourseLearnPath,type CourseLearnPath} from "../../src/shared/learning/courseLearnPaths.js";
import type {FirstSegmentMicroAsset} from "../../src/shared/learning/firstSegment.js";
import type {NavigationAsset} from "../../src/shared/learning/navigation.js";
import {fetchNavigationRowsByChunks} from "./rowChunks.js";
import {currentMicroProgress} from "./currentMicro.js";
import {createServerSupabase} from "./supabase.js";
import {issuedMicro} from "./issuedMicro.js";

/** A course selects the requirement. The learner's RLS scope determines
 * whether that exact version can be opened. Never substitute another path. */
export async function courseMicroScope(client:SupabaseClient,userId:string,courseId:string,nodeIds:string[],revision?:string){
  const preview=planCPreview();
  const [paths,references,requirements]=await Promise.all([
    fetchNavigationRowsByChunks(nodeIds,ids=>{
      const query=client.from(preview?"learner_micro_paths":"micro_learning_paths")
        .select("id,revision,knowledge_id,course_id,scope,required,title,estimated_minutes")
        .eq("status","published").eq("mode","learn").in("knowledge_id",ids);
      if(preview)query.eq("class_edition",false);
      return query.order("id");
    },"Route learning paths"),
    fetchNavigationRowsByChunks(nodeIds,ids=>client.from("personal_course_micro_references")
      .select("id").eq("owner_user_id",userId).eq("course_id",courseId)
      .in("knowledge_id",ids).order("id"),"Route learning references"),
    issuedMicro(client,userId,courseId),
  ]);
  const issued=new Map(requirements.map(point=>[point.pointId,point]));
  const refs=new Set(references.map(row=>row.id));
  const byPoint=new Map<string,CourseLearnPath[]>();
  const ids:string[]=[];
  for(const row of paths){
    if(row.course_id!==courseId && !(row.course_id==null && row.scope==="global") && !refs.has(row.id))continue;
    const id=String(row.id);
    const node=String(row.knowledge_id);
    const group=byPoint.get(node)??[];
    group.push({id,revision:Number(row.revision),scope:String(row.scope),title:String(row.title),mode:"learn",status:"published",
      required:row.required===true,courseId:row.course_id==null?undefined:String(row.course_id),
      referenceCourseIds:refs.has(row.id)?[courseId]:undefined,
      estimatedMinutes:Number(row.estimated_minutes)||undefined});
    byPoint.set(node,group);
    if(!issued.has(node))ids.push(id);
  }
  const progress=await fetchNavigationRowsByChunks(ids,batch=>client.from("user_micro_path_progress")
    .select("path_id,status,completed_at").eq("user_id",userId)
    .in("path_id",batch).order("path_id"),"Route learning progress");
  if(progress.length && preview)await currentMicroProgress(createServerSupabase(),userId,progress);
  const live=new Map(progress.map(row=>[row.path_id,row]));
  const micro=new Map<string,FirstSegmentMicroAsset>();
  const microPaths:NavigationAsset[]=[];
  const completedPaths=new Set<string>();
  for(const node of nodeIds){
    const group=byPoint.get(node)??[];
    const fixed=issued.get(node);
    const selection=selectCourseLearnPath(group,courseId,id=>live.get(id)?.status==="completed",undefined,
      fixed && revision && fixed.revision!==revision?{...fixed,binding:"unknown",paths:[]}:fixed);
    const {visible,asset,done}=selection;
    if(asset)micro.set(node,fixed?asset:{...asset,started:visible.some(path=>live.get(path.id)?.status==="in_progress")});
    const local=visible.some(path=>path.courseId);
    for(const path of visible){
      if(!fixed && !path.courseId && local && !(preview && path.required))continue;
      microPaths.push({id:path.id,nodeId:node,required:path.required,
        order:preview && path.required && !path.courseId?-1:path.courseId?0:1});
      if(done(path.id))completedPaths.add(path.id);
    }
  }
  return {micro,microPaths,completedPaths};
}

export async function readSegmentMicro(client:SupabaseClient,userId:string,courseId:string,nodeIds:string[],revision?:string){
  return (await courseMicroScope(client,userId,courseId,nodeIds,revision)).micro;
}
