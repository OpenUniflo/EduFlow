import { pointProgress, type Requirement, type VerifiedFact } from "../../src/features/learning/state/pointProgress.js";
import type { ClassCourseMap } from "../../src/features/course/classroom/courseMap.js";
import type { PracticeReceipt } from "../../src/features/course/classroom/model.js";
import type { CourseAccess } from "../../src/features/course/classroom/courseRelease.js";
import { deliveriesForEdition } from "../../src/shared/learning/deliveryVersion.js";

export type PointDelivery = {
  id:string; taskId:string; revision:number; publishedAt:string; roundNumber?:number;
  latest?: Pick<PracticeReceipt,"status"|"created_at"|"withdrawn_at"> | null;
};

/** Apply course requirements without altering acquired shared knowledge.
 * Legacy knowledge records remain the base gate for referenced learning points.
 * Never send unissued task identifiers or requirements to the learner. */
export function classPointProgress(
  actor:string, grant:CourseAccess, snapshot:ClassCourseMap, rows:readonly PointDelivery[],
  currentRevision:number, acquired:ReadonlySet<string>,
) {
  const selected=deliveriesForEdition(rows,grant.revision,currentRevision);
  const learned=new Set(acquired);
  const learning=new Set<string>();
  const optional=new Set<string>();
  const pending=new Set<string>();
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
    const hasRequiredTask=tasks.some(task=>task.required);
    const practiceOnly=tasks.length>0 && tasks.every(task=>task.practiceOnly);
    if (!reading && !shared && !tasks.length) {
      learned.delete(pointId);
      optional.add(pointId);
      continue;
    }
    if (!reading && !practiceOnly && !(shared && hasRequiredTask)) continue;
    learned.delete(pointId);
    const additions:Requirement[]=[];
    const facts:VerifiedFact[]=[];
    if(reading) {
      const step:Requirement={pointId,stepId:"reading",release:grant.id,revision:String(grant.revision),
        contentVersion:String(grant.revision),ruleVersion:"reading-v1",criterion:"step",required:true,availability:"open"};
      additions.push(step);
      const completedAt=grant.readings?.[pointId];
      if(completedAt!==undefined) facts.push({...step,userId:actor,completedAt});
    }
    const required=new Set(tasks.filter(task=>task.required).map(task=>task.id));
    for(const stepId of required) {
      const row=selected.get(stepId);
      const requirement:Requirement={
        pointId,stepId:"task:"+stepId,release:grant.id,revision:String(grant.revision),
        contentVersion:row?.id ?? "pending",ruleVersion:"submitted",criterion:"submitted",
        required:true,availability:row?"open":"pending",
      };
      additions.push(requirement);
      if(!row) pending.add(pointId);
      else if(row.latest) facts.push({...requirement,userId:actor,receipt:{
        status:row.latest.status,submittedAt:Date.parse(row.latest.created_at),withdrawn:!!row.latest.withdrawn_at,
      }});
    }
    const result=pointProgress({pointId,userId:actor,original:[],facts,
      course:{release:grant.id,grantedAt:Date.parse(grant.publishedAt),additions}}).course!;
    if(result.state==="completed" && (!shared || acquired.has(pointId))) learned.add(pointId);
    else if(shared && (acquired.has(pointId) || result.state==="completed")) learning.add(pointId);
    if(result.state==="learning") learning.add(pointId);
    if(result.state==="optional") optional.add(pointId);
  }
  return {learned:[...learned],learning:[...learning],optional:[...optional],pending:[...pending]};
}
