import { accessiblePracticePoints } from "@/shared/learning/practicePlacement";
import type { KnowledgeGraph } from "@/features/knowledge/types";
import { assignmentEligibility } from '@/shared/learning/assignmentEligibility';
import type { CourseRuntimeData } from './runtime/courseRuntime';
import type { UserKnowledgeRecord } from '@/features/profile/types';
import type { UserCourseState } from './types';

/** Adapt persisted course definitions and learner state to the shared eligibility rule. */
export function courseAssignmentEligibility(runtime: CourseRuntimeData, assignmentId: string, knowledge: UserKnowledgeRecord[], courseState?: UserCourseState, graph?:KnowledgeGraph, pendingMicro=false) {
  const coverage = runtime.assignmentCoverages.filter(item => item.assignmentId === assignmentId);
  const nodes = new Set(runtime.curriculumCoverages.map(item => item.nodeId));
  const statuses = new Map(knowledge.map(item => [item.nodeId, item.status]));
  const point=runtime.assignments.find(a=>a.id===assignmentId)?.pointPlacement;
  const reachable=point && graph && accessiblePracticePoints([...nodes],statuses,
    graph.edges.flatMap(e=>e.relation==="prerequisite" && !e.teachingExcludedCourseIds?.includes(runtime.course.id)?[e]:[]));
  return assignmentEligibility({
    pendingMicro,
    verifiedPracticePoint:!!point && reachable?.has(point.nodeId) && graph?.nodes.some(n=>n.id===point.nodeId && n.status==="active"),
    published: runtime.course.lifecycle === 'published',
    coverageValid: (!point || !coverage.length) && runtime.assignments.some(item => item.id === assignmentId && item.courseId === runtime.course.id) && coverage.every(item => nodes.has(item.nodeId)),
    knowledgeStatuses: coverage.map(item => statuses.get(item.nodeId)),
    hardDependencyStatuses: runtime.assignmentDependencies.filter(item => item.targetAssignmentId === assignmentId && item.strength === 'hard').map(item => courseState?.assignmentStates[item.sourceAssignmentId]?.status),
    status: courseState?.assignmentStates[assignmentId]?.status,
  });
}
