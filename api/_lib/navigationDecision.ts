import {practiceStates,practiceFactsById} from "./platformPractice.js";
import {editionReadings} from "./platformReading.js";
import {learnerEdition} from "./platformEdition.js";
import {navigationFrontier} from "../../src/shared/learning/navigationEngine.js";
import {courseStatus,pointAction} from "../../src/shared/learning/courseFrontier.js";
import { planCPreview } from "./planCPreview.js";
import {courseMicroScope} from "./segmentMicro.js";
import {coursePositions} from "../../src/features/learning/state/pointProgress.js";
import {practiceCriterion} from "../../src/shared/learning/assignmentCompletion.js";
import {practicePlacement} from "../../src/shared/learning/practicePlacement.js";
import {assignmentFields,originalKnowledgeTargets} from "./practicePlacement.js";
import { readPersonalLearning } from "./personalLearning.js";
import { inspectPersonalCourseRoute, readPersonalCourseRoute } from "./personalCourseRoute.js";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabase } from "./supabase.js";
import { dataOrThrow } from "./query.js";
import { requirePublishedCourse } from "./courseMembership.js";
import { recommend } from "./recommendation.js";
import { readLearningData, readPathCriterionMappings } from "./learningData.js";
import { CRITERION_ESTIMATOR_VERSION } from "../../src/shared/learning/criterionState.js";
import type { ChapterSummary, NavigationAsset, NavigationEngineInput, NavigationKnowledgeStatus } from "../../src/shared/learning/navigation.js";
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
async function resolveNavigation<T extends Awaited<ReturnType<typeof inspectPersonalCourseRoute>>>(
  client:SupabaseClient,userId:string,courseId:string,readRoute:(client:SupabaseClient,userId:string,courseId:string)=>Promise<T>,
){
  const published=await requirePublishedCourse(client, courseId);
  const server = createServerSupabase();
  const enforceRequiredMicro=planCPreview();
  const edition=await learnerEdition(client,userId,courseId);
  const [personal, assignmentRows, assignmentCoverageRows, materialsRows, materialCoverageRows, dependencyRows, assignmentStateRows] = await Promise.all([
    readRoute(client, userId, courseId),
    edition ? edition.content.course_assignments : fetchAllNavigationRows(client.from("course_assignments").select(assignmentFields("id,display_order")).eq("course_id", courseId).order("display_order").order("id"), "Navigation Assignment lookup"),
    edition ? edition.content.assignment_coverages : fetchAllNavigationRows(client.from("assignment_coverages").select("id,assignment_id,node_id,required").eq("course_id", courseId).order("assignment_id").order("node_id").order("id"), "Navigation Assignment coverage lookup"),
    edition ? edition.content.materials : fetchAllNavigationRows(client.from("materials").select("id,display_order").eq("course_id", courseId).order("display_order").order("id"), "Navigation Materials order lookup"),
    edition ? edition.content.material_knowledge_coverages : fetchAllNavigationRows(client.from("material_knowledge_coverages").select("id,material_id,node_id").eq("course_id", courseId).order("material_id").order("node_id").order("id"), "Navigation Material lookup"),
    edition ? edition.content.assignment_dependencies : fetchAllNavigationRows(client.from("assignment_dependencies").select("source_assignment_id,target_assignment_id,strength").eq("course_id", courseId).order("id"), "Navigation Assignment dependencies"),
    practiceStates(client,userId,courseId,edition),
  ]);
  const { route, nodes, states } = personal;
  const nodeIds = route.orderedNodeIds;
  const {micro,microPaths,completedPaths}=await courseMicroScope(client,userId,courseId,nodeIds,edition?.revision);
  const revisionIds = nodes.map((row) => text(row, "current_revision_id"));
  const revisions = await fetchNavigationRowsByChunks(revisionIds, (chunk) => client.from("knowledge_node_revisions").select("id,title").in("id", chunk).order("id"), "Navigation Knowledge title lookup");
  const titleByRevision = new Map(revisions.map((row) => [text(row, "id"), text(row, "title")]));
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
  const assignmentStatuses = new Map(assignmentStateRows.map((row) => [text(row, "assignment_id"), text(row, "status")]));
  const facts=practiceFactsById(assignmentStateRows);
  for(const [id,status] of assignmentStatuses){
    if(status==="accepted")outcomes[id]="passed";
    if(status==="needs_revision")outcomes[id]="failed";
    if(status==="submitted")outcomes[id]="pending";
  }
  const tasks = assignmentRows.map(row=>({
    id:text(row,"id"), pointPlacement:practicePlacement(row.point_placement),
    completionCriterion:practiceCriterion(row.completion_criterion,facts[String(row.id)]), order:Number(row.display_order),
  }));
  const coverages = assignments.map(item=>({...item,assignmentId:item.id}));
  const knowledge = new Map(states.map(row=>[text(row,"node_id"),text(row,"status")]));
  const [readings,targetKnowledge]=await Promise.all([editionReadings(userId,edition),originalKnowledgeTargets(client,courseId,edition)]);
  const scope = coursePositions({actor:userId,release:courseId,revision:edition?.revision,editionMap:edition?.course_map,
    readings,targetKnowledge,ids:nodeIds,edges:route.prerequisiteEdges,knowledge,micro,
    assignments:tasks, coverages, statuses:assignmentStatuses,taskFacts:facts });
  const routeAssignments = projectRouteAssignments({
    orderedNodeIds: nodeIds,
    pendingMicroNodes:enforceRequiredMicro?new Set([...micro].filter(([,asset])=>asset.pendingRequired).map(([id])=>id)):undefined,
    accessiblePoints:scope.accessible,
    assignments: tasks.map(task=>({...task, assignmentId:task.id, title:task.id})),
    coverages,
    dependencies: dependencyRows.map((row) => ({ sourceAssignmentId: text(row, "source_assignment_id"), targetAssignmentId: text(row, "target_assignment_id"), strength: text(row, "strength") })),
    knowledgeStatuses: knowledge,
    assignmentStatuses,
    published: true
  });
  // A learner can have a learned knowledge node and a receipt whose basis
  // is still unknown. The legacy navigation path must also honor that wait.
  const scopedNodeIds=enforceRequiredMicro ? nodeIds : nodeIds.filter(id=>scope.positions.get(id)?.unverified);
  const input: NavigationEngineInput = {
    courseId,
    targetNodeIds: route.effectiveTargetNodeIds,
    personalRoute: { orderedNodeIds: route.orderedNodeIds, bridgeKnowledgeIds: route.bridgeKnowledgeIds },
    nodes: nodes.map(row => ({ id: text(row, "id"), title: titleByRevision.get(text(row, "current_revision_id")) ?? text(row, "id"), lessonOrder: 0, coverageOrder: 0 })),
    prerequisiteEdges: route.prerequisiteEdges,
    knowledgeStatuses: Object.fromEntries(states.map((row) => [text(row, "node_id"), text(row, "status") as NavigationKnowledgeStatus])),
    microPaths,enforceRequiredMicro,
    completedMicroPathIds: [...completedPaths],
    ...(enforceRequiredMicro || scopedNodeIds.length ? { coursePoints:Object.fromEntries(scopedNodeIds.map(id=>{
      const point=scope.positions.get(id)!;
      const {taskId,wait}=pointAction(point,scope.blocked.has(id),routeAssignments);
      const action=taskId ? routeAssignments.find(row=>row.assignmentId===taskId) : undefined;
      return [id,{inProgress:point.inProgress,readingDue:point.readingDue,nextTaskId:taskId,nextTaskCta:action?.eligibility.cta,wait,
        completed:point.complete,optional:point.optional,blockedBy:[...scope.sources.get(id)??[]].sort()}];
    })) } : {}),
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
  const selected = assignmentAction ? { ...basePlan, nextAction: assignmentAction } : basePlan;
  const revision = edition?.revision ?? published.revision;
  const plan = enforceRequiredMicro && typeof revision==="string" && revision ? {...selected,courseRevision:revision} : selected;
  const nextActionSource = assignmentAction ? "first_segment" as const : "navigation" as const;
  return {server,personal,input,learningData,policy,candidates,selection,plan,nextActionSource,enforceRequiredMicro,edition};
}

/** A card only previews a route. No initial version, decision or activity offer is issued. */
export async function inspectNavigation(client:SupabaseClient,userId:string,courseId:string){
  const {plan}=await resolveNavigation(client,userId,courseId,inspectPersonalCourseRoute);
  return plan;
}

/** Use the same published edition and existing personal scope for a single
 * chapter. An out-of-chapter prerequisite still constrains actions inside it. */
export async function inspectChapter(client:SupabaseClient,userId:string,courseId:string,chapterId:string):Promise<ChapterSummary|null>{
  if(!planCPreview())return null;
  const {plan,input,edition}=await resolveNavigation(client,userId,courseId,inspectPersonalCourseRoute);
  const chapter=edition ? edition.content.curriculum_chapters.find(row=>row.id===chapterId) :
    (await fetchAllNavigationRows(client.from("curriculum_chapters").select("id,title,display_order,outcome")
      .eq("course_id",courseId).eq("id",chapterId).order("id"),"Read chapter summary"))[0];
  if(!chapter || !plan.courseStatus)return null;
  const lessons=edition ? edition.content.curriculum_lessons.filter(row=>row.chapter_id===chapterId) :
    await fetchAllNavigationRows(client.from("curriculum_lessons").select("id")
      .eq("course_id",courseId).eq("chapter_id",chapterId).order("id"),"Read chapter lessons");
  const ids=new Set(lessons.map(lesson=>String(lesson.id)));
  const coverages=edition ? edition.content.curriculum_coverages.filter(row=>ids.has(String(row.lesson_id))) :
    await fetchNavigationRowsByChunks([...ids],batch=>client.from("curriculum_coverages").select("id,node_id")
      .eq("course_id",courseId).in("lesson_id",batch).order("id"),"Read chapter positions");
  const points=new Set(coverages.map(row=>String(row.node_id)));
  const path=plan.path.filter(item=>points.has(item.nodeId));
  const status=courseStatus(navigationFrontier(input,path));
  return {title:String(chapter.title),order:Number(chapter.display_order),
    ...(typeof chapter.outcome==="string" && chapter.outcome?{outcome:chapter.outcome}:{}),
    courseStatus:status,electiveCount:path.length-status.requiredCount};
}

export async function readNavigationDecision(client:SupabaseClient,userId:string,courseId:string){
  const {server,personal,input,learningData,policy,candidates,selection,plan,nextActionSource,enforceRequiredMicro}
    =await resolveNavigation(client,userId,courseId,readPersonalCourseRoute);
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
