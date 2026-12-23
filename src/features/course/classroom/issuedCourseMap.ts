import {deliveriesForEdition} from "../../../shared/learning/deliveryVersion.js";
import {filterTeachingOrder,type ClassCourseMap} from "./courseMap.js";

export type IssuedTask = { id: string; taskId: string; title: string; revision: number; publishedAt: string; roundNumber?: number };
export function taskProjection(selected: Map<string, IssuedTask>, revision: number, task: { id: string; required?: boolean; mode?:"instruction"; practiceOnly?: boolean; completionCriterion?:"submitted"|"accepted" }) {
  const issued = selected.get(task.id);
  if (!issued) return [];
  // An earlier delivery must not expose a later unissued title or rule.
  return [{ id: task.id, title: issued.title, ...(issued.revision === revision ? { required: task.required, ...(task.mode ? {mode:task.mode} : {}), ...(task.completionCriterion ? {completionCriterion:task.completionCriterion} : {}), ...(task.practiceOnly ? {practiceOnly:true} : {}) } : {}) }];
}

export function issuedCourseMap(snapshot: ClassCourseMap, rows: IssuedTask[], revision: number, grantedRevision = 0): ClassCourseMap {
  const selected = deliveriesForEdition(rows, revision, grantedRevision);
  const current=new Set([...selected].filter(([,row])=>row.revision===revision).map(([id])=>id));
  return { ...snapshot, ...(snapshot.teaching ? {teaching:filterTeachingOrder(snapshot.teaching,current)} : {}), chapters: snapshot.chapters.map(chapter => ({
    ...chapter, nodes: chapter.nodes.map(node => ({
      ...node, tasks: (node.tasks ?? []).flatMap(task => taskProjection(selected, revision, task)),
    })),
  })) };
}
