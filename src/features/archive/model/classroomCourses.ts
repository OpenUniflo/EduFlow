import { classPointLabel, pointTimeLabel } from "@/features/course/classroom/courseRelease";
import { classroomArchiveCourseId, type StudentCourseGroup } from "@/features/course/classroom/courseCatalog";
import type { ArchiveCourse } from "./atlasModel";

export type ClassroomCourseCount = {
  classId: string;
  courseId: string;
  revision: number;
  chapterCount: number;
  knowledgeCount: number;
  learnedCount: number;
  sections?:{id:string;title:string;chapter:string;chapterId?:string}[];
  points?: import("@/features/course/classroom/courseRelease").ClassPointSummary;
};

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
    const next=count.sections?.find(s=>s.id===count.points?.nextPointId);
    const progress = count.knowledgeCount
      ? Math.round(100 * count.learnedCount / count.knowledgeCount)
      : 0;
    return [{
      id: classroomArchiveCourseId(group.classId, group.courseId),
      title: group.courseTitle,
      subtitle: `班级课程 · ${group.className} · 版本 ${group.revision}`,
      description: `${group.className} 的班级课程`,
      state: "active",
      progress,
      chapterCount: count.chapterCount,
      knowledgeCount: count.knowledgeCount,
      assignmentCount: group.taskCount,
      coveredKnowledgeIds: [],
      nextLabel: [`班级课程 · ${group.className}`,next?"下一步「"+next.title+"」":"",count.knowledgeCount ? `已学 ${count.learnedCount}/${count.knowledgeCount}` : "",
        group.taskCount ? `${group.taskCount} 项任务` : ""].filter(Boolean).join(" · "),
      updatedAt: group.deliveredAt,
      classroom: {
        deliveryId: group.deliveryId,
        classId: group.classId,
        className: group.className,
        courseId: group.courseId,
        revision: group.revision
      }
    }];
  });
}

export function classroomPointEntries(
  points:readonly import("@/features/course/learningPoints/classMap").ClassMapPoint[],
  courses:readonly ArchiveCourse[],
  counts:readonly ClassroomCourseCount[],
  globalPointId?:string,
){
  // Global points already exist in the graph. Add only the course entry from
  // each authorized edition, never its private description or task data.
  const entries=globalPointId ? counts.flatMap(count=>count.points?.references?.includes(globalPointId)
    ? [{id:globalPointId,courseId:count.courseId,classId:count.classId,revision:count.revision,
        authored:false,draft:false,detached:false}] : []) : points;
  return entries.flatMap(point=>{
    if(point.authored) return [{label:point.detached ? "我创建的 · 已移出课程 · 找回学习点" : point.draft ? "我创建的 · 草稿 · 返回课程编辑" : "在我的课程中编辑",
      path:"/teaching/courses/"+encodeURIComponent(point.courseId)+(point.detached?"?recover=":"?node=")+encodeURIComponent(point.id)}];
    const course=courses.find(c=>c.classroom?.courseId===point.courseId &&
      c.classroom.classId===point.classId && c.classroom.revision===point.revision);
    if(!course?.classroom) return [];
    const progress=counts.find(c=>c.courseId===point.courseId && c.classId===point.classId &&
      c.revision===point.revision)?.points;
    const status=classPointLabel(progress,point.id);
    return [{
      label:[course.title,course.classroom.className,"v"+point.revision,status,pointTimeLabel(progress?.times?.[point.id])].filter(Boolean).join(" · "),
      path:"/classwork/"+encodeURIComponent(course.classroom.deliveryId)+"/course?point="+encodeURIComponent(point.id),
    }];
  });
}
