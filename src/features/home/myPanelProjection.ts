import {courseStatus,type CourseStatus} from "@/shared/learning/courseFrontier";
import type { CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import type { UserCourseState } from "@/features/course/types";
import type { UserKnowledgeRecord } from "@/features/profile/types";
import { projectCourseProgress, type HomeMicroAsset } from "@/features/course/path/courseLearnerProjection";

export type MyCourseOverview = {
  id: string;
  title: string;
  source?: "personal" | "platform";
  learned: number;
  total: number;
  updatedAt: string;
  revision?:string;
  courseStatus?:CourseStatus;
  unavailable?:boolean;
};

/** Current courses in recent-activity order. Actions belong to the opened route. */
export function buildMyCourses(input: {
  graph?:import("@/features/knowledge/types").KnowledgeGraph;
  courses: ReadonlyArray<{ runtime: CourseRuntimeData; state: UserCourseState }>;
  records: readonly UserKnowledgeRecord[];
  microFor?(courseId:string,nodeId:string): HomeMicroAsset | undefined;
}): MyCourseOverview[] {
  return input.courses
    .flatMap(({ runtime, state }) => {
      if (!state.isActive || runtime.course.classScoped) return [];
      const progress = projectCourseProgress({runtime,courseState:state,records:input.records,graph:input.graph,
        microFor:id=>input.microFor?.(runtime.course.id,id)});
      if (progress.complete) return [];
      const source: MyCourseOverview["source"] = runtime.course.courseType === "personal" ? "personal"
        : runtime.editionMap && runtime.course.courseType === "standard" && runtime.course.lifecycle === "published" ? "platform" : undefined;
      return [{
        id: runtime.course.id,
        source,
        ...(runtime.revision?{revision:runtime.revision}:{}),
        title: runtime.course.title,
        courseStatus:courseStatus(progress.frontier),
        learned: progress.completedIds.size,
        total: progress.requiredNodeIds.length,
        updatedAt: state.updatedAt
      }];
    })
    .sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "") || left.id.localeCompare(right.id));
}
