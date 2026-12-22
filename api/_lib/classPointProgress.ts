import { pointProgress, type Requirement, type VerifiedFact } from "../../src/features/learning/state/pointProgress.js";
import type { ClassCourseMap } from "../../src/features/course/classroom/courseMap.js";
import type { PracticeReceipt } from "../../src/features/course/classroom/model.js";
import type { CourseAccess, PointTimes } from "../../src/features/course/classroom/courseRelease.js";
import { deliveriesForEdition } from "../../src/shared/learning/deliveryVersion.js";

export type PointDelivery = {
  id:string; taskId:string; revision:number; publishedAt:string; roundNumber?:number;
  latest?: Pick<PracticeReceipt,"status"|"created_at"|"withdrawn_at"|"reviewed_at"> | null;
};

/** Apply course requirements without altering acquired shared knowledge.
 * Legacy knowledge records remain the base gate for referenced learning points.
 * Never send unissued task identifiers or requirements to the learner. */
export function classPointProgress(
  actor:string, grant:CourseAccess, snapshot:ClassCourseMap, rows:readonly PointDelivery[],
  currentRevision:number, acquired:ReadonlySet<string>, mastered:ReadonlySet<string>=new Set(),
) {
  const selected=deliveriesForEdition(rows,grant.revision,currentRevision);
  const learned=new Set(acquired);
  const learning=new Set<string>();
  const optional=new Set<string>();
  const pending=new Set<string>();
  const awaitingReview=new Set<string>();
  const references:string[]=[];
  const baseMastered:string[]=[],microDue:string[]=[],practiceDue:string[]=[],returned:string[]=[];
  const times=new Map<string,PointTimes>();
  const points=new Map<string,typeof snapshot.chapters[number]["nodes"]>();
  for (const chapter of snapshot.chapters) for(const node of chapter.nodes) {
    const group=points.get(node.id)??[];
    group.push(node);
    points.set(node.id,group);
  }
  for(const [pointId,nodes] of points) {
    const tasks=nodes.flatMap(node=>node.tasks);
    const reading=nodes.some(node=>node.readingRequired);
    const shared=nodes.some(node=>node.revisionId);
    if(shared) references.push(pointId);
    if(shared && mastered.has(pointId) && acquired.has(pointId)) baseMastered.push(pointId);
    const paths=grant.micro?.filter(path=>path.pointId===pointId &&
      (path.sourceCourseId ? path.sourceCourseId===grant.courseId : shared))??[];
    const hasRequiredTask=tasks.some(task=>task.required);
    const practiceOnly=tasks.length>0 && tasks.every(task=>task.practiceOnly);
    if (!reading && !shared && !tasks.length && !paths.length) {
      learned.delete(pointId);
      optional.add(pointId);
      continue;
    }
    if (!paths.length && !reading && !practiceOnly && !hasRequiredTask) continue;
    learned.delete(pointId);
    const additions:Requirement[]=[];
    const facts:VerifiedFact[]=[];
    const original:Requirement[]=[];
    for(const path of paths){
      const step:Requirement={pointId,stepId:"micro:"+path.id,release:path.sourceCourseId ? grant.id : null,revision:String(path.revision),
        contentVersion:String(path.revision),ruleVersion:"issued-learn",criterion:"step",
        required:path.required,availability:path.available || path.completedAt!==undefined ? "open" : "closed"};
      if(path.started || path.completedAt!==undefined) facts.push({...step,userId:actor,completedAt:path.completedAt});
      (path.sourceCourseId ? additions : original).push(step);
    }
    if(reading) {
      const step:Requirement={pointId,stepId:"reading",release:grant.id,revision:String(grant.revision),
        contentVersion:String(grant.revision),ruleVersion:"reading-v1",criterion:"step",required:true,availability:"open"};
      additions.push(step);
      const completedAt=grant.readings?.[pointId];
      if(completedAt!==undefined) facts.push({...step,userId:actor,completedAt});
    }
    const required=new Set(tasks.filter(task=>task.required).map(task=>task.id));
    for(const stepId of required) {
      const delivery=selected.get(stepId);
      const row=delivery?.revision===grant.revision ? delivery : undefined;
      const criterion=tasks.some(t=>t.id===stepId && t.required && t.completionCriterion==="accepted") ? "accepted" : "submitted";
      const requirement:Requirement={
        pointId,stepId:"task:"+stepId,release:grant.id,revision:String(grant.revision),
        contentVersion:row?.id ?? "pending",ruleVersion:criterion,criterion,
        required:true,availability:row?"open":"pending",
      };
      additions.push(requirement);
      if(!row) pending.add(pointId);
      else if(row.latest) facts.push({...requirement,userId:actor,receipt:{
        status:row.latest.status,acceptedAt:row.latest.reviewed_at ? Date.parse(row.latest.reviewed_at) : undefined,
        submittedAt:Date.parse(row.latest.created_at),withdrawn:!!row.latest.withdrawn_at,
      }});
    }
    const progress=pointProgress({pointId,userId:actor,original,facts,
      course:{release:grant.id,grantedAt:Date.parse(grant.publishedAt),additions}});
    const result=progress.course!;
    const legacyBase=shared && !practiceOnly && !original.length && !paths.some(path=>path.sourceCourseId && path.required);
    const baseCompletedAt=progress.base.completedAt;
    if(baseCompletedAt!==undefined) times.set(pointId,{baseCompletedAt});
    if(result.state==="completed" && (!legacyBase || acquired.has(pointId))) {
      learned.add(pointId);
      // Legacy status has no reliable completion date. Do not substitute a later task date.
      if(!legacyBase) times.set(pointId,{baseCompletedAt,completedAt:result.completedAt,recognizedAt:result.recognizedAt});
    }
    else if(legacyBase && (acquired.has(pointId) || result.state==="completed")) learning.add(pointId);
    if(result.pending.some(step=>step.reason==="returned")) returned.push(pointId);
    if(shared && (original.length ? baseCompletedAt!==undefined : acquired.has(pointId))) {
      const missing=result.pending.filter(step=>step.release===grant.id && step.reason==="missing");
      if(missing.some(step=>step.stepId.startsWith("micro:"))) microDue.push(pointId);
      if(missing.some(step=>step.stepId.startsWith("task:"))) practiceDue.push(pointId);
    }
    if(result.pending.some(step=>step.reason==="review")) awaitingReview.add(pointId);
    if(result.state==="learning") learning.add(pointId);
    if(result.state==="optional") optional.add(pointId);
  }
  // Course requirements may still be pending after independent map study.
  // Propagate missing mandatory inputs to learning only along prerequisite edges.
  const blocked=new Set(grant.externalBlocks??[]);
  const successors=new Map<string,string[]>();
  for(const edge of snapshot.relations??[]) {
    if(edge.strength==="soft")continue;
    const list=successors.get(edge.source)??[];
    list.push(edge.target);
    successors.set(edge.source,list);
    if(edge.strength!=="hard" || !learned.has(edge.source))blocked.add(edge.target);
  }
  for(const id of blocked){
    learned.delete(id);
    const baseCompletedAt=times.get(id)?.baseCompletedAt;
    if(baseCompletedAt===undefined) times.delete(id);
    else times.set(id,{baseCompletedAt});
    for(const next of successors.get(id)??[])blocked.add(next);
  }
  return {...(microDue.length?{microDue}:{}),...(baseMastered.length?{baseMastered}:{}),...(practiceDue.length?{practiceDue}:{}),
    ...(returned.length?{returned}:{}),...(times.size?{times:Object.fromEntries(times)}:{}),...(blocked.size?{blocked:[...blocked]}:{}),references,learned:[...learned],learning:[...learning],optional:[...optional],pending:[...pending],awaitingReview:[...awaitingReview]};
}
