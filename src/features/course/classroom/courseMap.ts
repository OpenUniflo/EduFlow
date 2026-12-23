import type { CourseRuntimeData } from "../runtime/courseRuntime";
export type CourseMapNode = {
  revisionId?: string;
  minimumReadingSeconds?: number;
  readingRequired?: boolean;
  id: string;
  title: string;
  content: string;
  tasks: { id: string; title: string; required?:boolean; mode?:"instruction"; practiceOnly?:boolean; completionCriterion?:"submitted"|"accepted" }[];
  materials: { id: string; title: string; content: string; version?:number }[];
};
export type CourseMapRelation = {
  id: string;
  source: string;
  target: string;
  strength?: "hard" | "soft";
  condition?: import("../../../shared/learning/teachingPrerequisites").TeachingCondition;
  reason?: string;
};
export type TeachingOrder = Pick<CourseRuntimeData,"lessons"|"curriculumCoverages"|"curriculumSequences"|"assignmentDependencies"> & {
  assignments:Pick<CourseRuntimeData["assignments"][number],"id"|"order"|"estimatedMinutes">[];
  assignmentCoverages:Pick<CourseRuntimeData["assignmentCoverages"][number],"assignmentId"|"nodeId"|"role">[];
};

/** Preserve repeated lesson placements without duplicating a learning point
 * on the canvas. Publication must still filter assignments to the recipient. */
export function teachingOrder(runtime:CourseRuntimeData):TeachingOrder {
  return {
    lessons:runtime.lessons.map(({id,courseId,chapterId,title,order})=>({id,courseId,chapterId,title,order})),
    curriculumCoverages:runtime.curriculumCoverages.map(({id,courseId,lessonId,nodeId,role,order})=>({id,courseId,lessonId,nodeId,role,order})),
    curriculumSequences:runtime.curriculumSequences.map(({id,courseId,sourceLessonId,targetLessonId})=>({id,courseId,sourceLessonId,targetLessonId})),
    assignments:runtime.assignments.map(({id,order,estimatedMinutes})=>({id,order,estimatedMinutes})),
    assignmentCoverages:runtime.assignmentCoverages.map(({assignmentId,nodeId,role})=>({assignmentId,nodeId,role})),
    assignmentDependencies:runtime.assignmentDependencies.map(({id,courseId,sourceAssignmentId,targetAssignmentId,strength})=>
      ({id,courseId,sourceAssignmentId,targetAssignmentId,strength})),
  };
}
export function filterTeachingOrder(order:TeachingOrder,assigned:ReadonlySet<string>):TeachingOrder {
  return {...order,
    assignments:order.assignments.filter(a=>assigned.has(a.id)),
    assignmentCoverages:order.assignmentCoverages.filter(c=>assigned.has(c.assignmentId)),
    assignmentDependencies:order.assignmentDependencies.filter(d=>assigned.has(d.sourceAssignmentId) && assigned.has(d.targetAssignmentId)),
  };
}
export type ClassCourseMap = {
  courseMicro?: {id:string;pointId:string;revision:number;draftId?:string;required?:boolean}[];
  teaching?:TeachingOrder;
  goal?:string;
  title: string;
  relations?: CourseMapRelation[];
  chapters: { id: string; title: string; nodes: CourseMapNode[] }[];
};
export function courseMap(
  runtime: CourseRuntimeData,
  knowledge: Map<string, { title: string; description: string }>,
  notes: Record<string, string> = {},
  order: string[] = [],
  edges: readonly CourseMapRelation[] = [], versions:Record<string,number>={},
): ClassCourseMap {
  const rank = new Map(order.map((id, i) => [id, i]));
  return {
    title: runtime.course.title, goal:runtime.course.targetOutcome,
    relations:edges.filter(e=>runtime.curriculumCoverages.some(k=>k.nodeId===e.source)&&runtime.curriculumCoverages.some(k=>k.nodeId===e.target)).map(({id,source,target,strength,reason})=>({id,source,target,strength,reason})),
    chapters: [...runtime.chapters]
      .sort((a, b) => a.order - b.order)
      .map((ch) => {
        const lessons = runtime.lessons
          .filter((l) => l.chapterId === ch.id)
          .sort((a, b) => a.order - b.order);
        const ids = [
          ...new Set(
            lessons.flatMap((l) =>
              runtime.curriculumCoverages
                .filter((c) => c.lessonId === l.id)
                .sort((a, b) => a.order - b.order)
                .map((c) => c.nodeId),
            ),
          ),
        ].sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity));
        return {
          id: ch.id,
          title: ch.title,
          nodes: ids.flatMap((id) => {
            const n = knowledge.get(id);
            if (!n) return [];
            const tasks = runtime.assignments
              .filter((t) => t.pointPlacement?.nodeId === id ||
                runtime.assignmentCoverages.some(
                  (c) => c.nodeId === id && c.assignmentId === t.id,
                ),
              )
              .map(task => ({
                id:task.id,title:task.title,...(task.mode==="instruction" ? {mode:"instruction" as const} : {}),...(task.pointPlacement ? {practiceOnly:true} : {}),
                ...(task.completionCriterion ? {completionCriterion:task.completionCriterion} : {}),
                required:task.pointPlacement?.required ?? runtime.assignmentCoverages.some(item=>
                  item.assignmentId===task.id && item.nodeId===id && item.required),
              }));
            const materials = runtime.materials
              .filter((m) =>
                runtime.materialKnowledgeCoverages.some(
                  (c) => c.nodeId === id && c.materialId === m.id,
                ),
              )
              .map((m) => ({
                id: m.id,
                title: m.title, version:versions[m.id]??1,
                content: m.segments
                  .flatMap((s) => [
                    s.title,
                    s.content?.lead,
                    ...(s.content?.paragraphs ?? []),
                    ...(s.content?.bullets ?? []),
                    s.content?.code,
                  ])
                  .filter(Boolean)
                  .join("\n"),
              }));
            return [
              {
                id,
                title: n.title,
                content: notes[id] ?? n.description,
                tasks,
                materials,
              },
            ];
          }),
        };
      }),
  };
}
