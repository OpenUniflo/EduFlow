import type {SupabaseClient} from "@supabase/supabase-js";
import type {ClassCourseMap} from "../../src/features/course/classroom/courseMap.js";
import {emptyCourseAuthoringDraft} from "../../src/features/course/authoring/courseAuthoringDraft.js";
import {authorPracticeSource} from "./editionPractice.js";
import {editionPractice} from "../../src/features/course/authoring/editionPractice.js";
import {editionDraft} from "../../src/features/course/authoring/editionDraft.js";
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
    stamp:string;initial?:boolean;map:ClassCourseMap|null;content:PlatformEdition["content"];
  }|null,result.error,"Read course for publication");
  if(!source)throw new ApiError(409,"course_changed","课程已变化，请刷新。");
  const {map,content,stamp}=source;
  const base=projectPlatformCourse(content.courses,releaseTables.map(key=>content[key])) as CourseRuntimeData|null;
  if(!base?.curriculumCoverages.length)throw new ApiError(422,"missing_content","请先添加章节和学习点。");
  const practice=map && base.course.authorUserId===actor
    ? await authorPracticeSource(db,actor,course,base.revision) : undefined;
  const runtime=editionPractice(base,practice,false);
  if(!map && source.initial!==true)
    throw new ApiError(409,"reference_review_required","这门课程缺少可核对的原版本。请由原作者打开课程编辑页，核对学习点和小练习，再保存为新版本。");
  const state=map?editionDraft(course,map,runtime.revision):emptyCourseAuthoringDraft(course);
  if(!map){
    const ids=[...new Set(runtime.curriculumCoverages.map(c=>c.nodeId))];
    const revisions=await reusablePoints(db,actor,"public",ids);
    state.pointReferences=Object.fromEntries(revisions.map(node=>[node.id,{
      title:node.title,description:node.description,revisionId:node.revision_id,supplement:"",
    }]));
  }
  const prepared=await buildCourseRelease(db,actor,course,"public",undefined,
    {payload:{state,previewRuntime:runtime},stamp,map});
  return {prepared,stamp};
}
