import {classNextLinks} from "@/features/course/classroom/classNextPractice";
import {courseStatusLabel} from "@/shared/learning/courseFrontier";
import { classPointLabel, pointTimeLabel } from "@/features/course/classroom/courseRelease";
import { classroomArchiveCourseId, type StudentCourseGroup } from "@/features/course/classroom/courseCatalog";
import type { ArchiveCourse, ArchiveNode } from "./atlasModel";
import type { ClassMapPoint } from "@/features/course/learningPoints/classMap";
import { knowledgeScopeLabelFor } from "@/shared/learning/knowledgePresentation";

import { directoryPointPath } from "@/features/course/classroom/courseDirectory";
export type ClassroomCourseCount = import("@/features/course/classroom/useStudentCourseCatalog").ClassCourseCount;

/**
 * Map rows are a projection of the same grouped class Course catalog used by
 * My. The id includes the class, so the same Course in two classes (or two
 * versions of one class) can never overwrite an ordinary Course or each other.
 */
export function classroomArchiveCourses(
  groups: readonly StudentCourseGroup[],
  counts: readonly ClassroomCourseCount[]
): ArchiveCourse[] {
  return groups.flatMap((group): ArchiveCourse[] => {
    const count = counts.find((item) =>
      item.classId === group.classId
      && item.courseId === group.courseId
      && item.revision === group.revision
    );
    if (!count) return [{
      id:classroomArchiveCourseId(group.classId,group.courseId), title:group.courseTitle,description:group.className,
      state:"active",progress:0,chapterCount:0,knowledgeCount:0,assignmentCount:group.taskCount,coveredKnowledgeIds:[],
      nextLabel:"班级课程 · "+group.className+" · 进度暂不可用",updatedAt:group.deliveredAt,
      classroom:{classId:group.classId,courseId:group.courseId,deliveryId:group.deliveryId,className:group.className,revision:group.revision}
    }];
    const next=count.points?.nextPractice??count.sections?.find(s=>s.id===count.points?.nextPointId);
    const status=count.points?.courseStatus;
    const summary=next?"下一步「"+next.title+"」":status?courseStatusLabel(status):"";
    const {requiredCount,completedCount} = status ?? {};
    const total = requiredCount ?? count.knowledgeCount;
    const progress = total
      ? Math.round(100 * (completedCount ?? count.learnedCount) / total)
      : 0;
    return [{
      id: classroomArchiveCourseId(group.classId, group.courseId),
      title: group.courseTitle,
      subtitle: `班级课程 · ${group.className} · 版本 ${group.revision}`,
      description: `${group.className} 的班级课程`,
      state: "active",
      progress,
      requiredCount,
      completedCount,
      chapterCount: count.chapterCount,
      knowledgeCount: count.knowledgeCount,
      assignmentCount: group.taskCount,
      coveredKnowledgeIds: [],
      nextLabel: [`班级课程 · ${group.className}`,summary,status && requiredCount ? `已学 ${completedCount}/${requiredCount}` : "",
        group.taskCount ? `${group.taskCount} 项任务` : ""].filter(Boolean).join(" · "),
      updatedAt: group.deliveredAt,
      classroom: {
        nextPractice:count.points?.nextPractice,summary,
        deliveryId: group.deliveryId,
        classId: group.classId,
        className: group.className,
        courseId: group.courseId,
        revision: group.revision
      }
    }];
  });
}

function pointSources(
  points:readonly ClassMapPoint[],
  courses:readonly ArchiveCourse[],
  counts:readonly ClassroomCourseCount[],
  globalPointId?:string,
){
  // Global points already exist in the graph. Add only the course entry from
  // each authorized edition, never its private description or task data.
  const entries=globalPointId ? counts.flatMap(count=>count.points?.references?.includes(globalPointId)
    ? [{id:globalPointId,courseId:count.courseId,classId:count.classId,revision:count.revision,
        authored:false,draft:false,detached:false}] : []) : points;
  return entries.map(point=>({point,course:courses.find(c=>c.classroom?.courseId===point.courseId &&
    c.classroom.classId===point.classId && c.classroom.revision===point.revision)}));
}

// Ownership and visibility differ for a private point issued to a class.
// Count each course once, independently of its editions, places and actions.
export function archivePointContext(
  node:Pick<ArchiveNode,"id"|"scope"|"courseContexts">,
  catalog:readonly ArchiveCourse[],
  points:readonly ClassMapPoint[]=[],
  counts:readonly ClassroomCourseCount[]=[],
){
  const contexts=points.filter(point=>point.id===node.id);
  const authorOnly=contexts.some(point=>point.authored);
  const courses=node.courseContexts.flatMap(context=>{
    const course=catalog.find(c=>!c.classroom && c.id===context.courseId);
    return course ? [course] : [];
  });
  const ids=new Set(courses.map(course=>course.id));
  for(const {point,course} of pointSources(contexts,catalog,counts,node.scope==="global"?node.id:undefined)){
    if(!point.detached && (point.authored || course?.classroom)) ids.add(point.courseId);
  }
  // A focused class map is also a verified source, even before the general
  // directory arrives. Never infer membership merely from the current focus.
  let granted=contexts.some(point=>!point.authored && point.classId);
  for(const course of catalog){
    if(course.classroom && course.coveredKnowledgeIds.includes(node.id)){
      granted=true;
      ids.add(course.classroom.courseId);
    }
  }
  const scope=authorOnly ? "我的学习点 · 仅本人可编辑" :
    node.scope==="user" && granted ? "班级课程 · 获发课程的师生可见" : knowledgeScopeLabelFor(node.scope);
  const chooseRevision=!authorOnly && new Set(contexts.map(point=>point.revisionId)).size>1;
  return {scope,courseCount:ids.size,courses,authorOnly,chooseRevision};
}

export function classroomPointEntries(
  points:readonly ClassMapPoint[],
  courses:readonly ArchiveCourse[],
  counts:readonly ClassroomCourseCount[],
  globalPointId?:string,
){
  return pointSources(points,courses,counts,globalPointId).flatMap(({point,course})=>{
    if(point.authored) return [{label:point.detached ? "我创建的 · 已移出课程 · 找回学习点" : point.draft ? "我创建的 · 草稿 · 返回课程编辑" : "在我的课程中编辑",
      path:"/teaching/courses/"+encodeURIComponent(point.courseId)+(point.detached?"?recover=":"?node=")+encodeURIComponent(point.id)}];
    if(!course?.classroom) return [];
    const {className,deliveryId}=course.classroom;
    const count=counts.find(c=>c.courseId===point.courseId && c.classId===point.classId &&
      c.revision===point.revision);
    const progress=count?.points;
    const status=classPointLabel(progress,point.id);
    const places=count?.sections?.filter(place=>place.id===point.id)??[undefined];
    const next=progress?.nextPractice;
    const actions=next && next.pointId===point.id ? classNextLinks(next).map(({label,path})=>({
      label:[course.title,className,"v"+point.revision,next.action+"「"+next.title+"」","第 "+next.roundNumber+" 轮",label].join(" · "),
      path,
    })):[];
    return places.map(place=>({
      label:[course.title,className,"v"+point.revision,place?.chapter,place?.lesson,status,
        pointTimeLabel(progress?.times?.[point.id])].filter(Boolean).join(" · "),
      path:directoryPointPath("/classwork/"+encodeURIComponent(deliveryId)+"/course",point.id,place),
    })).concat(actions);
  });
}
