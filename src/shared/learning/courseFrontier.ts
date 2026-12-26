export type CourseWait = "prerequisite" | "issue" | "unverified" | "review" | "unavailable" | "practice";
export const waitLabel:Record<CourseWait,string>={
  prerequisite:"前置未完成",issue:"待发放",unverified:"完成依据待核对",review:"待评价",unavailable:"内容暂不可用",practice:"实践条件未满足",
};
export type FrontierPoint = {id:string;complete?:boolean;optional?:boolean;wait?:CourseWait};

/** Preserve teaching order among executable points. Keep all reasons for a
 * course with no actionable point, distinct from a completed course. */
export function courseFrontier<T extends FrontierPoint>(points:readonly T[]){
  const unfinished=points.filter(point=>!point.complete && !point.optional);
  const current=unfinished.find(point=>!point.wait);
  const waiting=unfinished.flatMap(point=>point.wait?[{id:point.id,reason:point.wait}]:[]);
  return {current,waiting,complete:!unfinished.length};
}

export function operationWait(point:{microDue:boolean;microIssue?:"unknown"|"unavailable";readingDue:boolean;pending:boolean;review:boolean;unverified?:boolean;
  missingTasks:readonly string[]},ready:(id:string)=>boolean):CourseWait|undefined{
  if(point.readingDue)return;
  if(point.microIssue)return point.microIssue==="unknown"?"unverified":"unavailable";
  if(point.microDue || point.missingTasks.some(ready))return;
  if(point.pending)return "issue";
  if(point.unverified)return "unverified";
  if(point.review)return "review";
  if(point.missingTasks.length)return "practice";
}

/** A task may close only the current required point, after its reading and Micro. */
export function nextRequiredTask(position:{readingDue:boolean;microDue:boolean;missingTasks:readonly string[]},
  tasks:readonly {assignmentId:string;eligibility:{canStart:boolean}}[]) {
  if(position.readingDue || position.microDue)return;
  return tasks.find(t=>t.eligibility.canStart && position.missingTasks.includes(t.assignmentId))?.assignmentId;
}
