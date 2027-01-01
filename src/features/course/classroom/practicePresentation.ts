import {candidates,submissionReferences} from "../learningPoints/outputContract";
import type { PracticeGroup, PracticeTask, TaskExclusion } from "./model";

export const draftPracticeNotice = "一般实践只保存在课程草稿中。班级学生看不到这项任务，也无需提交。";

export function publicationGroups(excluded: TaskExclusion[], generalIds: readonly string[] = []) {
  const general = new Set(generalIds);
  const draftOnly: TaskExclusion[] = [];
  const incomplete: TaskExclusion[] = [];
  for (const item of excluded) {
    // The server checks knowledge coverage before it checks the assignment kind.
    if (item.field === "type" || general.has(item.id)) draftOnly.push(item);
    else incomplete.push(item);
  }
  return { draftOnly, incomplete };
}

// Account and delivery are already scoped by the storage key. A matching graph alone
// cannot identify a result when two works share a template or two cases share inputs.
export function latestCaseAttempts<T extends {
  caseId: string; runId: string; digest: string;
  document: { definition: { workflowId: string } };
  releaseId?:string;
  selfReview?: { releaseId: string; caseId: string; runId: string };
}>(
  history: readonly T[], cases: readonly { id: string }[], releaseId: string,
  work?: { definition: { workflowId: string }; digest: string },
) {
  if (!work) return [];
  return cases.flatMap<T>(({ id }) => history.find(row =>
    row.caseId === id && row.digest === work.digest &&
    row.document.definition.workflowId === work.definition.workflowId &&
    (row.releaseId ? row.releaseId === releaseId :
      row.selfReview?.releaseId === releaseId && row.selfReview.caseId === id && row.selfReview.runId === row.runId)
  ) ?? []);
}

/** Publishing a downstream task alone may leave no allowed input.
 * A past release is a candidate, never proof of a student's saved version. */
export function publicationSources(tasks:readonly PracticeTask[], available:readonly PracticeTask[],
  prior:readonly PracticeGroup[]|undefined, courseId:string, classId:string){
  return tasks.flatMap(task=>submissionReferences(task.outputContract?.references??[],task.submissionMode).flatMap(link=>{
    if(!link.required || (link.allowSelf && link.input!=="workflow"))return [];
    const links=candidates(link);
    const known=links.map(source=>available.find(t=>t.id===source.taskId && t.outputContract?.outputs.some(o=>o.id===source.outputId)));
    if(known.some(source=>source && tasks.some(task=>task.id===source.id)))return [];
    const existing=prior?.some(group=>group.classId===classId && group.courseId===courseId &&
      links.some(source=>source.taskId===group.taskId));
    const missing=!!prior && !existing && known.length>0 && known.every(Boolean);
    return [{missing,task:task.title,source:known.map(t=>t?.title??"来源实践").join(" 或 ")||"来源实践"}];
  }));
}
