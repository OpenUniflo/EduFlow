import {satisfiesTeachingPrerequisite, teachingGaps, type TeachingEdge} from "../../../shared/learning/teachingPrerequisites.js";
import {meetsAssignmentRequirement,satisfiesReceipt,practiceCriterion,practiceStatus,type CompletionRule} from "../../../shared/learning/assignmentCompletion.js";
export {satisfiesReceipt};
import type { UserKnowledgeStatus } from "./learningState";

/** Only the server resolves these identities, active attempts and verified time windows.
 * A null release is the shared original. Additions use the issued position/round scope. */
type Identity = {
  pointId: string;
  release: string | null;
  stepId: string;
  revision: string;
  contentVersion: string;
  ruleVersion: string;
};
export type Requirement = Identity & {
  required: boolean;
  availability: "closed" | "pending" | "open" | "unverified";
  criterion: "step" | "submitted" | "accepted";
  minimumMs?: number;
  // Explicit, verified source revisions for unchanged steps of this very identity.
  compatible?: readonly string[];
};
export type VerifiedFact = Identity & {
  userId: string;
  completedAt?: number;
  /** A verified historical status with no timestamp. Never waives a time minimum. */
  completedWithoutTime?: boolean;
  windows?: readonly (readonly [number, number])[];
  receipt?: { status: "submitted" | "accepted" | "needs_revision"; submittedAt?: number; acceptedAt?: number; withdrawn?: boolean };
};

function validTime(n: number | undefined): n is number {
  return n !== undefined && Number.isSafeInteger(n) && n >= 0;
}

function duration(facts: VerifiedFact[], minimum: number) {
  const intervals = facts.flatMap(f => f.windows ?? []).filter(([a,b]) => validTime(a) && validTime(b) && a < b);
  let end = 0, elapsed = 0;
  let reached = minimum === 0 ? 0 : undefined;
  for (const [start, stop] of intervals.sort(([a],[b]) => a-b)) {
    const from = Math.max(end, start);
    if (stop <= from) continue;
    elapsed += stop-from;
    end = stop;
    if (reached === undefined && elapsed >= minimum) reached = stop - (elapsed-minimum);
  }
  return {elapsed, reached};
}

function evaluate(item: Requirement, facts: VerifiedFact[]) {
  const matches = facts.filter(f => f.stepId === item.stepId && f.release === item.release
    && f.contentVersion === item.contentVersion && f.ruleVersion === item.ruleVersion
    && (f.revision === item.revision || item.compatible?.includes(f.revision)));
  const {elapsed, reached} = duration(matches, item.minimumMs ?? 0);
  const times = matches.map(f => {
    if (item.criterion === "step") return f.completedAt;
    const r = f.receipt;
    if (!r || !satisfiesReceipt(r.status, !!r.withdrawn, item.criterion)) return;
    return item.criterion === "submitted" ? r.submittedAt : r.acceptedAt;
  }).filter(validTime);
  const satisfied=times.length>0 || matches.some(f=>item.criterion==="step"
    ? f.completedWithoutTime
    : f.receipt && satisfiesReceipt(f.receipt.status,!!f.receipt.withdrawn,item.criterion));
  const reason = item.availability !== "open" ? item.availability
    : !satisfied ? matches.some(f=>f.receipt && !f.receipt.withdrawn && f.receipt.status==="needs_revision") ? "returned"
      : item.criterion === "accepted" && matches.some(f=>f.receipt && !f.receipt.withdrawn && f.receipt.status==="submitted") ? "review"
      : "missing"
    : reached === undefined ? "duration" : undefined;
  return {stepId:item.stepId, release:item.release, elapsed, reason, participated:matches.some(f=>!f.receipt?.withdrawn),
    completedAt:reason === undefined && times.length ? Math.max(Math.min(...times), reached!) : undefined};
}

/** Pure projection. Completion and course recognition never write mastery. */
export function pointProgress(input: {
  userId:string; pointId:string; knowledge?:UserKnowledgeStatus;
  facts: readonly VerifiedFact[]; original:readonly Requirement[];
  course?: { release:string; additions:readonly Requirement[]; grantedAt?:number; started?:boolean };
}) {
  const facts = input.facts.filter(f => f.userId === input.userId && f.pointId === input.pointId);
  function requirements(items: readonly Requirement[], release:string|null) {
    const seen = new Set<string>();
    return items.flatMap(item => {
      if (item.release !== release || item.pointId !== input.pointId || seen.has(item.stepId)
        || !item.stepId || !item.contentVersion || !item.ruleVersion || !item.revision || !validTime(item.minimumMs ?? 0))
        throw new Error("Invalid learning point requirement");
      seen.add(item.stepId);
      return item.required ? [evaluate(item, facts)] : [];
    });
  }
  const mastered = input.knowledge === "mastered";
  function summarize(items: ReturnType<typeof requirements>,started=false) {
    const missing = items.filter(i=>i.reason);
    const completedAt = items.length && !missing.length && items.every(i=>validTime(i.completedAt)) ? Math.max(...items.map(i=>i.completedAt!)) : undefined;
    const summary = positionProgress({
      total:items.length, missing:missing.length>0, mastered,
      participated:started || items.some(i=>i.participated) || (!!input.knowledge && input.knowledge !== "explore"),
    });
    const visible = items.filter(i=>i.reason !== "closed");
    return {...summary, mastered, completedAt, total:visible.length, satisfied:visible.filter(i=>!i.reason),
      pending:visible.filter(i=>i.reason), blocked:visible.length !== items.length,
      next:visible.find(i=>i.reason && i.reason !== "pending" && i.reason !== "review")};
  }
  const original = requirements(input.original,null);
  const base = summarize(original);
  const grant = input.course;
  if (!grant) return {base};
  if (!grant.release || (grant.grantedAt!==undefined && !validTime(grant.grantedAt))) throw new Error("Invalid course grant");
  const scoped = summarize([...original,...requirements(grant.additions,grant.release)],grant.started);
  return {base, course:{...scoped, recognizedAt: scoped.completedAt === undefined || grant.grantedAt===undefined ? undefined
    : Math.max(grant.grantedAt,scoped.completedAt)}};
}

/** State and completion time use the same set of satisfied requirements. */
function positionProgress(input: {total:number; missing:boolean; participated:boolean; mastered:boolean}) {
  const optional = input.total === 0;
  const complete = !optional && !input.missing;
  const inProgress = !optional && !complete && input.participated;
  const state = optional ? "optional" : complete ? input.mastered ? "mastered" : "completed"
    : inProgress ? "learning" : "not_started";
  return { complete, optional, inProgress, state };
}

export type PathFact={
  id:string; revision?:number; sourceCourseId?:string; required:boolean;
  available?:boolean; started?:boolean; completedAt?:number; complete?:boolean;
};
type TaskFact={
  id:string; required:boolean; practiceOnly:boolean; criterion?:"accepted"|"submitted";
  status?:string; pending?:boolean; withdrawn?:boolean; unverified?:boolean;
  deliveryId?:string; submittedAt?:number; acceptedAt?:number; started?:boolean;
};

/** The adapters resolve identity and active receipts. Both feed this same
 * requirement set. Older summaries can prove a status without proving a time. */
export function evaluateCoursePoint(input:{
  actor:string;pointId:string;release:string;revision:string;grantedAt?:number;
  knowledge?:string;legacyKnowledge:boolean;paths:readonly PathFact[];aggregateOnly?:boolean;
  reading?:{complete:boolean;completedAt?:number};tasks:readonly TaskFact[];
}) {
  const {actor,pointId,release,revision,knowledge,paths,reading}=input;
  const original:Requirement[]=[], additions:Requirement[]=[], facts:VerifiedFact[]=[];
  const practiceOnly=input.tasks.length>0 && input.tasks.every(task=>task.practiceOnly);
  const legacy=input.legacyKnowledge && !paths.length && !reading && !practiceOnly;
  const acquired=satisfiesTeachingPrerequisite(knowledge);
  if(legacy){
    const step:Requirement={pointId,stepId:"legacy-knowledge",release:null,revision,contentVersion:revision,
      ruleVersion:"legacy",criterion:"step",required:true,availability:"open"};
    original.push(step);
    if(acquired)facts.push({...step,userId:actor,completedWithoutTime:true});
  }
  for(const path of paths) {
    const step:Requirement={pointId,stepId:"micro:"+path.id,release:path.sourceCourseId?release:null,
      revision:String(path.revision??revision),contentVersion:String(path.revision??revision),
      ruleVersion:"issued-learn",criterion:"step",required:path.required,
      availability:path.available===false && !path.complete && path.completedAt===undefined?"closed":"open"};
    (path.sourceCourseId?additions:original).push(step);
    if(path.started || path.complete || validTime(path.completedAt))facts.push({...step,userId:actor,
      completedAt:path.complete===false ? undefined : path.completedAt,
      completedWithoutTime:path.complete===true && !validTime(path.completedAt)});
  }
  if(reading) {
    const step:Requirement={pointId,stepId:"reading",release,revision,contentVersion:revision,
      ruleVersion:"reading-v1",criterion:"step",required:true,availability:"open"};
    additions.push(step);
    if(reading.complete)facts.push({...step,userId:actor,completedAt:reading.completedAt,completedWithoutTime:!validTime(reading.completedAt)});
  }
  for(const task of input.tasks){
    // Older records may prove completion but never a named acceptance.
    const historical=!task.criterion && task.status==="completed" &&
      !task.withdrawn && meetsAssignmentRequirement(task.status,task.criterion);
    const criterion=historical?"step":task.criterion??"accepted";
    const step:Requirement={pointId,stepId:"task:"+task.id,release,revision,
      contentVersion:task.deliveryId??task.id,ruleVersion:criterion,criterion,
      required:task.required,availability:task.pending?"pending":task.unverified?"unverified":"open"};
    additions.push(step);
    const status=task.status;
    if(historical)facts.push({...step,userId:actor,completedWithoutTime:true});
    else if(status==="submitted" || status==="accepted" || status==="needs_revision"){
      facts.push({...step,userId:actor,receipt:{status,withdrawn:task.withdrawn,
        submittedAt:task.submittedAt,acceptedAt:task.acceptedAt}});
    }else if(task.started || (status && !["not_started","not-started"].includes(status)))
      facts.push({...step,userId:actor});
  }
  const progress=pointProgress({pointId,userId:actor,original,facts,
    knowledge:!practiceOnly && (knowledge==="learning" || knowledge==="learned" ||
      knowledge==="practicing" || knowledge==="mastered") ? knowledge : undefined,
    course:{release,grantedAt:input.grantedAt,additions,
      started:paths.some(p=>!p.required && (p.started || p.complete || validTime(p.completedAt)))}});
  const result=progress.course!;
  const taskGaps=result.pending.filter(step=>step.stepId.startsWith("task:"));
  const missingTasks=taskGaps.filter(step=>step.reason!=="pending").map(step=>step.stepId.slice(5));
  const originalComplete=original.length && !input.aggregateOnly ? progress.base.complete : acquired;
  const baseCompletedAt=progress.base.completedAt;
  const times=result.completedAt!==undefined
    ? {baseCompletedAt,completedAt:result.completedAt,recognizedAt:result.recognizedAt}
    : baseCompletedAt!==undefined ? {baseCompletedAt} : undefined;
  const {complete,optional,inProgress,state}=result;
  return {complete,optional,inProgress,state,legacy,times,originalComplete,missingTasks,
    unverified:taskGaps.some(step=>step.reason==="unverified"),
    pending:taskGaps.some(step=>step.reason==="pending"),
    returned:taskGaps.some(step=>step.reason==="returned"),
    review:taskGaps.some(step=>step.reason==="review"),
    microDue:result.blocked || result.pending.some(step=>step.stepId.startsWith("micro:")),
    readingDue:result.pending.some(step=>step.stepId==="reading"),
    practiceDue:originalComplete && missingTasks.length>0};
}

export function positionReadings(map:{chapters:{nodes:{id:string;readingRequired?:boolean}[]}[]}|null|undefined,
  revision:string,verified?:{revision:string;points:Record<string,string>}) {
  const readings=new Map<string,boolean>();
  for(const chapter of map?.chapters??[])for(const node of chapter.nodes)if(node.readingRequired)
    readings.set(node.id,verified?.revision===revision && Object.prototype.hasOwnProperty.call(verified.points,node.id));
  return readings;
}

/** An assignment has a single state but may be required at only some
 * placements. Assessment coverage never substitutes for a practice placement. */
export function coursePositions(input: {
  actor?:string;release?:string;revision?:string;grantedAt?:number;
  taskFacts?:Readonly<Record<string,{submittedAt?:string;acceptedAt?:string;completion?:CompletionRule;revision?:string}>>;
  readingDates?:Readonly<Record<string,string>>;
  readings?: ReadonlyMap<string,boolean>;
  ids: readonly string[];
  knowledge: ReadonlyMap<string,string>;
  assignments: readonly { id:string; pointPlacement?:{nodeId:string;required:boolean};
    completionCriterion?:"submitted"|"accepted" }[];
  statuses: ReadonlyMap<string,string>;
  coverages: readonly { nodeId:string; assignmentId:string; required?:boolean }[];
  micro: ReadonlyMap<string,{required?:boolean;pendingRequired?:boolean;started?:boolean;facts?:readonly PathFact[];
    issue?:"unknown"|"unavailable";courseRevision?:string}>;
  edges: readonly TeachingEdge[];
}) {
  const tasks = new Map<string,TaskFact[]>();
  const accepted = new Map<string,Set<string>>();
  const byId = new Map(input.assignments.map(a=>[a.id,a]));
  function add(id:string, taskId:string, required:boolean, practiceOnly:boolean) {
    const task = byId.get(taskId);
    if (!task) return;
    const dates=input.taskFacts?.[taskId];
    const status=practiceStatus({...dates,status:input.statuses.get(taskId)},input.revision,task.completionCriterion);
    const entries = tasks.get(id) ?? [];
    const prior=entries.find(entry=>entry.id===taskId);
    if(prior){prior.required ||= required;return;}
    entries.push({id:taskId,status,required,practiceOnly,criterion:practiceCriterion(task.completionCriterion,{...dates,status}),
      unverified:status==="unverified",
      submittedAt:dates?.submittedAt?Date.parse(dates.submittedAt):undefined,
      acceptedAt:dates?.acceptedAt?Date.parse(dates.acceptedAt):undefined});
    tasks.set(id,entries);
    if (status === "accepted") {
      const passes = accepted.get(id) ?? new Set<string>();
      passes.add(taskId);
      accepted.set(id,passes);
    }
  }
  for (const task of input.assignments) {
    const point = task.pointPlacement;
    if (point) add(point.nodeId,task.id,point.required,true);
  }
  for (const link of input.coverages) {
    if (!byId.get(link.assignmentId)?.pointPlacement) add(link.nodeId,link.assignmentId,!!link.required,false);
  }
  const completed = new Set<string>();
  const mastered = new Set<string>();
  const positions = new Map(input.ids.map(id => {
    const knowledge = input.knowledge.get(id);
    if (knowledge === "mastered") mastered.add(id);
    const path = input.micro.get(id);
    const result=evaluateCoursePoint({
      actor:input.actor??"",pointId:id,release:input.release||"course",revision:input.revision||"legacy",
      grantedAt:input.grantedAt,
      reading:input.readings?.has(id)?{complete:!!input.readings.get(id),
        completedAt:input.readingDates?.[id]?Date.parse(input.readingDates[id]):undefined}:undefined,
      knowledge,legacyKnowledge:true,tasks:tasks.get(id)??[],
      aggregateOnly:!path?.facts,
      paths:path?.facts??(path?[{id,required:path.required!==false,started:path.started,
        complete:path.pendingRequired===false || (path.pendingRequired===undefined && satisfiesTeachingPrerequisite(knowledge))}]:[]),
    });
    const microIssue=path?.courseRevision && input.revision && path.courseRevision!==input.revision
      ? "unknown" as const : path?.issue;
    if (result.complete && !microIssue) completed.add(id);
    return [id,microIssue ? {...result,microIssue,complete:false,optional:false,microDue:true,times:undefined}:{...result,microIssue}] as const;
  }));
  // External graph edges do not create a hidden requirement. The server
  // passes only explicitly authorized external prerequisites when applicable.
  const edges = input.edges.filter(edge => positions.has(edge.source) && positions.has(edge.target));
  const {blocked,sources} = teachingGaps(edges, {completed,mastered,accepted});
  for (const id of blocked) completed.delete(id);
  const accessible = new Set(input.ids.filter(id=>!blocked.has(id)));
  return {positions, completed, blocked, accessible, sources};
}
