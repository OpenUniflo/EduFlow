import { isArtifactPracticeExecutor } from '../../src/shared/learning/practiceBoundary.js';
import { outputContractSchema } from '../../src/features/course/learningPoints/outputContract.js';
import {practiceStates} from "./platformPractice.js";
import {planCPreview} from "./planCPreview.js";
import {learnerEdition} from "./platformEdition.js";
import { assignmentPointGate } from "./practicePlacement.js";
import type { SupabaseClient } from '@supabase/supabase-js';
import { assignmentEligibility } from '../../src/shared/learning/assignmentEligibility.js';
import {satisfiesTeachingPrerequisite} from "../../src/shared/learning/teachingPrerequisites.js";
import { dataOrThrow } from './query.js';

type Row = Record<string, unknown>;

// Action runs can submit an answer or code, without selecting another task's
// output. A retired trace stays readable as ordinary practice.
export function supportsActionPractice(task: Row | null | undefined) {
  if (!task || !isArtifactPracticeExecutor(task) || (task.experience as {type?:unknown} | null)?.type === "trace") return false;
  if (task.output_contract == null) return true;
  const contract = outputContractSchema.safeParse(task.output_contract);
  return contract.success && !contract.data.references.some(link => link.required);
}

export function assignmentActionScope(run:Awaited<ReturnType<typeof import("./edgeActionRuns.js").requireAssignmentActionRun>>){
  return {
    targetId:run.execution_snapshot.targetId,
    reachableNodeIds:run.executionReachableNodeIds,
    status:run.status==="in_progress" ? "started" as const : run.status==="completed" ? "completed" as const : "not_started" as const,
  };
}
export async function readAssignmentEligibility(client: SupabaseClient, userId: string, courseId: string, assignmentId: string, actionContext?: { targetId: string; status: string; reachableNodeIds?:readonly string[] }, statusOverride?: string, browserReview = false) {
  browserReview=browserReview && !planCPreview();
  const edition=await learnerEdition(client,userId,courseId);
  const [coverageResult, dependencyResult, stateResult] = await Promise.all([
    edition ? {data:edition.content.assignment_coverages.filter(row=>row.assignment_id===assignmentId),error:null} : client.from('assignment_coverages').select('node_id').eq('course_id', courseId).eq('assignment_id', assignmentId),
    edition ? {data:edition.content.assignment_dependencies.filter(row=>row.target_assignment_id===assignmentId && row.strength==="hard"),error:null} : client.from('assignment_dependencies').select('source_assignment_id').eq('course_id', courseId).eq('target_assignment_id', assignmentId).eq('strength', 'hard'),
    practiceStates(client,userId,courseId,edition),
  ]);
  const coverage = dataOrThrow(coverageResult.data as Row[] | null, coverageResult.error, 'Assignment coverage lookup');
  const dependencies = dataOrThrow(dependencyResult.data as Row[] | null, dependencyResult.error, 'Assignment prerequisite lookup');
  const previous=stateResult.find(row=>row.assignment_id===assignmentId);
  const ids = [...new Set(coverage.map(row => String(row.node_id)))];
  const dependencyIds = dependencies.map(row => String(row.source_assignment_id));
  const [nodesResult, knowledgeResult] = await Promise.all([
    ids.length ? actionContext ? client.from('knowledge_nodes').select('id').eq('status', 'active').in('id', ids) : edition ? {data:edition.content.curriculum_coverages.filter(row=>ids.includes(String(row.node_id))),error:null} : client.from('curriculum_coverages').select('node_id').eq('course_id', courseId).in('node_id', ids) : { data: [], error: null },
    ids.length && !browserReview ? client.from('user_knowledge_states').select('node_id,status').eq('user_id', userId).in('node_id', ids) : { data: [], error: null },
  ]);
  const nodes = dataOrThrow(nodesResult.data as Row[] | null, nodesResult.error, 'Assignment Course Knowledge lookup');
  const knowledge = dataOrThrow(knowledgeResult.data as Row[] | null, knowledgeResult.error, 'Assignment readiness lookup');
  const acquired=new Set(knowledge.filter(row=>satisfiesTeachingPrerequisite(row.status as string)).map(row=>String(row.node_id)));
  const gate=actionContext ? undefined : await assignmentPointGate(client,userId,courseId,assignmentId,ids,{edition,states:stateResult,acquired});
  const actionSupported = !actionContext || !edition || (ids.includes(actionContext.targetId) &&
    supportsActionPractice(edition.content.course_assignments.find(task => task.id === assignmentId)));
  return { previous, coverage, actionSupported, eligibility: assignmentEligibility({
    // Caller has already revalidated published Course and owned Assignment.
    positionIssue:gate?.positionIssue??(!actionSupported || nodes.length<ids.length?"damaged":undefined),
    verifiedPracticePoint: gate?.placed,
    missingPoints:gate?.missingPoints,
    blocked: gate?.blocked,
    pendingMicro: !browserReview && gate?.pendingMicro,
    published: true, coverageValid: ids.every(id => nodes.some(row => (actionContext ? row.id : row.node_id) === id)),
    // Only the verified edge target is being formed by this practice. Other coverage
    // and AssignmentDependency requirements keep the ordinary Assignment rules.
    knowledgeStatuses: ids.map(id => actionContext?.targetId === id || actionContext?.reachableNodeIds?.includes(id) ? 'learned' : knowledge.find(row => row.node_id === id)?.status as string | undefined),
    browserReview,
    hardDependencyStatuses: dependencyIds.map(id => stateResult.find(row=>row.assignment_id===id)?.status as string|undefined),
    status: actionContext?.status ?? (previous?.retryUnavailable ? "unverified" : statusOverride ?? previous?.status as string | undefined),
  }) };
}
