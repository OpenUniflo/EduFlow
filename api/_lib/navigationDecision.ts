import {editionReadings} from "./platformReading.js";
import {learnerEdition} from "./platformEdition.js";
import {nextRequiredTask,operationWait} from "../../src/shared/learning/courseFrontier.js";
import { planCPreview } from "./planCPreview.js";
import { currentMicroProgress } from "./currentMicro.js";
import {coursePositions} from "../../src/features/learning/state/pointProgress.js";
import {completionCriterion} from "../../src/shared/learning/assignmentCompletion.js";
import {practicePlacement} from "../../src/shared/learning/practicePlacement.js";
import {assignmentFields} from "./practicePlacement.js";
import { readPersonalLearning } from "./personalLearning.js";
import { readPersonalCourseRoute } from "./personalCourseRoute.js";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabase } from "./supabase.js";
import { dataOrThrow } from "./query.js";
import { requirePublishedCourse } from "./courseMembership.js";
import { recommend } from "./recommendation.js";
import { readLearningData, readPathCriterionMappings } from "./learningData.js";
import { CRITERION_ESTIMATOR_VERSION } from "../../src/shared/learning/criterionState.js";
import type { NavigationAsset, NavigationEngineInput, NavigationKnowledgeStatus } from "../../src/shared/learning/navigation.js";
import { projectRouteAssignments, recommendRouteAssignment } from "../../src/shared/learning/routeAssignments.js";

type Row = Record<string, unknown>;
const text = (row: Row, key: string) => String(row[key]);
export { fetchAllNavigationRows, fetchNavigationRowsByChunks } from "./rowChunks.js";
import { fetchAllNavigationRows, fetchNavigationRowsByChunks } from "./rowChunks.js";
export async function recordNavigationDecision(server: SupabaseClient, row: {
  user_id: string; course_id: string; policy_version: string; input_hash: string;
} & Row): Promise<Row> {
  const identity = () => server.from("navigation_decisions").select("id,decided_at")
    .eq("user_id", row.user_id).eq("course_id", row.course_id)
    .eq("policy_version", row.policy_version).eq("input_hash", row.input_hash);
  const existing = await identity().maybeSingle();
  const receipt = dataOrThrow(existing.data as Row | null, existing.error, "NavigationDecision lookup");
  if (receipt) return receipt;

  const write = await server.from("navigation_decisions").upsert(row, {
    onConflict: "user_id,course_id,policy_version,input_hash", ignoreDuplicates: true,
  }).select("id,decided_at");
  const inserted = dataOrThrow(write.data as Row[] | null, write.error, "NavigationDecision write");
  if (inserted?.length) return inserted[0];

  // Another request inserted the same decision between lookup and write.
  const winner = await identity().single();
  return dataOrThrow(winner.data as Row, winner.error, "NavigationDecision readback");
}

/**
 * The single deterministic Navigation Engine read used by GET /api/navigation
 * and the Assistant navigation tool. Learner identity is always the
 * authenticated user; the published Course is revalidated here so no caller
 * can read an invisible Course's decision.
 */
export async function readNavigationDecision(client: SupabaseClient, userId: string, courseId: string) {
  await requirePublishedCourse(client, courseId);
  const server = createServerSupabase();
  const enforceRequiredMicro=planCPreview();
  const edition=await learnerEdition(client,userId,courseId);
  const paths=client.from(planCPreview()?"learner_micro_paths":"micro_learning_paths").select("id,knowledge_id,required")
    .eq("course_id", courseId).eq("status", "published").eq("mode", "learn");
  if(enforceRequiredMicro)paths.eq("class_edition",false);
  const [personal, courseMicro, assignmentRows, assignmentCoverageRows, materialsRows, materialCoverageRows, dependencyRows, assignmentStateRows] = await Promise.all([
    readPersonalCourseRoute(client, userId, courseId),
    fetchAllNavigationRows(paths.order("knowledge_id").order("id"), "Course Micro navigation lookup"),
    edition ? edition.content.course_assignments : fetchAllNavigationRows(client.from("course_assignments").select(assignmentFields("id,display_order")).eq("course_id", courseId).order("display_order").order("id"), "Navigation Assignment lookup"),
    edition ? edition.content.assignment_coverages : fetchAllNavigationRows(client.from("assignment_coverages").select("id,assignment_id,node_id,required").eq("course_id", courseId).order("assignment_id").order("node_id").order("id"), "Navigation Assignment coverage lookup"),
    edition ? edition.content.materials : fetchAllNavigationRows(client.from("materials").select("id,display_order").eq("course_id", courseId).order("display_order").order("id"), "Navigation Materials order lookup"),
    edition ? edition.content.material_knowledge_coverages : fetchAllNavigationRows(client.from("material_knowledge_coverages").select("id,material_id,node_id").eq("course_id", courseId).order("material_id").order("node_id").order("id"), "Navigation Material lookup"),
    edition ? edition.content.assignment_dependencies : fetchAllNavigationRows(client.from("assignment_dependencies").select("source_assignment_id,target_assignment_id,strength").eq("course_id", courseId).order("id"), "Navigation Assignment dependencies"),
    fetchAllNavigationRows(client.from("user_assignment_states").select("assignment_id,status").eq("course_id", courseId).eq("user_id", userId).order("assignment_id"), "Navigation learner Assignment states")
  ]);
  const referenced = await fetchAllNavigationRows(client.from("personal_course_micro_references")
    .select("id,knowledge_id,required").eq("course_id",courseId).eq("owner_user_id",userId).order("id"), "Referenced course activities");
  courseMicro.push(...referenced);
  const { route, nodes, states } = personal;
  const courseNodeIds = new Set(route.orderedNodeIds);
  const nodeIds = route.orderedNodeIds;
  const assignmentIds = assignmentRows.map((row) => text(row, "id"));
  const [globalMicro, allResultHistory, withdrawnAttemptRows] = await Promise.all([
    fetchNavigationRowsByChunks(nodeIds, (chunk) => client.from(planCPreview()?"learner_micro_paths":"micro_learning_paths").select("id,knowledge_id,required").is("course_id", null).eq("scope", "global").eq("status", "published").eq("mode", "learn").in("knowledge_id", chunk).order("knowledge_id").order("id"), "Global Micro navigation lookup"),
    fetchNavigationRowsByChunks(assignmentIds, (chunk) => client.from("performance_results").select("id,attempt_id,assignment_id,outcome,evaluated_at,version").eq("user_id", userId).eq("course_id", courseId).in("assignment_id", chunk).order("evaluated_at", { ascending: false }).order("version", { ascending: false }).order("id", { ascending: false }), "Navigation PerformanceResult lookup"),
    fetchNavigationRowsByChunks(assignmentIds, (chunk) => client.from("learning_attempts").select("id,assignment_id").eq("user_id", userId).eq("course_id", courseId).in("assignment_id", chunk).not("withdrawn_at", "is", null).order("id"), "Navigation withdrawn Attempt lookup")
  ]);
  // A withdrawn Attempt never supplies an Assignment outcome to navigation.
  const withdrawnAttemptIds = new Set(withdrawnAttemptRows.map((row) => text(row, "id")));
  const resultHistory = allResultHistory.filter((row) => !withdrawnAttemptIds.has(text(row, "attempt_id")));
  const revisionIds = nodes.map((row) => text(row, "current_revision_id"));
  const revisions = await fetchNavigationRowsByChunks(revisionIds, (chunk) => client.from("knowledge_node_revisions").select("id,title").in("id", chunk).order("id"), "Navigation Knowledge title lookup");
  const titleByRevision = new Map(revisions.map((row) => [text(row, "id"), text(row, "title")]));
  const courseMicroNodeIds = new Set(courseMicro.map((row) => text(row, "knowledge_id")));
  const baseIds=new Set(globalMicro.map(row=>row.id));
  const courseIds=new Set(courseMicro.map(row=>row.id));
  const preferredMicroRows = [...courseMicro,...globalMicro.filter(row=>
    courseNodeIds.has(text(row,"knowledge_id")) && !courseIds.has(row.id)
    && (!courseMicroNodeIds.has(text(row,"knowledge_id")) || (enforceRequiredMicro && row.required))
  )];
  const microPaths = preferredMicroRows.map((row): NavigationAsset => ({
    id:text(row,"id"),nodeId:text(row,"knowledge_id"),required:Boolean(row.required),
    order:enforceRequiredMicro && row.required && baseIds.has(row.id) ? -1 : courseIds.has(row.id)?0:1
  }));
  const completedMicroRows = await fetchNavigationRowsByChunks(microPaths.map((path) => path.id), (chunk) => client.from("user_micro_path_progress").select("path_id,status").eq("user_id", userId).eq("status", "completed").in("path_id", chunk).order("path_id"), "Navigation Micro progress lookup");
  await currentMicroProgress(server,userId,completedMicroRows);
  const assignmentOrder = new Map(assignmentRows.map((row) => [text(row, "id"), Number(row.display_order)]));
  const assignments = assignmentCoverageRows
    .sort((left, right) => {
      const orderDifference = (assignmentOrder.get(text(left, "assignment_id")) ?? 0)
        - (assignmentOrder.get(text(right, "assignment_id")) ?? 0);
      return orderDifference
        || text(left, "assignment_id").localeCompare(text(right, "assignment_id"))
        || text(left, "node_id").localeCompare(text(right, "node_id"));
    })
    .map((row): NavigationAsset => ({
      id: text(row, "assignment_id"),
      nodeId: text(row, "node_id"),
      order: assignmentOrder.get(text(row, "assignment_id")) ?? 0,
      required: Boolean(row.required)
    }));
  const outcomes: NavigationEngineInput["assignmentOutcomes"] = {};
  resultHistory.forEach((row) => { const id = text(row, "assignment_id"); if (!outcomes[id]) outcomes[id] = text(row, "outcome") as "passed" | "failed" | "pending"; });
  const assignmentStatuses = new Map(assignmentStateRows.map((row) => [text(row, "assignment_id"), text(row, "status")]));
  for (const [id, outcome] of Object.entries(outcomes)) {
    if (!assignmentStatuses.has(id) && outcome) {
      assignmentStatuses.set(id, outcome === "passed" ? "accepted" : outcome === "failed" ? "needs_revision" : "submitted");
    }
  }
  const completedPaths = new Set(completedMicroRows.filter(row=>row.status==="completed").map(row => text(row,"path_id")));
  const micro = new Map<string,{required:boolean;pendingRequired:boolean}>();
  for (const path of microPaths) {
    const prior = micro.get(path.nodeId);
    micro.set(path.nodeId, {
      required:!!prior?.required || !!path.required,
      pendingRequired:!!prior?.pendingRequired || (!!path.required && !completedPaths.has(path.id)),
    });
  }
  const tasks = assignmentRows.map(row=>({
    id:text(row,"id"), pointPlacement:practicePlacement(row.point_placement),
    completionCriterion:completionCriterion(row.completion_criterion), order:Number(row.display_order),
  }));
  const coverages = assignments.map(item=>({...item,assignmentId:item.id}));
  const knowledge = new Map(states.map(row=>[text(row,"node_id"),text(row,"status")]));
  const scope = coursePositions({ readings:await editionReadings(userId,edition), ids:nodeIds, edges:route.prerequisiteEdges, knowledge, micro,
    assignments:tasks, coverages, statuses:assignmentStatuses });
  const routeAssignments = projectRouteAssignments({
    orderedNodeIds: nodeIds,
    pendingMicroNodes:enforceRequiredMicro?new Set(microPaths.filter(p=>p.required && !completedPaths.has(p.id)).map(p=>p.nodeId)):undefined,
    accessiblePoints:scope.accessible,
    assignments: tasks.map(task=>({...task, assignmentId:task.id, title:task.id})),
    coverages,
    dependencies: dependencyRows.map((row) => ({ sourceAssignmentId: text(row, "source_assignment_id"), targetAssignmentId: text(row, "target_assignment_id"), strength: text(row, "strength") })),
    knowledgeStatuses: knowledge,
    assignmentStatuses,
    published: true
  });
  const input: NavigationEngineInput = {
    courseId,
    targetNodeIds: route.effectiveTargetNodeIds,
    personalRoute: { orderedNodeIds: route.orderedNodeIds, bridgeKnowledgeIds: route.bridgeKnowledgeIds },
    nodes: nodes.map(row => ({ id: text(row, "id"), title: titleByRevision.get(text(row, "current_revision_id")) ?? text(row, "id"), lessonOrder: 0, coverageOrder: 0 })),
    prerequisiteEdges: route.prerequisiteEdges,
    knowledgeStatuses: Object.fromEntries(states.map((row) => [text(row, "node_id"), text(row, "status") as NavigationKnowledgeStatus])),
    microPaths,enforceRequiredMicro,
    completedMicroPathIds: [...completedPaths],
    ...(enforceRequiredMicro ? { coursePoints:Object.fromEntries(nodeIds.map(id=>[id,{
      readingDue:scope.positions.get(id)?.readingDue,
      nextTaskId:nextRequiredTask(scope.positions.get(id)!,routeAssignments),
      wait:scope.blocked.has(id)?"prerequisite":operationWait(scope.positions.get(id)!,task=>
        routeAssignments.some(item=>item.assignmentId===task && item.eligibility.canStart)),
      completed:scope.completed.has(id), optional:scope.positions.get(id)!.optional, blockedBy:[...scope.sources.get(id)??[]].sort(),
    }])) } : {}),
    assignments,
    assignmentOutcomes: outcomes,
    materials: (() => { const order = new Map(materialsRows.map((row) => [text(row, "id"), Number(row.display_order)])); return materialCoverageRows.map((row) => ({ id: text(row, "material_id"), nodeId: text(row, "node_id"), order: order.get(text(row, "material_id")) ?? 0 })); })()
  };
  const [learningData, mappings, policyResult] = await Promise.all([
    readLearningData(client, userId, [...new Set([...nodeIds, ...(personal.evidenceExcluded ?? [])])]),
    readPathCriterionMappings(client, microPaths.map(path => path.id)),
    server.from("course_recommendation_policies").select("policy_key").eq("course_id", courseId).maybeSingle(),
  ]);
  const setting = dataOrThrow(policyResult.data as Row | null, policyResult.error, "Recommendation policy lookup");
  const recommendation = recommend(input, learningData.states, mappings, setting?.policy_key);
  const { policy, candidates, selection } = recommendation;
  const basePlan = {
    ...recommendation.baseline, nextAction: selection.selectedAction
      ? { ...selection.selectedAction.navigationAction, reasonCode: selection.reasonCode, reason: selection.reason }
      : recommendation.baseline.nextAction
  };
  const assignmentAction = enforceRequiredMicro ? undefined : recommendRouteAssignment(routeAssignments, nodeIds, basePlan.nextAction);
  const plan = assignmentAction ? { ...basePlan, nextAction: assignmentAction } : basePlan;
  const nextActionSource = assignmentAction ? "first_segment" as const : "navigation" as const;
  const canonicalInput = {
    ...input,
    targetNodeIds: [...input.targetNodeIds].sort(),
    nodes: [...input.nodes].sort((left, right) => left.id.localeCompare(right.id)),
    prerequisiteEdges: [...input.prerequisiteEdges].sort((left, right) => `${left.source}:${left.target}`.localeCompare(`${right.source}:${right.target}`)),
    knowledgeStatuses: Object.fromEntries(Object.entries(input.knowledgeStatuses).sort(([left], [right]) => left.localeCompare(right))),
    ...(enforceRequiredMicro?{enforceRequiredMicro}:{}),
    microPaths: [...input.microPaths].sort((left, right) => `${left.nodeId}:${left.id}`.localeCompare(`${right.nodeId}:${right.id}`)),
    completedMicroPathIds: [...input.completedMicroPathIds].sort(),
    assignments: [...input.assignments].sort((left, right) => `${left.nodeId}:${left.id}`.localeCompare(`${right.nodeId}:${right.id}`)),
    assignmentOutcomes: Object.fromEntries(Object.entries(input.assignmentOutcomes).sort(([left], [right]) => left.localeCompare(right))),
    mainlineNextAction: plan.nextAction,
    materials: [...input.materials].sort((left, right) => `${left.nodeId}:${left.id}`.localeCompare(`${right.nodeId}:${right.id}`))
  };
  const focusResult=await server.from("personal_learning_focus").select("assignment_id").eq("user_id",userId).eq("course_id",courseId).maybeSingle();
  const focus=dataOrThrow(focusResult.data,focusResult.error,"Learner course focus");
  const personalLearning=await readPersonalLearning(client,server,userId,courseId,personal,learningData,new Set(input.completedMicroPathIds),focus?.assignment_id ?? undefined);
  // Review prose belongs to the learner-facing response, not the decision log.
  const loggedPlans = personalLearning?.map(plan => {
    const copy = { ...plan };
    delete copy.recentReview;
    return copy;
  });
  const inputHash = createHash("sha256").update(JSON.stringify({ input: canonicalInput, states: learningData.states, personalLearning: loggedPlans, evidenceCutoff: learningData.cutoff, candidates, policy: policy.key, policyVersion: policy.version })).digest("hex");
  const decision = await recordNavigationDecision(server, {
    user_id: userId, course_id: courseId, policy_version: plan.policyVersion, input_hash: inputHash, path: plan.path, next_action: plan.nextAction, reason_code: plan.nextAction.reasonCode,
    recommendation_policy: policy.key, recommendation_version: policy.version, candidate_set: candidates,
    selected_action: selection.selectedAction, ...(loggedPlans ? { personal_learning: loggedPlans } : {}), state_snapshot: learningData.states, state_hash: learningData.stateHash,
    evidence_cutoff: learningData.cutoff, estimator_version: CRITERION_ESTIMATOR_VERSION
  });
  return {
    ...(personal.adoptedStudyPlan ? {adoptedStudyPlan:personal.adoptedStudyPlan} : {}),
    decisionId: text(decision, "id"), decidedAt: text(decision, "decided_at"), ...plan, nextActionSource,
    recommendationPolicy: policy.key, recommendationVersion: policy.version, candidates, selectedAction: selection.selectedAction,
    focusAssignmentId: focus?.assignment_id ?? undefined, personalLearning, criterionStates: learningData.states, stateHash: learningData.stateHash, evidenceCutoff: learningData.cutoff
  };
}
