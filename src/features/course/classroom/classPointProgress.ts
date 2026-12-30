import {issuedNextPractice} from "./classNextPractice.js";
import {issuedEligibility,issuedPracticeRules} from "./issuedPractice.js";
import {classPracticeFacts,issuedDependencyStatus,positionRule,practicePositions,type ClassPracticeDelivery} from "./classPracticeFacts.js";
import {courseFrontier,courseStatus,pointAction,type CourseWait} from "../../../shared/learning/courseFrontier.js";
import { applyCourseGates,evaluateCoursePoint,pointTimes,type CoursePosition } from "../../learning/state/pointProgress.js";
import { teachingTaskOrder, type ClassCourseMap } from "./courseMap.js";
import type { CourseAccess, PointTimes } from "./courseRelease.js";
import { deliveriesForEdition,deliveriesForTask,type IssueScope } from "../../../shared/learning/deliveryVersion.js";

export type PointDelivery = ClassPracticeDelivery & IssueScope & {
  id:string; taskId:string; publishedAt:string; roundNumber?:number; roundId?:string; title?:string; started?:boolean;
};

export function prerequisiteStatuses(rows:readonly PointDelivery[],target:PointDelivery|undefined,
  ids:readonly string[],revision:number,source:"class"|"platform",
  selected?:ReadonlyMap<string,PointDelivery>){
  if(!ids.length)return [];
  const sources=target?deliveriesForTask(rows,target):selected;
  return ids.map(id=>issuedDependencyStatus(sources?.get(id),id,target,rows,revision,source));
}

/** Apply course requirements without altering acquired shared knowledge.
 * Knowledge-only credit requires an original, server-verified grant.
 * Never send unissued task identifiers or requirements to the learner. */
export function classPointProgress(
  actor:string, grant:CourseAccess, snapshot:ClassCourseMap, rows:readonly PointDelivery[],
  currentRevision:number, acquired:ReadonlySet<string>, mastered:ReadonlySet<string>=new Set(),
  scope?:Parameters<typeof issuedPracticeRules>[3],preview?:Parameters<typeof issuedPracticeRules>[4] & {
    evidence?:readonly PointDelivery[];prerequisites?:ReadonlyMap<string,readonly string[]>;
  },
) {
  const source=preview?.platform?"platform":"class";
  const positions=practicePositions(snapshot);
  const order=teachingTaskOrder(snapshot.teaching?.assignments);
  const readyTasks=new Map<string,{id:string;action:string}>();
  const resolveActions:((blocked:ReadonlySet<string>)=>void)[]=[];
  const waits=new Map<string,CourseWait>();
  const selected=deliveriesForEdition(rows,grant.revision,currentRevision);
  const raw=new Map<string,CoursePosition>();
  const learning=new Set<string>();
  const optional=new Set<string>();
  const pending=new Set<string>();
  const awaitingReview=new Set<string>();
  const references:string[]=[];
  const baseMastered:string[]=[],microDue:string[]=[],practiceDue:string[]=[],returned:string[]=[];
  const times=new Map<string,PointTimes>();
  const accepted = new Map<string,Set<string>>();
  const targets=new Map<string,Set<string>>();
  const check=issuedPracticeRules(snapshot,grant,acquired,scope,preview);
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
      (path.sourceCourseId ? path.sourceCourseId===grant.courseId : shared)).map(path=>
      preview?.finishedPaths?.has(path.id)?{...path,complete:true}:path)??[];
    // A repeated placement cannot count twice or weaken a stricter criterion.
    const taskById = new Map<string,typeof tasks[number]>();
    for (const task of tasks) {
      const prior = taskById.get(task.id);
      if (!prior || (task.required && (!prior.required || task.completionCriterion==="accepted"))) taskById.set(task.id,task);
    }
    const issued = order([...taskById.values()]).map(task => {
      const delivery = selected.get(task.id);
      const row = delivery?.revision === grant.revision ? delivery : undefined;
      const facts=classPracticeFacts(row,grant.revision,positionRule(positions.get(task.id),undefined,pointId),source);
      if (facts.accepted) {
        const passes = accepted.get(pointId) ?? new Set<string>();
        passes.add(task.id);
        accepted.set(pointId,passes);
      }
      return { row, id:task.id, practiceOnly:!!task.practiceOnly, required:!!task.required,
        pending:!row, started:row?.started,deliveryId:row?.id,
        status:facts.status,submittedAt:facts.submittedAt,acceptedAt:facts.acceptedAt,withdrawn:facts.withdrawn,
        unverified:facts.unverified,criterion:facts.rule.criterion };
    });
    const missingMicro=nodes.some(n=>n.requiredBaseMicro) && !paths.some(p=>p.required && !p.sourceCourseId) ||
      snapshot.courseMicro?.some(m=>m.pointId===pointId && m.required && !paths.some(p=>p.sourceCourseId===grant.courseId &&
        p.id===m.id && p.revision===m.revision && p.required));
    const prior=grant.knowledgeRequirements?.[pointId];
    const completedAt=grant.readings?.[pointId];
    const position=evaluateCoursePoint({
      pointId,actor,release:grant.id,revision:String(grant.revision),grantedAt:Date.parse(grant.publishedAt),
      legacyKnowledge:shared && !snapshot.teaching && (prior==="unknown"?"unknown":prior==="required"),
      microIssue:preview?.unknownMicro?.includes(pointId)?"unknown":missingMicro?"unavailable":undefined,
      knowledge:acquired.has(pointId) ? mastered.has(pointId) ? "mastered" : "learned" : undefined,
      tasks:issued,paths,reading:reading?{complete:completedAt!==undefined || preview?.finishedReadings?.[pointId]===true,completedAt}:undefined,
    });
    raw.set(pointId,position);
    resolveActions.push(blocked=>{
      if(blocked.has(pointId))return;
      const actions=issued.map(item=>{
        const ids=[...(targets.get(item.id)??[])];
        const gate=check(ids,blocked,item.practiceOnly?item.id:undefined);
        const prerequisites=preview?.prerequisites?.get(item.id)??dependencies
          .filter(d=>d.targetAssignmentId===item.id && d.strength==="hard").map(d=>d.sourceAssignmentId);
        return {assignmentId:item.id,eligibility:issuedEligibility(gate,{
          published:!item.pending,status:(!item.withdrawn?item.status:undefined)??(item.started?"started":undefined),
          hardDependencyStatuses:prerequisiteStatuses(preview?.evidence??rows,item.row,prerequisites,grant.revision,source,selected),
        })};
      });
      const {taskId,wait}=pointAction(position,false,actions);
      const eligible=taskId && actions.find(row=>row.assignmentId===taskId);
      if(eligible)readyTasks.set(pointId,{id:eligible.assignmentId,action:eligible.eligibility.cta});
      if(wait)waits.set(pointId,wait);
    });
    if (position.pending) pending.add(pointId);
    if (position.returned) returned.push(pointId);
    if (shared && position.originalComplete) {
      if (position.microDue) microDue.push(pointId);
      if (position.practiceDue) practiceDue.push(pointId);
    }
    if (position.review) awaitingReview.add(pointId);
    if (position.optional) optional.add(pointId);
  }
  const {blocked,completed:learned,positions:current}=applyCourseGates(raw,snapshot.relations??[],{
    mastered,accepted,external:grant.externalBlocks,
  });
  for(const [pointId,position] of current){
    if(position.inProgress)learning.add(pointId);
    const clock=pointTimes(position);
    if(clock)times.set(pointId,clock);
  }
  for (const resolve of resolveActions)resolve(blocked);
  for (const id of blocked)waits.set(id,"prerequisite");
  const frontier=courseFrontier([...points.keys()].map(id=>({
    id,complete:learned.has(id),optional:optional.has(id),wait:waits.get(id),inProgress:learning.has(id),
  })));
  const nextPointId=frontier.current?.id;
  const nextTask=nextPointId?readyTasks.get(nextPointId):undefined;
  const nextTaskId=nextTask?.id;
  const delivery=nextTask && selected.get(nextTask.id);
  const nextPractice=!preview && nextTask && nextPointId && delivery?
    issuedNextPractice(snapshot,grant,nextPointId,delivery,nextTask.action):undefined;
  return {courseStatus:courseStatus(frontier),...(nextPractice?{nextPractice}:{}),...(nextPointId?{nextPointId}:{}),...(nextTaskId?{nextTaskId}:{}),...(waits.size?{waits:Object.fromEntries(waits)}:{}),...(microDue.length?{microDue}:{}),...(baseMastered.length?{baseMastered}:{}),...(practiceDue.length?{practiceDue}:{}),
    ...(returned.length?{returned}:{}),...(times.size?{times:Object.fromEntries(times)}:{}),...(blocked.size?{blocked:[...blocked]}:{}),references,learned:[...learned],learning:[...learning],optional:[...optional],pending:[...pending],awaitingReview:[...awaitingReview]};
}
