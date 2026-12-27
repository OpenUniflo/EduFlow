import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from './http.js';
import { allRows, dataOrThrow } from './query.js';
import { requirePublishedCourse, requireMicroTeachingEligibility } from './courseMembership.js';
import { readActiveVersion, readRouteInput, readVersion } from './routePlanning.js';
import { buildCapabilityModel, planCourseRoute, PrerequisiteCycleError } from '../../src/shared/learning/routePlanning.js';
import { routeExecutionProgress, isRouteNodeRoot, runMatchesStep } from '../../src/shared/learning/routeExecution.js';
import { hasUnmetHardPrerequisite } from '../../src/shared/learning/teachingPrerequisites.js';
import { routeRelations } from '../../src/shared/learning/routePresentation.js';
import { evaluateAction, type EdgeAction, type CourseActionBinding, type ActionRun } from '../../src/features/actions/model.js';
import { readAssignmentEligibility, supportsActionPractice } from './assignmentEligibility.js';
export async function availableMicroPaths(client: SupabaseClient, courseId: string) {
  return allRows(client.from('micro_learning_paths').select('id,knowledge_id,course_id').eq('status', 'published').eq('mode', 'learn').order('id'), 'Action Micro paths').then(paths => paths.filter(path => path.course_id == null || path.course_id === courseId));
}
/** This identifies the persisted run to recheck. A retained scope by itself
 * never reopens a satisfied node for a new selection. */
export function executionScope(run:ActionRun) {
  if(run.assignment_id && ['selected','in_progress'].includes(run.status))
    return {practiceRunId:run.id,repeatedFromRunId:run.execution_snapshot?.repeatedFromRunId};
  return run.status==='in_progress' || run.execution_snapshot?.repeatedFromRunId ? true : undefined;
}

export async function requireActionExecution(client: SupabaseClient, userId: string, courseId: string, actionId: string,
  retainedScope?: string | boolean | {practiceRunId:string;repeatedFromRunId?:string|null}) {
  await requirePublishedCourse(client, courseId);
  const [actionResult, bindingResult, routeData] = await Promise.all([
    client.from('knowledge_edge_actions').select('*').eq('id', actionId).eq('status', 'active').maybeSingle(),
    client.from('course_action_bindings').select('*').eq('course_id', courseId).eq('action_id', actionId).maybeSingle(),
    readRouteInput(client, userId, courseId),
  ]);
  const action = dataOrThrow(actionResult.data, actionResult.error, 'Execution action') as EdgeAction & { updated_at: string } | null;
  if (!action) throw new ApiError(404, 'action_unavailable', '行动不可用。');
  const binding = dataOrThrow(bindingResult.data, bindingResult.error, 'Execution binding') as CourseActionBinding & { updated_at: string } | null;
  const edges = [...routeData.input.prerequisiteEdges.map(edge => ({ ...edge, relation: 'prerequisite' as const })), ...(routeData.input.enablesEdges ?? [])];
  const edge = edges.find(edge => edge.id === action.edge_id && routeData.input.nodeIds.includes(edge.source) && routeData.input.nodeIds.includes(edge.target));
  const targetId=action.node_id??edge?.target;
  const sourceId=edge?.source??null;
  if (!targetId || !routeData.input.nodeIds.includes(targetId)) throw new ApiError(422, 'action_outside_project', '该行动当前不在项目的真实能力关系中。');
  const version = await readActiveVersion(client, userId, courseId);
  if (version?.constraints.excludeNodeIds.some(id => id === sourceId || id === targetId)) throw new ApiError(422, 'action_excluded', '该关系的能力已从当前路线明确排除，请先调整路线。');
  const retained=typeof retainedScope==="object" ? retainedScope : undefined;
  if (!retainedScope || (retained && !retained.repeatedFromRunId)) {
    let model;
    try { model=buildCapabilityModel(routeData.input); }
    catch (error) { if (error instanceof PrerequisiteCycleError) throw new ApiError(422,'project_model_invalid','真实前置关系存在循环，请修正后再调整路线。'); throw error; }
    if (!routeData.input.currentNodeIds.includes(targetId) && (!model.orderedNodeIds.includes(targetId)
      || (sourceId && !model.orderedNodeIds.includes(sourceId))
      || model.disconnectedCourseKnowledgeIds.includes(targetId)
      || (action.edge_id&&!model.supportEdges.some(edge=>edge.id===action.edge_id)))) throw new ApiError(422,'action_outside_project','历史行动不属于当前已掌握能力到项目目标的有效路径，请先整理并重新采用路线。');
    const formal = version?.snapshot.executionSteps;
    const plan = version ? planCourseRoute(routeData.input, version.constraints) : null;
    if (formal !== undefined) {
      if (!version?.snapshot.valid || !formal.some(step=>runMatchesStep({edge_id:action.edge_id,node_id:action.node_id,action_id:actionId},step) && (action.node_id ? isRouteNodeRoot(action.node_id,version.snapshot,edges) : step.sourceNodeId===sourceId && step.targetNodeId===targetId))) throw new ApiError(422,'action_not_selected_in_route','该行动不是正式路线的已选方案，请在项目能力模型中调整并采用路线。');
    } else if (action.node_id || !plan?.valid || !routeRelations(plan.route, edges).some(relation => relation.id === edge?.id)) throw new ApiError(422, 'action_outside_route', '请先在个人路线中选择这条真实关系，再开始行动。');
  }
  if(action.node_id && (!version?.snapshot.valid || !isRouteNodeRoot(action.node_id,version.snapshot,edges))) throw new ApiError(422,'node_action_not_root','节点行动只能执行当前正式路线中的真实根能力。');
  const formal=version?.snapshot.executionSteps;
  const runs=formal ? await allRows(client.from('edge_action_runs').select('*').eq('user_id',userId).eq('course_id',courseId).order('id'),'Route execution progress') as ActionRun[] : [];
  const progress=formal ? routeExecutionProgress({userId,courseId,steps:formal,runs,acquiredNodeIds:routeData.input.currentNodeIds,facts:edges,selectedNodeIds:version?.snapshot.selectedNodeIds,selectedPrerequisiteEdges:version?.snapshot.prerequisiteEdges}) : null;
  const reachable=new Set(progress?.reachableNodeIds??routeData.input.currentNodeIds);
  const matching={edge_id:action.edge_id,node_id:action.node_id,action_id:actionId};
  const repeat=retainedScope && runs.some(run=>run.status==='completed'&&run.edge_id===action.edge_id&&
    (run.node_id??null)===(action.node_id??null)&&run.action_id===actionId);
  let resume=false;
  if(retained){
    const run=runs.find(r=>r.id===retained.practiceRunId);
    const frozen=run?.execution_snapshot;
    // Opening a new route revision does not move the original selection.
    // Validate its source separately from today's execution frontier.
    const origin=frozen?.routeVersionId && version && frozen.routeVersionId!==version.id
      ? await readVersion(client,userId,courseId,frozen.routeVersionId) : version;
    const prior=frozen?.repeatedFromRunId;
    const source=prior ? runs.some(old=>old.id===prior && old.status==='completed' &&
      old.user_id===userId && old.course_id===courseId && old.action_id===actionId &&
      (old.node_id??null)===(action.node_id??null) && old.edge_id===action.edge_id)
      : origin?.snapshot.executionSteps?.some(step=>runMatchesStep(matching,step) &&
          (action.node_id ? true : step.sourceNodeId===sourceId && step.targetNodeId===targetId));
    if(!run || run.user_id!==userId || run.course_id!==courseId || run.execution_version!==2 ||
      !['selected','in_progress'].includes(run.status) || (run.status==='in_progress' && !run.started_at) ||
      run.action_id!==actionId || run.edge_id!==action.edge_id || run.micro_path_id!=null ||
      action.type!=='practice_task' || (run.node_id??null)!==(action.node_id??null) ||
      !binding?.available || !binding.assignment_id || run.binding_id!==binding.id || run.assignment_id!==binding.assignment_id ||
      !version?.snapshot.valid || !frozen?.routeVersionId || frozen.sourceId!==sourceId || frozen.targetId!==targetId ||
      !origin?.snapshot.valid || !origin.snapshot.executionSteps || !formal || !source ||
      origin.id!==frozen.routeVersionId || (origin.id!==version.id && (
        origin.userId!==userId || origin.courseId!==courseId || origin.routeId!==version.routeId ||
        !(origin.versionNumber<version.versionNumber))) ||
      (prior??null)!==(retained.repeatedFromRunId??null) ||
      frozen.action?.id!==actionId || !action.updated_at || frozen.action.updated_at!==action.updated_at ||
      frozen.binding?.id!==binding.id || frozen.binding.assignment_id!==binding.assignment_id ||
      !binding.updated_at || frozen.binding.updated_at!==binding.updated_at)
      throw new ApiError(409,'action_executor_changed','行动、资源绑定或正式路线版本已变化，请重新核对。');
    resume=Boolean(action.node_id && run.status==='in_progress');
  }
  const frontier=resume?progress?.orderedNodeStepIndexes:progress?.availableStepIndexes;
  if(progress && !repeat && !frontier?.some(index=>runMatchesStep(matching,formal![index])))
    throw new ApiError(409,'route_step_not_available','请先完成同一范围的前序行动或形成起点能力。已完成行动请使用再次执行。');
  // Hard incoming facts remain AND gates for a retained formal route too; the
  // execution frontier only knows the chosen Step source, not every sibling.
  if (hasUnmetHardPrerequisite(targetId,reachable,routeData.input.prerequisiteEdges)) throw new ApiError(422,'target_prerequisite_required','请先形成目标能力的必要前置。');
  const cost = evaluateAction(action, { sourceId, acquiredIds: new Set(routeData.input.currentNodeIds), routeExecutionReachableIds:reachable, binding: binding ?? undefined });
  if (!cost.available) throw new ApiError(422, 'action_conditions_unmet', cost.reasons.filter(reason => reason.code !== 'time' && reason.code !== 'difficulty').map(reason => reason.message).join('；'));
  let microPathId: string | null = null;
  if (action.type === 'micro_learning') {
    const paths = await availableMicroPaths(client, courseId);
    const path = paths.find(path => path.id === binding?.micro_path_id && path.knowledge_id === targetId);
    if (!path) throw new ApiError(422, 'action_micro_unavailable', '该能力尚无已发布的小练习内容，请选择其他行动。');
    // Existing Micro authority owns teaching eligibility; never initialize a route from Action execution.
    if (!await readActiveVersion(client, userId, courseId)) throw new ApiError(409, 'route_not_initialized', '请先打开课程路线。');
    if(formal) { /* Formal Action authority already validated the exact Step and local order. */ }
    else await requireActionMicroEligibility(client, userId, courseId, targetId, Boolean(retainedScope));
    microPathId = String(path.id);
  } else {
    if (!binding?.assignment_id || binding.micro_path_id) throw new ApiError(422, 'action_assignment_unavailable', '该行动尚未绑定具体实践任务，请选择其他行动。');
    const assignmentResult = await client.from('course_assignments').select('mode,experience,output_contract').eq('course_id', courseId).eq('id', binding.assignment_id).maybeSingle();
    const assignment = dataOrThrow(assignmentResult.data, assignmentResult.error, 'Assignment executor');
    if (!supportsActionPractice(assignment)) throw new ApiError(422, 'action_assignment_unavailable', '该任务暂不支持从关系行动启动，请使用课程实践任务入口。');
    const coverageResult = await client.from('assignment_coverages').select('node_id').eq('course_id', courseId).eq('assignment_id', binding.assignment_id).eq('node_id', targetId).maybeSingle();
    if (!dataOrThrow(coverageResult.data, coverageResult.error, 'Action Assignment target coverage')) throw new ApiError(422, 'action_assignment_unavailable', '绑定实践任务未覆盖该关系的目标能力。');
    const { eligibility } = await readAssignmentEligibility(client, userId, courseId, binding.assignment_id, { targetId: targetId, status: 'not_started', reachableNodeIds:[...reachable] });
    if (eligibility.reason) throw new ApiError(422, 'action_assignment_prerequisite', eligibility.reason);
  }
  return { action, binding, edge, cost, microPathId, routeVersionId: version?.id ?? null, executionReachableNodeIds:[...reachable] };
}

/** A retained execution may review an acquired target pruned from today's candidate
 * model. This teaching scope does not change a formal route or bypass an exclusion. */
export async function requireActionMicroEligibility(client: SupabaseClient, userId: string, courseId: string, nodeId: string, retained: boolean, runId?:string) {
  if(runId) {
    const result=await client.from('edge_action_runs').select('*').eq('id',runId).eq('user_id',userId).eq('course_id',courseId).maybeSingle();
    const run=dataOrThrow(result.data,result.error,'Micro Action eligibility') as ActionRun|null;
    if(!run || run.execution_snapshot.targetId!==nodeId || !['selected','in_progress','completed'].includes(run.status)) throw new ApiError(404,'micro_action_unavailable','小练习执行上下文不可用。');
    if(run.status!=='completed') await requireActionExecution(client,userId,courseId,run.action_id,run.status==='in_progress'||run.execution_snapshot.repeatedFromRunId?true:undefined);
    const version=await readActiveVersion(client,userId,courseId);
    if(version?.snapshot.executionSteps!==undefined) return {...version.snapshot,activeVersionId:version.id};
  }
  if (retained) {
    const [data, version] = await Promise.all([readRouteInput(client, userId, courseId), readActiveVersion(client, userId, courseId)]);
    if (version && data.input.nodeIds.includes(nodeId) && data.input.currentNodeIds.includes(nodeId) && !version.constraints.excludeNodeIds.includes(nodeId)) {
      const plan = planCourseRoute(data.input, version.constraints);
      if (plan.valid) return { ...plan.route, selectedNodeIds: [...new Set([...plan.route.selectedNodeIds, nodeId])], activeVersionId: version.id };
    }
  }
  return requireMicroTeachingEligibility(client, userId, courseId, nodeId);
}

/** Action identity is untrusted until owner, course, executor and current facts agree. */
export async function requireAssignmentActionRun(client: SupabaseClient, userId: string, courseId: string, assignmentId: string, runId: string) {
  const result = await client.from('edge_action_runs').select('*').eq('id', runId).eq('user_id', userId).eq('course_id', courseId).eq('assignment_id', assignmentId).maybeSingle();
  const run = dataOrThrow(result.data, result.error, 'Assignment execution context') as ActionRun | null;
  if (!run || run.execution_version !== 2 || !['selected', 'in_progress', 'completed'].includes(run.status)) throw new ApiError(404, 'action_run_unavailable', '该实践任务执行记录不可用。');
  let executionReachableNodeIds:readonly string[]=[];
  let activeRouteVersionId:string|null=null;
  // Completed runs remain readable even after route/content changes.
  if (run.status !== 'completed') {
    const context = await requireActionExecution(client, userId, courseId, run.action_id, executionScope(run));
    executionReachableNodeIds=context.executionReachableNodeIds;
    activeRouteVersionId=context.routeVersionId;
    if (context.binding?.assignment_id !== assignmentId) throw new ApiError(409, 'action_executor_changed', '行动绑定已变化，请重新选择。');
  }
  return {...run,executionReachableNodeIds,activeRouteVersionId};
}
