import type {SupabaseClient} from "@supabase/supabase-js";
import type {ClassCourseMap} from "../../src/features/course/classroom/courseMap.js";
import {emptyCourseAuthoringDraft} from "../../src/features/course/authoring/courseAuthoringDraft.js";
import type {CourseRuntimeData} from "../../src/features/course/runtime/courseRuntime.js";
import {ApiError} from "./http.js";
import {projectPlatformCourse,releaseTables,type PlatformEdition} from "./platformEdition.js";
import {buildCourseRelease} from "./courseRelease.js";
import {reusablePoints} from "./courseReferences.js";
import {dataOrThrow} from "./query.js";

/** For imported courses and reactivation after unlisting. No separate
 * publication policy, and never implicitly publish a pending author edit. */
export async function prepareCatalogPublication(db:SupabaseClient,actor:string,course:string) {
  const result=await db.rpc("persisted_release_source",{p_course:course,p_actor:actor});
  if(result.error?.code==="40001")throw new ApiError(409,"saved_draft","这门课有未发布的编辑，请在课程编辑页核对并发布。");
  if(result.error?.code==="42501")throw new ApiError(403,"course_unavailable","当前无法发布这门课程。");
  const source=dataOrThrow(result.data as {
    stamp:string;map:ClassCourseMap|null;content:PlatformEdition["content"];
  }|null,result.error,"Read course for publication");
  if(!source)throw new ApiError(409,"course_changed","课程已变化，请刷新。");
  const {map,content,stamp}=source;
  const runtime=projectPlatformCourse(content.courses,releaseTables.map(key=>content[key])) as CourseRuntimeData|null;
  if(!runtime?.curriculumCoverages.length)throw new ApiError(422,"missing_content","请先添加章节和学习点。");
  const state=emptyCourseAuthoringDraft(course);
  const ids=[...new Set(runtime.curriculumCoverages.map(c=>c.nodeId))];
  const pins=new Map(map?.chapters.flatMap(ch=>ch.nodes.map(p=>[p.id,p] as const)));
  const revisions=await reusablePoints(db,actor,"public",ids,Object.fromEntries(ids.flatMap(id=>{
    const point=pins.get(id);
    return point?.revisionId ? [[id,{revisionId:point.revisionId,title:point.title,description:"",supplement:""}]] : [];
  })));
  state.pointReferences=Object.fromEntries(revisions.map(node=>{
    const point=pins.get(node.id);
    return [node.id,{title:node.title,description:node.description,revisionId:node.revision_id,
      supplement:point?.supplement??""}];
  }));
  const prepared=await buildCourseRelease(db,actor,course,"public",undefined,
    {payload:{state,previewRuntime:runtime},stamp,map});
  return {prepared,stamp};
}
