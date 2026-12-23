import { courseAccessForStudent } from "./classCourseAccess.js";
import { acquiredClassKnowledge, masteredClassKnowledge, readClassKnowledgeStatuses } from "./classCourseGraph.js";
import { classPointProgress } from "./classPointProgress.js";
import { issuedTasks, latestReceipts, type DB } from "./classStudent.js";
import { dataOrThrow } from "./query.js";
import { ApiError } from "./http.js";
import type { ClassCourseMap } from "../../src/features/course/classroom/courseMap.js";

// Issued paths use their exact grant even if the platform course is public.
// No personal route or course activation is created for a class edition.
export async function issuedMicroAccess(db:DB,actor:string,course:string,point:string,path:string) {
  const all=await courseAccessForStudent(db,actor);
  const grants=all.filter(g=>g.courseId===course && g.micro?.some(m=>
    m.sourceCourseId===course && m.pointId===point && m.id===path && m.available));
  for(const grant of grants) {
    const result=await db.from("class_course_editions").select("course_map,courses!inner(lifecycle)")
      .neq("courses.lifecycle","archived").eq("course_id",course).eq("revision",grant.revision).maybeSingle();
    const map=dataOrThrow(result.data,result.error,"Read issued point")?.course_map as ClassCourseMap|undefined;
    if(!map)continue;
    const ids=[...new Set(map.chapters.flatMap(ch=>ch.nodes.map(node=>node.id)))];
    if(!ids.includes(point))continue;
    const [rows,statuses]=await Promise.all([
      issuedTasks(db,actor,{course_id:course,class_id:grant.classId}),
      readClassKnowledgeStatuses(db,actor,ids),
    ]);
    const receipts=await latestReceipts(db,rows.map(row=>row.id));
    const current=Math.max(...all.filter(g=>g.courseId===course && g.classId===grant.classId).map(g=>g.revision));
    const progress=classPointProgress(actor,grant,map,rows.map(row=>({...row,latest:receipts.get(row.id)})),
      current,new Set(acquiredClassKnowledge(statuses)),masteredClassKnowledge(statuses));
    if(!progress.blocked?.includes(point))return {activeVersionId:grant.id.slice("access-".length),selectedNodeIds:[point]};
  }
  throw new ApiError(403,"class_micro_unavailable","请检查班级发放范围和前置学习要求。");
}
