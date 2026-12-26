export type CourseWait = "prerequisite" | "issue" | "unverified" | "review" | "unavailable" | "practice";
export const waitLabel:Record<CourseWait,string>={
  prerequisite:"前置未完成",issue:"待发放",unverified:"完成依据待核对",review:"待评价",unavailable:"内容暂不可用",practice:"实践条件未满足",
};
export type FrontierPoint = {id:string;complete?:boolean;optional?:boolean;inProgress?:boolean;wait?:CourseWait};

/** Preserve teaching order among executable points. Keep all reasons for a
 * course with no actionable point, distinct from a completed course. */
export function courseFrontier<T extends FrontierPoint>(points:readonly T[]){
  const required=points.filter(point=>!point.optional);
  const unfinished=required.filter(point=>!point.complete);
  const current=unfinished.find(point=>!point.wait);
  const waiting=unfinished.flatMap(point=>point.wait?[{id:point.id,reason:point.wait}]:[]);
  const complete=required.length>0 && !unfinished.length;
  const state=!points.length?"empty":!required.length?"elective":complete?"complete":
    current?"open":"waiting";
  const started=required.some(point=>point.complete || point.inProgress);
  return {state,current,waiting,started,complete,requiredCount:required.length,completedCount:required.length-unfinished.length};
}

type PointOperations={complete:boolean;optional:boolean;microDue:boolean;microIssue?:"unknown"|"unavailable";
  readingDue:boolean;pending:boolean;review:boolean;unverified?:boolean;missingTasks:readonly string[]};
type PracticeActions=readonly {assignmentId:string;eligibility:{canStart:boolean}}[];

/** Select from real, authorized actions before selecting the teaching frontier. */
export function pointAction(point:PointOperations,blocked:boolean,tasks:PracticeActions){
  const taskId=!blocked && !point.complete && !point.optional ? nextRequiredTask(point,tasks) : undefined;
  const wait=blocked?"prerequisite" as const:operationWait(point,taskId);
  return {taskId,wait};
}
function operationWait(point:PointOperations,taskId?:string):CourseWait|undefined{
  if(point.complete || point.optional)return;
  if(point.readingDue)return;
  if(point.microIssue)return point.microIssue==="unknown"?"unverified":"unavailable";
  if(point.microDue || taskId)return;
  if(point.pending)return "issue";
  if(point.unverified)return "unverified";
  if(point.review)return "review";
  if(point.missingTasks.length)return "practice";
  return "unavailable";
}

/** A task may close only the current required point, after its reading and Micro. */
export function nextRequiredTask(position:{readingDue:boolean;microDue:boolean;missingTasks:readonly string[]},
  tasks:PracticeActions) {
  if(position.readingDue || position.microDue)return;
  return tasks.find(t=>t.eligibility.canStart && position.missingTasks.includes(t.assignmentId))?.assignmentId;
}
