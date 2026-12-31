import {practiceLifecycle} from "./practiceLifecycle.js";
import { satisfiesTeachingPrerequisite } from './teachingPrerequisites.js';

export type PracticeGap={id:string;title:string;kind:"prerequisite"|"micro"|"knowledge"};

/** Explain the earliest unmet step once per authorized point. These labels
 * never decide whether a learner can start or submit. */
export function practiceGaps(ids:readonly string[],titles:ReadonlyMap<string,string>,facts:{
  blocked:(id:string)=>boolean;pending:(id:string)=>boolean;missing:(id:string)=>boolean;
}) {
  const gaps:PracticeGap[]=[];
  for(const id of new Set(ids)){
    const title=titles.get(id);
    if(!title)continue;
    const kind=facts.blocked(id)?"prerequisite":facts.pending(id)?"micro":facts.missing(id)?"knowledge":undefined;
    if(kind)gaps.push({id,title,kind});
  }
  return gaps;
}

/** Same instructional rule in UI and API; server-supplied facts are authoritative. */
export function assignmentEligibility(input: {
  published: boolean; coverageValid: boolean; knowledgeStatuses: Array<string | undefined>;
  missingPoints?:readonly PracticeGap[];
  positionIssue?:"missing"|"damaged"; verifiedPracticePoint?: boolean; blocked?:boolean; pendingMicro?: boolean;
  hardDependencyStatuses: Array<string | undefined>; status?: string; browserReview?: boolean;
}) {
  const status = input.status ?? 'not_started';
  const knowledgeReady = !input.positionIssue && !input.blocked && input.coverageValid && (input.knowledgeStatuses.length > 0
    ? input.browserReview || input.knowledgeStatuses.every(satisfiesTeachingPrerequisite)
    : input.verifiedPracticePoint === true);
  // Workflow completion is an execution report; only server-evaluated acceptance unlocks hard dependencies.
  const dependenciesReady = input.hardDependencyStatuses.every(value => value === 'accepted');
  const unverifiedIssue=input.hardDependencyStatuses.includes("unverified_issue");
  const gaps=input.missingPoints;
  const missing=gaps?.length && (input.blocked || input.pendingMicro || !knowledgeReady)
    ? "还有 "+gaps.length+" 个学习点未满足要求。"+gaps.map(gap=>
      "「"+gap.title+"」"+(gap.kind==="prerequisite"?"需先满足前置条件":gap.kind==="micro"?"需完成必学小练习":"需先学习")).join("、")+"。"
    : undefined;
  const teachingBlock = !input.published ? '课程尚未发布，暂时不能开始实践任务。' :
    input.positionIssue==="missing" ? "任务没有学习点位置，请联系教师安排。" :
    input.positionIssue==="damaged" ? "任务关联的学习点不可用，请联系教师修复。" :
    unverifiedIssue ? "缺少前置任务的原发放依据，请联系教师核对。" :
    missing ? missing :
    input.blocked ? '请先满足这个学习点的前置要求。' : input.pendingMicro ? '请先完成这个学习点的必学小练习。' : !knowledgeReady ? '请先完成关联知识的学习。' : !dependenciesReady ? '请先完成并通过前置实践任务。' : null;
  // Availability is a read-only summary. An unresolved completion rule cannot
  // confer a new action, but it does not hide an otherwise accessible summary.
  const reason = input.published && status==="unverified" ? "原发放或评价依据不完整，请联系教师核对。" : teachingBlock;
  const {complete,viewOnly,canStart,canSubmit}=practiceLifecycle(status,reason);
  const cta = status==="unverified" ? "查看原提交" : complete ? '查看结果' : status === 'submitted' ? '查看提交' : status === 'needs_revision' ? '继续修改' : ['started','in-progress'].includes(status) ? '继续实践任务' : '开始实践任务';
  return { knowledgeReady, dependenciesReady,...(unverifiedIssue?{unverifiedIssue:true}:{}), canInspectInputStatus:teachingBlock===null,
    ...(missing && missing===reason && !viewOnly?{missingPoints:gaps}:{}),
    canStart, canSubmit, viewOnly, cta, reason };
}
