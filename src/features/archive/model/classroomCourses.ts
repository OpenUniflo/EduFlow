import { classroomArchiveCourseId, type StudentCourseGroup } from "@/features/course/classroom/courseCatalog";
import type { ArchiveCourse } from "./atlasModel";

export type ClassroomCourseCount = {
  classId: string;
  courseId: string;
  revision: number;
  chapterCount: number;
  knowledgeCount: number;
  learnedCount: number;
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
      nextLabel: `班级课程 · ${group.className} · 已学 ${count.learnedCount}/${count.knowledgeCount} · ${group.taskCount} 项任务`,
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
