import type { NavigationPlan } from '@/shared/learning/navigation';
import { satisfiesTeachingPrerequisite } from '@/shared/learning/teachingPrerequisites';
import type { UserKnowledgeRecord } from '@/features/profile/types';
import type { CourseGraphData } from '../runtime/courseRuntime';
import type { HomeNextStep } from './mainlineNext';

/** Format an existing decision only. Missing decisions have no local substitute. */
export function recordedRoute(graph: CourseGraphData, decision: NavigationPlan, knowledge: UserKnowledgeRecord[]) {
  if (decision.courseId !== graph.courseId) return null;
  const nodes = new Map(graph.knowledgeNodes.map(node => [node.id, node]));
  const route = decision.path.map(item => {
    const node = nodes.get(item.nodeId);
    const state = item.state === 'blocked' ? 'locked'
      : item.state === 'skipped' || item.state === 'learned' ? 'completed'
      : item.nodeId === decision.nextAction.nodeId ? 'current' : 'available';
    return { node: node ?? { id:item.nodeId, title:item.title }, state, blockedBy:item.blockedBy, chapterId:node?.chapterId };
  });
  const sections: Array<{ chapterId?:string; title:string; bridge:boolean; items:typeof route }> = [];
  for (const item of route) {
    let section = sections[sections.length - 1];
    if (!section || section.chapterId !== item.chapterId) {
      const chapter = graph.chapters.find(ch => ch.id === item.chapterId);
      section = {chapterId:item.chapterId, title:chapter?.title ?? '补充前置能力', bridge:!item.chapterId, items:[]};
      sections.push(section);
    }
    section.items.push(item);
  }
  const members = new Set(decision.path.map(item => item.nodeId));
  const dated = knowledge.filter(record => members.has(record.nodeId) && satisfiesTeachingPrerequisite(record.status)
    && Number.isFinite(Date.parse(record.updatedAt ?? '')));
  const latest = Math.max(...dated.map(record => Date.parse(record.updatedAt!)));
  const recentKnowledgeUpdates = dated.filter(record => Date.parse(record.updatedAt!) === latest)
    .sort((a, b) => a.nodeId.localeCompare(b.nodeId));
  return {route, sections, recentKnowledgeUpdates};
}

export function microStepLabel(step:HomeNextStep | null, decision:NavigationPlan) {
  const action = decision.nextAction;
  if (!step || step.kind !== 'micro' || !step.knowledgeId || !step.pathId ||
      step.courseId !== decision.courseId || action.resourceKind !== 'micro' ||
      step.knowledgeId !== action.nodeId || step.pathId !== action.resourceId) return null;
  return {
    title: step.title,
    reason: action.reasonCode === 'criterion_insufficient' ? '你最近在这一能力检查中未通过，先补强相关内容。'
      : action.reasonCode === 'resume_required_micro' ? '按当前课程顺序，继续上次未完成的学习。'
      : action.reasonCode === 'begin_required_micro' ? '按当前课程顺序继续学习。' : action.reason,
    estimatedMinutes: step.minutes,
    cta: '开始学习',
    action: { knowledgeId: step.knowledgeId, pathId: step.pathId },
  };
}
