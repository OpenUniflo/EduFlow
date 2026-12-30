import {resolveCompletionCriterion,type CompletionRule} from "../../../shared/learning/assignmentCompletion.js";
import {classPracticeRule} from "./classPracticeFacts.js";
import {deliveriesForEdition} from "../../../shared/learning/deliveryVersion.js";
import {filterTeachingOrder,teachingTaskOrder,visiblePracticeLinks,type ClassCourseMap} from "./courseMap.js";

export type IssuedTask = { completion?:CompletionRule; id: string; taskId: string; title: string; revision: number; publishedAt: string; roundNumber?: number };
export function taskProjection(selected: Map<string, IssuedTask>, revision: number, task: { id: string; required?: boolean; mode?:"instruction"; practiceOnly?: boolean; completionCriterion?:"submitted"|"accepted" }) {
  const issued = selected.get(task.id);
  if (!issued) return [];
  // An earlier delivery must not expose a later unissued title or rule.
  const {criterion}=classPracticeRule(issued,revision,resolveCompletionCriterion([task.completionCriterion]));
  return [{id:task.id,title:issued.title,...(criterion?{completionCriterion:criterion}:{}),
    ...(issued.revision===revision?{required:task.required,...(task.mode?{mode:task.mode}:{}),
      ...(task.practiceOnly?{practiceOnly:true}:{})}:{})}];
}

export function issuedCourseMap(snapshot: ClassCourseMap, rows: IssuedTask[], revision: number, grantedRevision = 0): ClassCourseMap {
  const selected = deliveriesForEdition(rows, revision, grantedRevision);
  const current=new Set([...selected].filter(([,row])=>row.revision===revision).map(([id])=>id));
  const teaching=snapshot.teaching && filterTeachingOrder(snapshot.teaching,current);
  const order=teachingTaskOrder(teaching?.assignments);
  return { ...snapshot, ...(teaching ? {teaching} : {}), chapters: snapshot.chapters.map(chapter => ({
    ...chapter, nodes: chapter.nodes.map(node => ({
      ...visiblePracticeLinks(node,current), tasks: order((node.tasks ?? []).flatMap(task => taskProjection(selected, revision, task))),
    })),
  })) };
}
