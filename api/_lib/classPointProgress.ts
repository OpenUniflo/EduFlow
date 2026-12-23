import {courseFrontier,operationWait,type CourseWait} from "../../src/shared/learning/courseFrontier.js";
import { teachingGaps } from "../../src/shared/learning/teachingPrerequisites.js";
import { positionProgress, pointProgress, type Requirement, type VerifiedFact } from "../../src/features/learning/state/pointProgress.js";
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
  const readyTasks=new Map<string,string>();
  const waits=new Map<string,CourseWait>();
  const selected=deliveriesForEdition(rows,grant.revision,currentRevision);
  const learned=new Set<string>();
  const learning=new Set<string>();
  const optional=new Set<string>();
  const pending=new Set<string>();
  const awaitingReview=new Set<string>();
  const references:string[]=[];
  const baseMastered:string[]=[],microDue:string[]=[],practiceDue:string[]=[],returned:string[]=[];
  const times=new Map<string,PointTimes>();
  const accepted = new Map<string,Set<string>>();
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
    // A repeated placement cannot count twice or weaken a stricter criterion.
    const taskById = new Map<string,typeof tasks[number]>();
    for (const task of tasks) {
      const prior = taskById.get(task.id);
      if (!prior || (task.required && (!prior.required || task.completionCriterion==="accepted"))) taskById.set(task.id,task);
    }
    const issued = [...taskById.values()].map(task => {
      const delivery = selected.get(task.id);
      const row = delivery?.revision === grant.revision ? delivery : undefined;
      const receipt = row?.latest;
      const reviewed = !!receipt?.reviewed_at && Number.isFinite(Date.parse(receipt.reviewed_at));
      if (receipt?.status === "accepted" && !receipt.withdrawn_at && reviewed) {
        const passes = accepted.get(pointId) ?? new Set<string>();
        passes.add(task.id);
        accepted.set(pointId,passes);
      }
      return { row, id:task.id, practiceOnly:!!task.practiceOnly, required:!!task.required,
        pending:!row, status:receipt?.status, withdrawn:!!receipt?.withdrawn_at,
        criterion:task.completionCriterion ?? "submitted" as const };
    });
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
    for(const {id:stepId,required,criterion,row} of issued) {
      if (!required) continue;
      const requirement:Requirement={
        pointId,stepId:"task:"+stepId,release:grant.id,revision:String(grant.revision),
        contentVersion:row?.id ?? "pending",ruleVersion:criterion,criterion,
        required:true,availability:row?"open":"pending",
      };
      additions.push(requirement);
      if(row?.latest) facts.push({...requirement,userId:actor,receipt:{
        status:row.latest.status,acceptedAt:row.latest.reviewed_at ? Date.parse(row.latest.reviewed_at) : undefined,
        submittedAt:Date.parse(row.latest.created_at),withdrawn:!!row.latest.withdrawn_at,
      }});
    }
    const progress=pointProgress({pointId,userId:actor,original,facts,
      course:{release:grant.id,grantedAt:Date.parse(grant.publishedAt),additions}});
    const result=progress.course!;
    const baseCompletedAt=progress.base.completedAt;
    const missing = new Map(result.pending.map(item=>[item.stepId,item.reason]));
    const requiredPaths = paths.filter(path=>path.required);
    const position = positionProgress({
      legacyKnowledge:shared || (tasks.length>0 && tasks.every(t=>!t.required && !t.practiceOnly)),
      knowledge:acquired.has(pointId) ? mastered.has(pointId) ? "mastered" : "learned" : undefined,
      tasks:issued.map(task=>{
        const gap = missing.get("task:"+task.id);
        return gap==="missing" ? {...task,status:undefined} : task;
      }),
      micro:paths.length ? {
        required:requiredPaths.length>0, started:paths.some(path=>path.started),
        complete:requiredPaths.length>0 && requiredPaths.every(path=>result.satisfied.some(s=>s.stepId==="micro:"+path.id)),
        originalComplete:original.length ? baseCompletedAt!==undefined : acquired.has(pointId),
      } : undefined,
      reading:reading ? {complete:result.satisfied.some(item=>item.stepId==="reading")} : undefined,
    });
    if (baseCompletedAt!==undefined) times.set(pointId,{baseCompletedAt});
    if (position.complete) {
      learned.add(pointId);
      if (!position.legacy && result.completedAt!==undefined)
        times.set(pointId,{baseCompletedAt,completedAt:result.completedAt,recognizedAt:result.recognizedAt});
    }
    const available=position.missingTasks.find(id=>{
      const item=issued.find(t=>t.id===id);
      return !!item && !item.pending && (item.withdrawn || item.status!=="submitted") &&
        (snapshot.teaching?.assignmentDependencies??[]).filter(d=>d.targetAssignmentId===id && d.strength==="hard").every(d=>{
          const row=selected.get(d.sourceAssignmentId);
          return row?.revision===grant.revision && row.latest?.status==="accepted" && !row.latest.withdrawn_at;
        });
    });
    if(available && !position.microDue && !position.readingDue)readyTasks.set(pointId,available);
    const wait=operationWait(position,id=>id===available);
    if(position.microDue && !requiredPaths.some(p=>p.available && p.completedAt===undefined) && !position.readingDue)
      waits.set(pointId,"unavailable");
    else if(wait)waits.set(pointId,wait);
    if (position.pending) pending.add(pointId);
    if (position.returned) returned.push(pointId);
    if (shared && position.originalComplete) {
      if (position.microDue && result.pending.some(s=>s.release===grant.id && s.stepId.startsWith("micro:"))) microDue.push(pointId);
      if (position.practiceDue && result.pending.some(s=>s.reason==="missing" && s.stepId.startsWith("task:"))) practiceDue.push(pointId);
    }
    if (position.review) awaitingReview.add(pointId);
    if (position.inProgress || (!position.complete && result.state==="learning")) learning.add(pointId);
    if (position.optional) optional.add(pointId);
  }
  const {blocked}=teachingGaps(snapshot.relations??[],{
    completed:learned,mastered,accepted,external:grant.externalBlocks,
  });
  for (const id of blocked) {
    waits.set(id,"prerequisite");
    learned.delete(id);
    const baseCompletedAt=times.get(id)?.baseCompletedAt;
    if (baseCompletedAt===undefined) times.delete(id);
    else times.set(id,{baseCompletedAt});
  }
  const nextPointId=courseFrontier([...points.keys()].map(id=>({
    id,complete:learned.has(id),optional:optional.has(id),wait:waits.get(id),
  }))).current?.id;
  const nextTaskId=nextPointId && readyTasks.get(nextPointId);
  return {...(nextPointId?{nextPointId}:{}),...(nextTaskId?{nextTaskId}:{}),...(waits.size?{waits:Object.fromEntries(waits)}:{}),...(microDue.length?{microDue}:{}),...(baseMastered.length?{baseMastered}:{}),...(practiceDue.length?{practiceDue}:{}),
    ...(returned.length?{returned}:{}),...(times.size?{times:Object.fromEntries(times)}:{}),...(blocked.size?{blocked:[...blocked]}:{}),references,learned:[...learned],learning:[...learning],optional:[...optional],pending:[...pending],awaitingReview:[...awaitingReview]};
}
