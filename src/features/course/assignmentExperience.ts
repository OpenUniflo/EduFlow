import { coursePositions,positionReadings } from "@/features/learning/state/pointProgress";
import type { KnowledgeGraph } from "@/features/knowledge/types";
import {practiceStatus} from "@/shared/learning/assignmentCompletion";
import { assignmentEligibility,practiceGaps } from '@/shared/learning/assignmentEligibility';
import {satisfiesTeachingPrerequisite} from "@/shared/learning/teachingPrerequisites";
import { editionGraph, type CourseRuntimeData } from './runtime/courseRuntime';
import type { UserKnowledgeRecord } from '@/features/profile/types';
import type { UserCourseState } from './types';

/** Adapt persisted course definitions and learner state to the shared eligibility rule. */
export function courseAssignmentEligibility(runtime: CourseRuntimeData, assignmentId: string, knowledge: UserKnowledgeRecord[], courseState?: UserCourseState, graph?:KnowledgeGraph, pendingMicro=false,
  micro:Parameters<typeof coursePositions>[0]["micro"]=new Map()) {
  if(graph)graph=editionGraph(runtime,graph);
  const coverage = runtime.assignmentCoverages.filter(item => item.assignmentId === assignmentId);
  const nodes = new Set(runtime.curriculumCoverages.map(item => item.nodeId));
  const statuses = new Map(knowledge.map(item => [item.nodeId, item.status]));
  const tasks=new Map(runtime.assignments.map(task=>[task.id,task]));
  const point=tasks.get(assignmentId)?.pointPlacement;
  const status=(id:string)=>practiceStatus(courseState?.assignmentStates[id],runtime.revision,tasks.get(id)?.completionCriterion);
  const edges = graph?.edges.flatMap(e=>e.relation==="prerequisite" && !e.teachingExcludedCourseIds?.includes(runtime.course.id)?[e]:[]) ?? [];
  const scope = graph && coursePositions({
    release:runtime.course.id,targetKnowledge:runtime.targetKnowledge,editionMap:runtime.editionMap,
    revision:runtime.revision,taskFacts:courseState?.assignmentStates,
    readings:positionReadings(runtime.editionMap,runtime.revision,courseState?.readingResults),
    ids:[...nodes],knowledge:statuses,assignments:runtime.assignments,coverages:runtime.assignmentCoverages,
    statuses:new Map(Object.entries(courseState?.assignmentStates ?? {}).map(([id,row])=>[id,row.status])),
    edges, micro,
  });
  const reachable = scope?.accessible;
  // An unresolved hard source in an incomplete graph cannot authorize a write.
  const unresolved = edges.some(edge=>edge.strength==="hard" && !nodes.has(edge.source) &&
    !graph?.nodes.some(n=>n.id===edge.source) && edge.target===point?.nodeId);
  const ids=point?[point.nodeId]:coverage.map(row=>row.nodeId);
  const missingPoints=scope && graph && practiceGaps(ids,new Map(graph.nodes.filter(n=>n.status==="active").map(n=>[n.id,n.title])),{
    blocked:id=>unresolved || scope.blocked.has(id),
    pending:id=>!!scope.positions.get(id)?.microDue,
    missing:id=>!point && !satisfiesTeachingPrerequisite(statuses.get(id)),
  });
  return assignmentEligibility({
    missingPoints,
    positionIssue:!point&&!coverage.length?"missing":(point && (coverage.length||!nodes.has(point.nodeId)) ||
      coverage.some(c=>!nodes.has(c.nodeId)))?"damaged":undefined,
    pendingMicro:pendingMicro || !!scope && (point ? !!scope.positions.get(point.nodeId)?.microDue :
      coverage.some(row=>scope.positions.get(row.nodeId)?.microIssue)),
    blocked:unresolved || (point ? scope?.blocked.has(point.nodeId) : coverage.some(c=>scope?.blocked.has(c.nodeId))),
    verifiedPracticePoint:!!point && !unresolved && reachable?.has(point.nodeId) && graph?.nodes.some(n=>n.id===point.nodeId && n.status==="active"),
    published: runtime.course.lifecycle === 'published',
    coverageValid: (!point || !coverage.length) && runtime.assignments.some(item => item.id === assignmentId && item.courseId === runtime.course.id) && coverage.every(item => nodes.has(item.nodeId)),
    knowledgeStatuses: coverage.map(item => statuses.get(item.nodeId)),
    hardDependencyStatuses: runtime.assignmentDependencies.filter(item => item.targetAssignmentId === assignmentId && item.strength === 'hard').map(item => status(item.sourceAssignmentId)),
    status: status(assignmentId),
  });
}
