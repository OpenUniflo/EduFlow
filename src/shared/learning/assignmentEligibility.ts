import { satisfiesTeachingPrerequisite } from './teachingPrerequisites.js';

/** Same instructional rule in UI and API; server-supplied facts are authoritative. */
export function assignmentEligibility(input: {
  published: boolean; coverageValid: boolean; knowledgeStatuses: Array<string | undefined>;
  verifiedPracticePoint?: boolean; blocked?:boolean; pendingMicro?: boolean;
  hardDependencyStatuses: Array<string | undefined>; status?: string; browserReview?: boolean;
}) {
  const status = input.status ?? 'not_started';
  const complete = ['accepted', 'completed'].includes(status);
  const viewOnly = complete || status === 'submitted';
  const knowledgeReady = !input.blocked && input.coverageValid && (input.knowledgeStatuses.length > 0
    ? input.browserReview || input.knowledgeStatuses.every(satisfiesTeachingPrerequisite)
    : input.verifiedPracticePoint === true);
  // Workflow completion is an execution report; only server-evaluated acceptance unlocks hard dependencies.
  const dependenciesReady = input.hardDependencyStatuses.every(value => value === 'accepted');
  const reason = !input.published ? '课程尚未发布，暂时不能开始动手任务。' : input.blocked ? '请先满足这个学习点的前置要求。' : input.pendingMicro ? '请先完成这个学习点的必学微学习。' : !knowledgeReady ? '请先完成关联知识的学习。' : !dependenciesReady ? '请先完成并通过前置动手任务。' : null;
  const canStart = !reason && ['not_started', 'not-started', 'started', 'in-progress', 'needs_revision'].includes(status);
  const canSubmit = !reason && ['started', 'in-progress', 'needs_revision'].includes(status);
  const cta = complete ? '查看结果' : status === 'submitted' ? '查看提交' : status === 'needs_revision' ? '继续修改' : ['started','in-progress'].includes(status) ? '继续动手任务' : '开始动手任务';
  return { knowledgeReady, dependenciesReady, canStart, canSubmit, viewOnly, cta, reason };
}
