import type {SupabaseClient} from "@supabase/supabase-js";
import {allRows, dataOrThrow} from "./query.js";
import {ApiError} from "./http.js";
import {platformEditions} from "./platformEdition.js";
import {missingRoute,type CourseIssue} from "../../src/features/course/runtime/courseAvailability.js";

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

// Publishing to a class and copying a class course both require a named
// author. An unclaimed public draft or a text mandate cannot supply one.
export async function namedCourseAuthor(db:SupabaseClient,actor:string,courseId:string) {
  const scope=await courseAuthor(db,actor,courseId);
  return scope?.course_id===courseId && scope.author_user_id===actor ? {...scope,id:scope.course_id} : null;
}

async function currentCourseTitle(db:SupabaseClient,courseId:string,revision:string) {
  const result=await db.from("courses").select("title").eq("id",courseId).eq("revision",revision)
    .eq("lifecycle","published").maybeSingle();
  return dataOrThrow(result.data,result.error,"Read standard course title")?.title;
}

export async function authoringCatalog(db:SupabaseClient,actor:string,management:boolean) {
  const query=db.rpc("course_authoring_scope",{p_actor:actor,p_course:null}).eq("course_type","standard");
  const granted=await allRows((management?query:query.eq("class_scoped",true)).order("course_id"),"Course author lookup");
  const classIds=new Set(granted.filter(row=>row.class_scoped && row.author_user_id===actor).map(row=>String(row.course_id)));
  const rows=granted.filter(row=>!row.class_scoped);
  const published=rows.filter(row=>row.lifecycle==="published");
  const issues:CourseIssue[]=[];
  for(let start=0;start<published.length;start+=40){
    const batch=published.slice(start,start+40);
    const ids=batch.map(row=>String(row.course_id));
    // An author edits the current publication even when they also have an
    // older learner enrollment. No unpublished content enters this check.
    const editions=await platformEditions(db,undefined,ids);
    const canonical=ids.filter(id=>!editions.has(id));
    const read=(table:string)=>canonical.length ? allRows(db.from(table).select("course_id")
      .in("course_id",canonical).order("course_id"),"Check standard course structure") : [];
    const [curricula,chapters,lessons,coverage]=await Promise.all([
      read("course_curricula"),read("curriculum_chapters"),read("curriculum_lessons"),read("curriculum_coverages"),
    ]);
    for(const row of batch){
      const courseId=String(row.course_id);
      const edition=editions.get(courseId);
      const items=(table:string,live:Record<string,unknown>[])=>{
        const selected=edition?edition.content[table]:live;
        return selected.filter(item=>item.course_id===courseId);
      };
      const reason=missingRoute({
        curriculum:items("course_curricula",curricula)[0],chapters:items("curriculum_chapters",chapters),
        lessons:items("curriculum_lessons",lessons),curriculumCoverages:items("curriculum_coverages",coverage),
      });
      if(!reason)continue;
      const current=await courseAuthor(db,actor,courseId);
      if(current?.lifecycle!=="published" || current.revision!==row.revision ||
         (edition && edition.revision!==current.revision))continue;
      const title=edition?.content.courses.title ?? await currentCourseTitle(db,courseId,current.revision);
      if(typeof title!=="string")continue;
      issues.push({courseId,title,reason,hasDraft:current.draft_revision>0});
    }
  }
  const excluded=new Set(issues.map(item=>item.courseId));
  const standardIds=rows.map(row=>String(row.course_id)).filter(id=>!excluded.has(id));
  return {classIds,catalog:management?{standardIds,...(issues.length?{issues}:{})}:undefined};
}
