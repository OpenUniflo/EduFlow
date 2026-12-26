export type CourseWait = "prerequisite" | "issue" | "unverifiedIssue" | "unverified" | "review" | "unavailable" | "practice";
export const waitLabel:Record<CourseWait,string>={
  prerequisite:"前置未完成",issue:"待发放",unverifiedIssue:"前置任务原发放待核对",unverified:"完成依据待核对",review:"待评价",unavailable:"内容暂不可用",practice:"实践条件未满足",
};
export type CourseStatus = {
  state:"empty"|"elective"|"complete"|"open"|"waiting"|"blocked";
  started:boolean;
  requiredCount:number;
  completedCount:number;
  reasons:CourseWait[];
};

export function courseStatusLabel(status:CourseStatus){
  switch(status.state){
    case "empty":return "暂无学习内容";
    case "elective":return "仅选学";
    case "complete":return "已完成";
    case "blocked":
    case "waiting":return status.reasons.map(reason=>waitLabel[reason]).join("、");
    case "open":return status.started?"进行中":"未开始";
  }
}

export function courseStatusBadge(status:CourseStatus){
  const tone=status.state==="complete"?"ok":status.state==="open" && status.started?"brand":"quiet";
  return {label:courseStatusLabel(status),tone} as const;
}

export type FrontierPoint = {id:string;complete?:boolean;optional?:boolean;inProgress?:boolean;wait?:CourseWait};

/** Preserve teaching order among executable points. Keep all reasons for a
 * course with no actionable point, distinct from a completed course. */
export function courseFrontier<T extends FrontierPoint>(points:readonly T[]){
  const required=points.filter(point=>!point.optional);
  const unfinished=required.filter(point=>!point.complete);
  const current=unfinished.find(point=>!point.wait);
  const waiting=unfinished.flatMap(point=>point.wait?[{id:point.id,reason:point.wait}]:[]);
  const complete=required.length>0 && !unfinished.length;
  const state:CourseStatus["state"]=!points.length?"empty":!required.length?"elective":complete?"complete":
    current?"open":waiting.some(item=>item.reason==="issue" || item.reason==="review")?"waiting":"blocked";
  const started=required.some(point=>point.complete || point.inProgress);
  return {state,current,waiting,started,complete,requiredCount:required.length,completedCount:required.length-unfinished.length};
}

/** Send only the scope and the reasons. Never a second set of action targets. */
export function courseStatus(frontier:ReturnType<typeof courseFrontier>):CourseStatus{
  const {state,started,requiredCount,completedCount}=frontier;
  return {state,started,requiredCount,completedCount,
    reasons:state==="waiting" || state==="blocked"?[...new Set(frontier.waiting.map(item=>item.reason))]:[]};
}

type PointOperations={complete:boolean;optional:boolean;microDue:boolean;microIssue?:"unknown"|"unavailable";
  readingDue:boolean;pending:boolean;review:boolean;unverified?:boolean;missingTasks:readonly string[]};
type PracticeActions=readonly {assignmentId:string;eligibility:{canStart:boolean;unverifiedIssue?:boolean}}[];

/** Select from real, authorized actions before selecting the teaching frontier. */
export function pointAction(point:PointOperations,blocked:boolean,tasks:PracticeActions){
  const taskId=!blocked && !point.complete && !point.optional ? nextRequiredTask(point,tasks) : undefined;
  const wait=blocked?"prerequisite" as const:operationWait(point,tasks,taskId);
  return {taskId,wait};
}
function operationWait(point:PointOperations,tasks:PracticeActions,taskId?:string):CourseWait|undefined{
  if(point.complete || point.optional)return;
  if(point.readingDue)return;
  if(point.microIssue)return point.microIssue==="unknown"?"unverified":"unavailable";
  if(point.microDue || taskId)return;
  if(tasks.some(t=>t.eligibility.unverifiedIssue && point.missingTasks.includes(t.assignmentId)))return "unverifiedIssue";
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
