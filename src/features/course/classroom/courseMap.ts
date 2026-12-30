import {compareAssignments} from "../../material/materialOrdering.js";
import {activePracticeLinks,type PracticeLink} from "../authoring/practiceLinks.js";
import {releaseMaterials,type IssuedMaterial} from "./releaseMaterials.js";
import type { CourseRuntimeData } from "../runtime/courseRuntime";
export type CourseMapNode = {
  revisionId?: string;
  /** Navigation only. Resolve names and access against the issued task list. */
  practiceLinks?:string[];
  supplement?:string;
  requiredBaseMicro?: boolean;
  legacyKnowledge?: boolean;
  minimumReadingSeconds?: number;
  readingRequired?: boolean;
  id: string;
  title: string;
  content: string;
  tasks: { id: string; title: string; required?:boolean; mode?:"instruction"; practiceOnly?:boolean; completionCriterion?:"submitted"|"accepted" }[];
  materials: IssuedMaterial[];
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

/** Keep lesson placements separate from the shared identity of a point.
 * Publication must still filter assignments to the recipient. */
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
/** Link targets never create grants. Keep only tasks actually in this version
 * and assignment scope, including when an older round remains in history. */
export function visiblePracticeLinks(node:CourseMapNode,visible:ReadonlySet<string>){
  if(!node.practiceLinks)return node;
  const {practiceLinks,...point}=node;
  const links=practiceLinks.filter(task=>visible.has(task));
  return links.length ? {...point,practiceLinks:links} : point;
}
export function linkedPractices(map:ClassCourseMap,node:CourseMapNode){
  const ids=new Set(node.practiceLinks);
  if(!ids.size)return [];
  return map.chapters.flatMap(ch=>ch.nodes.flatMap(n=>n.tasks.flatMap(t=>
    t.practiceOnly && n.id!==node.id && ids.delete(t.id)?[{id:t.id,title:t.title,point:n.title}]:[])));
}

/** Placement arrays and delivery timestamps carry no teaching rank. Only
 * compare tasks whose order is declared by this particular edition. */
export function teachingTaskOrder(assignments:TeachingOrder["assignments"] = []) {
  const byId=new Map(assignments.filter(task=>Number.isFinite(task.order)).map(task=>[task.id,task]));
  return <T extends {id:string}>(tasks:T[])=>{
    if(tasks.length<2 || byId.size<2)return tasks;
    // Retained deliveries without a rank in this edition keep their slots.
    const ranked=tasks.filter(task=>byId.has(task.id));
    ranked.sort((a,b)=>compareAssignments(byId.get(a.id)!,byId.get(b.id)!));
    let index=0;
    return tasks.map(task=>byId.has(task.id)?ranked[index++]:task);
  };
}

export function orderedCourseMap(map:ClassCourseMap,draft?:TeachingOrder["assignments"]):ClassCourseMap {
  const assignments=map.teaching?.assignments??draft;
  if(!assignments?.length)return map;
  const order=teachingTaskOrder(assignments);
  return {...map,chapters:map.chapters.map(chapter=>({...chapter,
    nodes:chapter.nodes.map(node=>({...node,tasks:order(node.tasks)})),
  }))};
}

export function courseMap(...args:Parameters<typeof courseMapSnapshot>):ClassCourseMap {
  return orderedCourseMap(courseMapSnapshot(...args),args[0].assignments);
}

// A class reissue compares the whole stored map. Keep the saved placement
// arrays intact here and project the teaching order when reading them.
export function courseMapSnapshot(
  runtime: CourseRuntimeData,
  knowledge: Map<string, { title: string; description: string }>,
  notes: Record<string, string> = {},
  order: string[] = [],
  edges: readonly CourseMapRelation[] = [], versions:Record<string,number>={},
  practiceLinks?:readonly PracticeLink[],
): ClassCourseMap {
  const links=practiceLinks?.length ? activePracticeLinks(runtime,practiceLinks) : [];
  const rank = new Map(order.map((id, i) => [id, i]));
  return {
    title: runtime.course.title, goal:runtime.course.targetOutcome,
    relations:edges.filter(e=>runtime.curriculumCoverages.some(k=>k.nodeId===e.source)&&runtime.curriculumCoverages.some(k=>k.nodeId===e.target)).map(({id,source,target,strength,reason,condition})=>({id,source,target,strength,reason,condition})),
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
            const related=links.filter(link=>link.pointId===id).map(link=>link.taskId);
            const materials=releaseMaterials(runtime,[id],versions);
            return [
              {
                id,
                title: n.title,
                content: notes[id] ?? n.description,
                tasks,
                ...(related.length?{practiceLinks:related}:{}),
                materials,
              },
            ];
          }),
        };
      }),
  };
}
