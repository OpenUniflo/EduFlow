import { courseAccessForStudent } from "./classCourseAccess.js";
import { acquiredClassKnowledge, masteredClassKnowledge, readClassKnowledgeStatuses } from "./classCourseGraph.js";
import { classPointProgress } from "./classPointProgress.js";
import { issuedTasks, latestReceipts, type DB } from "./classStudent.js";
import { dataOrThrow } from "./query.js";
import { ApiError } from "./http.js";
import type { ClassCourseMap } from "../../src/features/course/classroom/courseMap.js";

// Issued paths use their exact grant even if the platform course is public.
// No personal route or course activation is created for a class edition.
export async function issuedMicroAccess(db:DB,actor:string,course:string,path:string,revision:number,accessId?:string,knowledgeId?:string) {
  const all=await courseAccessForStudent(db,actor);
  const matches=all.flatMap(grant=>grant.courseId===course && (!accessId || grant.id===accessId)
    ? (grant.micro??[]).filter(m=>m.available && m.id===path && m.revision===revision &&
        (m.sourceCourseId===course || !!accessId && !m.sourceCourseId) &&
        (knowledgeId===undefined || m.pointId===knowledgeId)).map(item=>({grant,item})):[]);
  // Old class-only links carry no grant. Never choose between two editions.
  if(matches.length!==1)throw new ApiError(403,"class_micro_unavailable","请从获准的班级课程重新打开小练习。");
  const [{grant,item}]=matches;
  const point=item.pointId;
  const result=await db.from("class_course_editions").select("course_map,courses!inner(lifecycle)")
    .neq("courses.lifecycle","archived").eq("course_id",course).eq("revision",grant.revision).maybeSingle();
  const map=dataOrThrow(result.data,result.error,"Read issued point")?.course_map as ClassCourseMap|undefined;
  if(!map)throw new ApiError(403,"class_micro_unavailable","当前班级版本已不可用。");
  const ids=[...new Set(map.chapters.flatMap(ch=>ch.nodes.map(node=>node.id)))];
  if(!ids.includes(point))throw new ApiError(403,"class_micro_unavailable","当前学习点不在班级发放范围内。");
  const [rows,statuses]=await Promise.all([
    issuedTasks(db,actor,{course_id:course,class_id:grant.classId}),
    readClassKnowledgeStatuses(db,actor,ids),
  ]);
  const receipts=await latestReceipts(db,rows.map(row=>row.id));
  const current=Math.max(...all.filter(g=>g.courseId===course && g.classId===grant.classId).map(g=>g.revision));
  const progress=classPointProgress(actor,grant,map,rows.map(row=>({...row,latest:receipts.get(row.id)})),
    current,new Set(acquiredClassKnowledge(statuses)),masteredClassKnowledge(statuses));
  if(!progress.blocked?.includes(point))return {activeVersionId:grant.id.slice("access-".length),selectedNodeIds:[point],sourceCourseId:item.sourceCourseId};
  throw new ApiError(403,"class_micro_unavailable","请检查班级发放范围和前置学习要求。");
}
