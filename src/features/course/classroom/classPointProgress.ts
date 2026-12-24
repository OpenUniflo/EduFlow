import {issuedEligibility,issuedPracticeRules} from "./issuedPractice.js";
import { DEFAULT_PRACTICE_CRITERION } from "../../../shared/learning/assignmentCompletion.js";
import {courseFrontier,nextRequiredTask,operationWait,type CourseWait} from "../../../shared/learning/courseFrontier.js";
import { teachingGaps } from "../../../shared/learning/teachingPrerequisites.js";
import { evaluateCoursePoint } from "../../learning/state/pointProgress.js";
import type { ClassCourseMap } from "./courseMap.js";
import type { PracticeReceipt } from "./model.js";
import type { CourseAccess, PointTimes } from "./courseRelease.js";
import { deliveriesForEdition } from "../../../shared/learning/deliveryVersion.js";

export type PointDelivery = {
  id:string; taskId:string; revision:number; publishedAt:string; roundNumber?:number; started?:boolean;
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
  const resolveActions:((blocked:ReadonlySet<string>)=>void)[]=[];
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
  const targets=new Map<string,Set<string>>();
  const check=issuedPracticeRules(snapshot,grant,acquired);
  const dependencies=snapshot.teaching?.assignmentDependencies??[];
  const points=new Map<string,typeof snapshot.chapters[number]["nodes"]>();
  for (const chapter of snapshot.chapters) for(const node of chapter.nodes) {
    const group=points.get(node.id)??[];
    group.push(node);
    points.set(node.id,group);
    for(const task of node.tasks){
      const ids=targets.get(task.id)??new Set<string>();
      ids.add(node.id);
      targets.set(task.id,ids);
    }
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
        pending:!row, started:row?.started,deliveryId:row?.id,
        status:receipt?.status==="accepted" && task.completionCriterion==="accepted" && !reviewed ? undefined : receipt?.status,
        submittedAt:receipt?.created_at?Date.parse(receipt.created_at):undefined,
        acceptedAt:receipt?.reviewed_at?Date.parse(receipt.reviewed_at):undefined,withdrawn:!!receipt?.withdrawn_at,
        criterion:task.completionCriterion ?? DEFAULT_PRACTICE_CRITERION };
    });
    const requiredPaths=paths.filter(path=>path.required);
    const completedAt=grant.readings?.[pointId];
    const position=evaluateCoursePoint({
      pointId,actor,release:grant.id,revision:String(grant.revision),grantedAt:Date.parse(grant.publishedAt),
      legacyKnowledge:shared || (tasks.length>0 && tasks.every(t=>!t.required && !t.practiceOnly)),
      knowledge:acquired.has(pointId) ? mastered.has(pointId) ? "mastered" : "learned" : undefined,
      tasks:issued,paths,reading:reading?{complete:completedAt!==undefined,completedAt}:undefined,
    });
    if(position.times)times.set(pointId,position.times);
    if(position.complete)learned.add(pointId);
    resolveActions.push(blocked=>{
      if(blocked.has(pointId))return;
      const available=nextRequiredTask(position,issued.map(item=>{
        const ids=[...(targets.get(item.id)??[])];
        const gate=check(ids,blocked,item.practiceOnly?item.id:undefined);
        const prerequisites=dependencies.filter(d=>d.targetAssignmentId===item.id && d.strength==="hard");
        return {assignmentId:item.id,eligibility:issuedEligibility(gate,{
          published:!item.pending,status:item.withdrawn ? undefined : item.status,
          hardDependencyStatuses:prerequisites.map(d=>{
            const latest=selected.get(d.sourceAssignmentId)?.latest;
            return latest?.withdrawn_at ? undefined : latest?.status;
          }),
        })};
      }));
      if(available)readyTasks.set(pointId,available);
      const wait=operationWait(position,id=>id===available);
      if(position.microDue && !requiredPaths.some(p=>p.available && p.completedAt===undefined) && !position.readingDue)
        waits.set(pointId,"unavailable");
      else if(wait)waits.set(pointId,wait);
    });
    if (position.pending) pending.add(pointId);
    if (position.returned) returned.push(pointId);
    if (shared && position.originalComplete) {
      if (position.microDue) microDue.push(pointId);
      if (position.practiceDue) practiceDue.push(pointId);
    }
    if (position.review) awaitingReview.add(pointId);
    if (position.inProgress) learning.add(pointId);
    if (position.optional) optional.add(pointId);
  }
  const {blocked}=teachingGaps(snapshot.relations??[],{
    completed:learned,mastered,accepted,external:grant.externalBlocks,
  });
  for (const resolve of resolveActions)resolve(blocked);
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
