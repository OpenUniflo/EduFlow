import { issuedMicroAccess } from "../_lib/issuedMicroAccess.js";
import {issuedMicro,permitsIssuedPath} from "../_lib/issuedMicro.js";
import { currentMicroProgress } from "../_lib/currentMicro.js";
import { planCPreview } from "../_lib/planCPreview.js";
import { z } from "zod";
import { learningDataHash, readLearningData } from "../_lib/learningData.js";
import { requireActionMicroEligibility } from '../_lib/edgeActionRuns.js';
import { CRITERION_ESTIMATOR_VERSION, type CriterionReference } from "../../src/shared/learning/criterionState.js";
import { decodeLearningContent } from "../../src/shared/content/richText.js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createOptionalUserSupabase, createServerSupabase } from "../_lib/supabase.js";
import { ApiError, handleApi, json, methodNotAllowed } from "../_lib/http.js";
import { allRows, dataOrThrow } from "../_lib/query.js";
import { requireCourseKnowledge, requireMicroTeachingEligibility, requirePersonalCourseRouteKnowledge } from "../_lib/courseMembership.js";
import { h5pRevision, matchesH5pRevision, h5pCompletionPasses, nativeInteractionCorrect, parseH5PCompletion, type NativeAnswer } from "../_lib/microInteraction.js";

type Row = Record<string, unknown>;

function indexRows(rows: Row[], column: string) {
  const grouped = new Map<string, Row[]>();
  for (const row of rows) {
    const id = text(row, column);
    const group = grouped.get(id);
    if (group) group.push(row);
    else grouped.set(id, [row]);
  }
  return grouped;
}
const value = (row: Row, field: string) => row[field];
const text = (row: Row, field: string) => String(value(row, field));
const optionalText = (row: Row, field: string) => value(row, field) == null ? undefined : String(value(row, field));

const object = (candidate: unknown): Record<string, unknown> | null => candidate && typeof candidate === "object" && !Array.isArray(candidate) ? candidate as Record<string, unknown> : null;

function mapProgress(row: Row) {
  return { pathId: text(row, "path_id"), status: text(row, "status"), currentUnitId: optionalText(row, "current_unit_id"), currentStepId: optionalText(row, "current_step_id"), startedAt: optionalText(row, "started_at"), completedAt: optionalText(row, "completed_at"), updatedAt: text(row, "updated_at") };
}

function mapPath(path:Row, unitsByPath:Map<string,Row[]>, stepsByUnit:Map<string,Row[]>, references?:Map<string,Row[]>) {
  return {
    ...(path.class_edition===true ? {classEdition:true} : {}),
    revision: Number(path.revision),
    referenceCourseIds: (references?.get(text(path,"id")) ?? []).map(ref => String(ref.course_id)),
    id: text(path, "id"), knowledgeId: text(path, "knowledge_id"), courseId: optionalText(path, "course_id"), scope: text(path, "scope"), title: text(path, "title"), description: optionalText(path, "description"), mode: text(path, "mode"), estimatedMinutes: Number(value(path, "estimated_minutes")), required: Boolean(value(path, "required")), status: text(path, "status"),
    units: (unitsByPath.get(text(path,"id")) ?? []).map((unit) => ({
      id: text(unit, "id"), pathId: text(unit, "path_id"), title: text(unit, "title"), description: optionalText(unit, "description"), position: Number(value(unit, "position")), estimatedMinutes: Number(value(unit, "estimated_minutes")), required: Boolean(value(unit, "required")),
      steps: (stepsByUnit.get(text(unit,"id")) ?? []).map((step) => ({ id: text(step, "id"), kind: text(step, "kind"), title: text(step, "title"), body: decodeLearningContent(value(step, "content")), interaction: value(step, "interaction") ?? undefined, successFeedback: decodeLearningContent(value(step, "success_feedback")) ?? undefined, retryFeedback: decodeLearningContent(value(step, "retry_feedback")) ?? undefined, transition: value(step, "transition") ?? undefined }))
    }))
  };
}

// Explicit version mismatches require a new visit. A database retry keeps
// the same event and grant, including when contention interrupted the write.
function checkMicroContention(error:{code:string;message:string}|null) {
  if(error && (["40P01","55P03"].includes(error.code) ||
      error.code==="40001" && !["micro_content_changed","class_micro_revision_changed","route_version_conflict"].includes(error.message)))
    throw new ApiError(409,"micro_write_retry","学习记录暂未保存，请稍后重试。",{retryable:true});
}

const classRequest=z.object({
  classAccessId:z.string().startsWith("access-").max(64), course:z.string().min(1).max(256),
  pathId:z.string().min(1).max(256), revision:z.number().int().positive(),
  actionRunId:z.never().optional(), decisionId:z.never().optional(), choiceId:z.never().optional()
});

export default handleApi(async (request: VercelRequest, response: VercelResponse) => {
  const { client, user } = await createOptionalUserSupabase(request);
  async function explicitAccess(course:unknown,revision:unknown) {
    if(request.body?.classAccessId===undefined)return null;
    if(!planCPreview() || !user)throw new ApiError(403,"class_micro_unavailable","请从获准的班级课程重新打开小练习。");
    const scope=classRequest.parse({...request.body,course,revision});
    return issuedMicroAccess(createServerSupabase(),user.id,scope.course,scope.pathId,scope.revision,scope.classAccessId);
  }
  async function authorizePath(course:string,point:string,path:string,revision:number,issued:boolean,mode:unknown,observation=false) {
    if(!user)throw new ApiError(401,"unauthorized","请先登录。");
    if(issued && planCPreview())return issuedMicroAccess(createServerSupabase(),user.id,course,path,revision,undefined,point);
    if(planCPreview() && mode==="learn"){
      const scope=(await issuedMicro(client,user.id,course)).find(row=>row.pointId===point);
      if(!permitsIssuedPath(scope,path,revision))
        throw new ApiError(409,"micro_edition_changed","这份小练习不属于当前可用的课程版本。");
    }
    if(observation) {
      if(planCPreview())await requirePersonalCourseRouteKnowledge(client,user.id,course,point);
      else await requireCourseKnowledge(client,course,point);
      return null;
    }
    return requireMicroTeachingEligibility(client,user.id,course,point);
  }
  if (request.method === "POST" && request.body?.action === "observe-step") {
    if (!user) throw new ApiError(401,"unauthorized","A valid session is required");
    const event = z.object({expectedUserId:z.uuid().optional(),clientAt:z.iso.datetime().optional(),activeMs:z.number().int().nonnegative().optional(),eventId:z.uuid(),choiceId:z.uuid().optional(),visitId:z.uuid(),ordinal:z.number().int().nonnegative(),
      courseId:z.string().max(256).optional(),pathId:z.string().max(256),stepId:z.string().max(256),
      revision:z.number().int().positive(),visibleMs:z.number().int().min(0).max(2147483647),
      kind:z.enum(["enter","hidden","resume","explanation","leave"])}).parse(request.body);
    if (event.expectedUserId && event.expectedUserId !== user.id) throw new ApiError(403,"observation_owner_changed","学习账号已切换");
    if (event.activeMs !== undefined && event.activeMs > event.visibleMs) throw new ApiError(400,"invalid_active_time","活跃时长超出可见时长");
    const explicit=await explicitAccess(event.courseId,event.revision);
    const path = await client.from(!explicit && planCPreview()?"learner_micro_paths":"micro_learning_paths").select("course_id,knowledge_id,class_edition,mode").eq("status","published")
      .eq("id",event.pathId).eq("revision",event.revision).maybeSingle();
    const source = dataOrThrow(path.data,path.error,"Observation resource");
    if (!source) throw new ApiError(404,"path_unavailable","Unavailable activity");
    const courseId = event.courseId ?? source.course_id;
    if(explicit && (source.knowledge_id!==explicit.selectedNodeIds[0] || (source.course_id??undefined)!==explicit.sourceCourseId))
      throw new ApiError(403,"class_micro_unavailable","请核对班级发放的学习点。");
    const allowed=explicit ?? (courseId ? await authorizePath(courseId,source.knowledge_id,event.pathId,event.revision,source.class_edition===true,source.mode,true) : null);
    if (source.course_id && courseId !== source.course_id) {
      const ref = await client.from("personal_course_micro_references").select("id")
        .eq("id",event.pathId).eq("course_id",courseId).eq("owner_user_id",user.id).maybeSingle();
      if (!dataOrThrow(ref.data,ref.error,"Resource reference")) throw new ApiError(404,"reference_unavailable","Unavailable reference");
    }
    const step = await client.from("micro_steps").select("id,micro_units!inner(path_id)").eq("id",event.stepId)
      .eq("micro_units.path_id",event.pathId).maybeSingle();
    if (!dataOrThrow(step.data,step.error,"Observation step")) throw new ApiError(404,"step_unavailable","Unavailable step");
    const result = await createServerSupabase().from("learning_step_observations").upsert({
      user_id:user.id,class_access_id:explicit || source.class_edition ? allowed?.activeVersionId : null,choice_id:event.choiceId,event_id:event.eventId,visit_id:event.visitId,ordinal:event.ordinal,course_id:courseId,
      path_id:event.pathId,path_revision:event.revision,step_id:event.stepId,kind:event.kind,visible_ms:event.visibleMs,client_at:event.clientAt,active_ms:event.activeMs
    },{onConflict:"user_id,event_id",ignoreDuplicates:true});
    checkMicroContention(result.error);
    if(result.error?.code==="23505")throw new ApiError(409,"observation_conflict","这条学习记录已用于不同的学习范围。");
    if (result.error?.code === "42501") {
      if (event.choiceId && !explicit && !source.class_edition)
        throw new ApiError(409,"activity_choice_mismatch","活动选择与该资源不匹配。");
      throw new ApiError(403,"observation_access_changed","本次小练习的学习权限已变化，请从原课程重新打开。");
    }
    dataOrThrow(result.data,result.error,"Step observation"); json(response,200,{recorded:true});return;
  }
  if (request.method === "GET" && request.query.view === "learning-data") {
    if (!user) throw new ApiError(401, "unauthorized", "A valid session is required");
    const cutoff = request.query.throughSequence === undefined ? undefined : Number(request.query.throughSequence);
    if (cutoff !== undefined && (!Number.isSafeInteger(cutoff) || cutoff < 0)) throw new ApiError(400, "invalid_cutoff", "Invalid evidence cutoff");
    if (request.query.decisionId !== undefined) {
      const parsed = z.uuid().safeParse(request.query.decisionId);
      if (!parsed.success) throw new ApiError(400,"invalid_decision_id","Invalid decision identity");
      const result=await client.from("navigation_decisions").select("*").eq("id",parsed.data).eq("user_id",user.id).maybeSingle();
      const decision=dataOrThrow(result.data as Row|null,result.error,"Historical decision lookup");
      if (!decision) throw new ApiError(404,"decision_not_found","Decision unavailable");
      if (decision.estimator_version!==CRITERION_ESTIMATOR_VERSION||!Array.isArray(decision.state_snapshot)) throw new ApiError(422,"unsupported_state_version","Decision has no supported historical state");
      const refs=(decision.state_snapshot as CriterionReference[]).map(item=>({criterionId:item.criterionId,version:item.version}));
      const replay=await readLearningData(client,user.id,undefined,cutoff??Number(decision.evidence_cutoff),refs);
      if (cutoff===undefined && replay.stateHash!==decision.state_hash) throw new ApiError(409,"state_replay_mismatch","Historical evidence does not reproduce the saved state");
      json(response,200,{...replay,decision});return;
    }
    json(response, 200, await readLearningData(client, user.id, undefined, cutoff));
    return;
  }
  if (request.method === "GET") {
    const [paths, units, steps, pathProgress, unitProgress, refs, issued] = await Promise.all([
      allRows(client.from(planCPreview()?"learner_micro_paths":"micro_learning_paths").select("*").eq("status","published").order("id"), "Micro paths query"),
      allRows(client.from("micro_units").select("*").order("path_id").order("position").order("id"), "Micro units query"),
      allRows(client.from("micro_steps").select("*").order("unit_id").order("position").order("id"), "Micro steps query"),
      user ? allRows(client.from("user_micro_path_progress").select("*").eq("user_id",user.id).order("path_id"), "Micro path progress query") : [],
      user ? allRows(client.from("user_micro_unit_progress").select("*").eq("user_id",user.id).order("unit_id"), "Micro unit progress query") : [],
      user ? allRows(client.from("personal_course_micro_references").select("course_id,id").eq("owner_user_id",user.id).order("course_id").order("id"), "Personal course resources") : [],
      user ? issuedMicro(client,user.id) : []
    ]);
    const unitsByPath = indexRows(units, "path_id");
    const stepsByUnit = indexRows(steps, "unit_id");
    const references = indexRows(refs, "id");
    if(user && planCPreview()) await currentMicroProgress(createServerSupabase(),user.id,pathProgress,unitProgress);
    json(response, 200, {
      ...(planCPreview() ? {viewer:user?.id??null,issued} : {}),
      paths: paths.map(path=>mapPath(path,unitsByPath,stepsByUnit,references)),
      pathProgress: pathProgress.map(mapProgress),
      unitProgress: unitProgress.map((row) => ({ unitId: text(row, "unit_id"), pathId: text(row, "path_id"), status: text(row, "status"), currentStepId: optionalText(row, "current_step_id"), completedStepIds: value(row, "completed_step_ids") ?? [], startedAt: optionalText(row, "started_at"), completedAt: optionalText(row, "completed_at"), updatedAt: text(row, "updated_at") }))
    });
    return;
  }
  if (request.method !== "POST") return methodNotAllowed(response, ["GET", "POST"]);
  const body = request.body as { expectedUserId?:string|null; expectedRevision?:number; action?: string; pathId?: string; unitId?: string; stepId?: string; submission?: unknown; answer?: NativeAnswer; contentRef?: string; contextCourseId?: string; idempotencyKey?: string; decisionId?: string; clientDurationMs?: number; actionRunId?: string };
  if (!body.action) throw new ApiError(400, "invalid_micro_action", "action is required");
  if(body.expectedUserId!==undefined && body.expectedUserId!==(user?.id??null))
    throw new ApiError(403,"learning_owner_changed","学习账号已切换，请重新打开小练习。");
  const explicit=await explicitAccess(body.contextCourseId,body.expectedRevision);
  if(body.action==="resolve-h5p-content") {
    if(explicit)throw new ApiError(400,"invalid_h5p_request","班级互动应从对应的学习步骤打开。");
    if(!body.contentRef)throw new ApiError(400,"invalid_h5p_request","contentRef is required");
    const contentResult=await client.from("h5p_contents").select("*").eq("id",body.contentRef).eq("status","published").maybeSingle();const content=dataOrThrow(contentResult.data as Row|null,contentResult.error,"H5P authoring content lookup");
    if(!content)throw new ApiError(404,"h5p_content_unavailable","H5P content is unavailable");const {data:publicAsset}=client.storage.from("micro-h5p").getPublicUrl(text(content,"storage_path"));
    json(response,200,{id:text(content,"id"),title:text(content,"title"),contentType:text(content,"content_type"),libraryName:text(content,"library_name"),libraryVersion:`${text(content,"library_major")}.${text(content,"library_minor")}`,contentUrl:publicAsset.publicUrl,completionPolicy:text(content,"completion_policy")});return;
  }
  if (!body.pathId) throw new ApiError(400, "invalid_micro_action", "pathId is required");
  // Class grants are verified independently of a different platform edition.
  // Fetch only this authorized row through the learner's own RLS policies.
  const pathResult = await client.from(!explicit && planCPreview()?"learner_micro_paths":"micro_learning_paths").select("*").eq("id", body.pathId).eq("status", "published").maybeSingle();
  const path = dataOrThrow(pathResult.data as Row | null, pathResult.error, "Micro path lookup");
  if (!path) throw new ApiError(404, "micro_path_not_found", "Micro Learning path is unavailable");
  if(body.expectedRevision!==undefined && body.expectedRevision!==Number(path.revision))
    throw new ApiError(409,"micro_content_changed","小练习版本已变更，请重新打开学习点。");
  if(explicit && (path.knowledge_id!==explicit.selectedNodeIds[0] || optionalText(path,"course_id")!==explicit.sourceCourseId))
    throw new ApiError(403,"class_micro_unavailable","请核对班级发放的学习点。");
  if(body.action==="read-class-path"){
    const allowed=explicit ?? (user && planCPreview() && path.class_edition===true &&
        body.contextCourseId===path.course_id && body.expectedRevision===path.revision
      ? await issuedMicroAccess(createServerSupabase(),user.id,text(path,"course_id"),body.pathId,Number(path.revision),undefined,text(path,"knowledge_id"))
      : null);
    if(!allowed || !user)throw new ApiError(403,"class_micro_unavailable","请选择已获权的班级课程。");
    const units=await allRows(client.from("micro_units").select("*").eq("path_id",body.pathId).eq("required",true).order("position").order("id"),"Class Micro units");
    const steps=await allRows(client.from("micro_steps").select("*,micro_units!inner(path_id,required)").eq("micro_units.path_id",body.pathId).eq("micro_units.required",true)
      .order("unit_id").order("position").order("id"),"Class Micro steps");
    const item=mapPath(path,indexRows(units,"path_id"),indexRows(steps,"unit_id"));
    if(!item.units.length || item.units.some(unit=>!unit.steps.length))
      throw new ApiError(404,"class_micro_unavailable","指定版本的学习步骤不可用。");
    json(response,200,{viewer:user.id,path:item,classAccessId:"access-"+allowed.activeVersionId});
    return;
  }
  const now = new Date().toISOString();
  if (body.action === "resolve-h5p") {
    if(!explicit && planCPreview() && path.class_edition)
      await authorizePath(text(path,"course_id"),text(path,"knowledge_id"),body.pathId,Number(path.revision),true,path.mode);
    if (!body.unitId || !body.stepId || !body.contentRef) throw new ApiError(400, "invalid_h5p_request", "H5P step identity and contentRef are required");
    const [unitLookup, stepLookup, contentLookup] = await Promise.all([
      client.from("micro_units").select("id,required").eq("id", body.unitId).eq("path_id", body.pathId).maybeSingle(),
      client.from("micro_steps").select("interaction").eq("id", body.stepId).eq("unit_id", body.unitId).maybeSingle(),
      client.from("h5p_contents").select("*").eq("id", body.contentRef).eq("status", "published").maybeSingle()
    ]);
    const unit = dataOrThrow(unitLookup.data as Row | null, unitLookup.error, "H5P unit lookup");
    const step = dataOrThrow(stepLookup.data as Row | null, stepLookup.error, "H5P step lookup");
    const content = dataOrThrow(contentLookup.data as Row | null, contentLookup.error, "H5P content lookup");
    const interaction = object(step?.interaction);
    if (!unit || !step || (explicit || path.class_edition) && !unit.required || interaction?.type !== "h5p" || interaction.contentRef !== body.contentRef) throw new ApiError(404, "h5p_step_not_found", "H5P content is not attached to this Micro step");
    if (!content) throw new ApiError(404, "h5p_content_unavailable", "H5P content is unavailable");
    const storagePath = text(content, "storage_path");
    const { data: publicAsset } = client.storage.from("micro-h5p").getPublicUrl(storagePath);
    json(response, 200, { id: text(content,"id"), title: text(content,"title"), contentType: text(content,"content_type"), libraryName: text(content,"library_name"), libraryVersion: `${text(content,"library_major")}.${text(content,"library_minor")}`, contentUrl: publicAsset.publicUrl, completionPolicy: text(content,"completion_policy"), ...(planCPreview() ? h5pRevision(content) : {}) });
    return;
  }
  async function requireReference(context: string) {
    if (user) {
      const result = await client.from("personal_course_micro_references").select("id")
        .eq("owner_user_id",user.id).eq("course_id",context).eq("id",body.pathId).maybeSingle();
      if (dataOrThrow(result.data,result.error,"Personal course resource")) return;
    }
    throw new ApiError(400,"micro_context_mismatch","该活动不属于当前课程。");
  }
  if (body.action === "start") {
    const pathCourseId = optionalText(path, "course_id");
    const effectiveCourse = body.contextCourseId ?? pathCourseId;
    if(user && body.actionRunId && effectiveCourse) {
      const run=await client.from('edge_action_runs').select('id').eq('id',body.actionRunId).eq('user_id',user.id).eq('course_id',effectiveCourse).eq('micro_path_id',body.pathId).maybeSingle();
      if(!dataOrThrow(run.data,run.error,'Micro Action start')) throw new ApiError(404,'micro_action_unavailable','小练习执行记录不匹配。');
    }
    const authorization = user && effectiveCourse ? body.actionRunId ? await requireActionMicroEligibility(client,user.id,effectiveCourse,text(path,"knowledge_id"),true,body.actionRunId) : explicit ?? await authorizePath(effectiveCourse,text(path,"knowledge_id"),body.pathId,Number(path.revision),path.class_edition===true,path.mode) : null;
    if (body.contextCourseId) {
      if (!user) await requireCourseKnowledge(client, body.contextCourseId, text(path, "knowledge_id"));
      if (pathCourseId && pathCourseId !== body.contextCourseId) await requireReference(body.contextCourseId);

    } else if (pathCourseId) {
      if (!user) await requireCourseKnowledge(client, pathCourseId, text(path, "knowledge_id"));

    }
    const firstUnitResult = await client.from("micro_units").select("*").eq("path_id", body.pathId).order("position").limit(1).maybeSingle();
    const firstUnit = dataOrThrow(firstUnitResult.data as Row | null, firstUnitResult.error, "Micro first unit lookup");
    const firstStepResult = firstUnit ? await client.from("micro_steps").select("id").eq("unit_id", text(firstUnit, "id")).order("position").limit(1).maybeSingle() : null;
    const firstStep = firstStepResult ? dataOrThrow(firstStepResult.data as Row | null, firstStepResult.error, "Micro first step lookup") : null;
    if (!user) {
      json(response, 200, { progress: { pathId: body.pathId, status: "in_progress", currentUnitId: firstUnit ? text(firstUnit, "id") : undefined, currentStepId: firstStep ? text(firstStep, "id") : undefined, startedAt: now, updatedAt: now } });
      return;
    }
    const started = await createServerSupabase().rpc("start_micro_for_route_v2", {
      p_user_id: user.id, p_path_id: body.pathId, p_context_course_id: effectiveCourse ?? null,
      p_expected_version_id: authorization?.activeVersionId ?? null, p_route_node_ids: authorization?.selectedNodeIds ?? null,
    });
    if (started.error?.code === "PT409") throw new ApiError(409, "route_version_conflict", "路线已更新，请重新载入。");
    if (started.error?.code === "42501") throw new ApiError(403, "teaching_prerequisite_required", "当前路线或必须前置不允许开始学习。");
    const progress = dataOrThrow(started.data as Row | null, started.error, "Atomic Micro start");
    if(planCPreview())await currentMicroProgress(createServerSupabase(),user.id,[progress]);
    json(response, 200, { progress: mapProgress(progress) });
    return;
  }
  if (body.action !== "complete-step" || !body.unitId || !body.stepId) throw new ApiError(400, "invalid_micro_action", "Unsupported Micro action");
  const [unitResult, stepResult] = await Promise.all([
    client.from("micro_units").select("*").eq("id", body.unitId).eq("path_id", body.pathId).maybeSingle(),
    client.from("micro_steps").select("*").eq("id", body.stepId).eq("unit_id", body.unitId).maybeSingle()
  ]);
  const unit = dataOrThrow(unitResult.data as Row | null, unitResult.error, "Micro unit lookup");
  const step = dataOrThrow(stepResult.data as Row | null, stepResult.error, "Micro step lookup");
  if (!unit || !step) throw new ApiError(404, "micro_step_not_found", "Micro step is unavailable");
  const pathCourseId=optionalText(path,"course_id");
  const effectiveCourseId = body.contextCourseId ?? pathCourseId;
  let authorization: {activeVersionId:string|null;selectedNodeIds:readonly string[]} | null = null;
  if (effectiveCourseId) {
    if (user && body.actionRunId) {
      const runResult = await client.from('edge_action_runs').select('id').eq('id', body.actionRunId).eq('user_id', user.id).eq('course_id', effectiveCourseId).eq('micro_path_id', body.pathId).maybeSingle();
      if (!dataOrThrow(runResult.data, runResult.error, 'Micro action context')) throw new ApiError(404, 'micro_action_unavailable', '该小练习执行记录不存在。');
      authorization = await requireActionMicroEligibility(client, user.id, effectiveCourseId, text(path, 'knowledge_id'), true, body.actionRunId);
    } else if (user) authorization = explicit ?? await authorizePath(effectiveCourseId,text(path,"knowledge_id"),body.pathId,Number(path.revision),path.class_edition===true,path.mode);
    else await requireCourseKnowledge(client, effectiveCourseId, text(path, "knowledge_id"));
    if(pathCourseId && pathCourseId !== effectiveCourseId) await requireReference(effectiveCourseId!);
  }
  const interaction = object(value(step, "interaction"));
  let correct = true;
  if (interaction?.type === "h5p") {
    const completion = parseH5PCompletion(body.submission);
    if (!completion) throw new ApiError(400, "invalid_h5p_completion", "H5P completion payload is invalid");
    if (completion.contentRef !== interaction.contentRef) throw new ApiError(400, "h5p_content_mismatch", "H5P completion does not match this Micro step");
    const contentResult = await client.from("h5p_contents").select("id,completion_policy,revision,package_sha256").eq("id", completion.contentRef).eq("status", "published").maybeSingle();
    const content = dataOrThrow(contentResult.data as Row | null, contentResult.error, "H5P completion content lookup");
    if (!content) throw new ApiError(404, "h5p_content_unavailable", "H5P content is unavailable");
    if(user && planCPreview() && !matchesH5pRevision(body.submission,content))
      throw new ApiError(409,"h5p_version_changed","互动内容版本已变化或缺少版本信息，请刷新后重试。");
    const policy = (interaction.completionPolicy ?? value(content,"completion_policy")) as "completed"|"passed";
    if (interaction.completionPolicy && interaction.completionPolicy !== value(content,"completion_policy")) throw new ApiError(409, "h5p_policy_mismatch", "H5P completion policy does not match published content");
    correct = h5pCompletionPasses(completion,policy);
  } else correct = nativeInteractionCorrect(interaction, body.submission === undefined ? body.answer : body.submission as NativeAnswer);
  if (!user) { json(response, 200, { correct, completed: false }); return; }
  const metadata = z.object({ visitId:z.uuid().optional(),choiceId:z.uuid().optional(),hintSeen:z.boolean().optional(),idempotencyKey: z.string().min(8).max(160).optional(), decisionId: z.uuid().optional(), actionRunId: z.uuid().optional(),
    clientDurationMs: z.number().int().min(0).max(86400000).optional() }).safeParse(body);
  if (!metadata.success) throw new ApiError(400, "invalid_attempt_metadata", "Invalid attempt metadata");
  const submission = body.submission === undefined ? body.answer ?? null : body.submission;
  if (JSON.stringify(submission).length > 65536) throw new ApiError(400, "response_too_large", "Micro response is too large");
  const instruction = !interaction || interaction.mode === "explore" || step.kind === "explanation" || step.kind === "summary";
  const outcome = interaction?.type === "h5p" ? "reported_completion" : instruction ? "observed" : correct ? "correct" : "incorrect";
  const recorded = await createServerSupabase().rpc(metadata.data.visitId ? "record_micro_step_with_visit" : metadata.data.actionRunId ? 'record_action_micro_step'  : "record_micro_step_attempt_v2", {
    ...(metadata.data.visitId ? {p_visit_id:metadata.data.visitId,p_choice_id:metadata.data.choiceId ?? null,
      p_hint_seen:metadata.data.hintSeen ?? null,p_run_id:metadata.data.actionRunId ?? null} :
      metadata.data.actionRunId ? { p_run_id: metadata.data.actionRunId } : {}),
    p_route_node_ids: authorization?.selectedNodeIds ?? null,
    p_expected_version_id: authorization?.activeVersionId ?? null,
    p_user_id: user.id, p_path_id: body.pathId, p_unit_id: body.unitId, p_step_id: body.stepId,
    p_context_course_id: effectiveCourseId ?? null,
    p_key: metadata.data.idempotencyKey ?? `legacy-${learningDataHash([body.pathId,body.unitId,body.stepId,effectiveCourseId,submission,...(explicit?[explicit.activeVersionId]:[])])}`,
    p_response: submission, p_correct: correct, p_outcome: outcome,
    p_step_hash: learningDataHash({ interaction, kind: step.kind, revision: path.revision }),
    p_expected_step: { interaction, kind: step.kind, revision: path.revision },
    p_duration: metadata.data.clientDurationMs ?? null, p_decision_id: metadata.data.decisionId ?? null,
  });
  checkMicroContention(recorded.error);
  if ((recorded.error?.code === "40001" || recorded.error?.code === "PT409")) throw new ApiError(409, recorded.error.message.includes("route_version_conflict") ? "route_version_conflict" : "micro_content_changed", "路线或学习内容已更新，请重新载入后提交。");
  if (recorded.error?.code === "23505") throw new ApiError(409, "micro_idempotency_conflict", "Attempt key was already used with different work");
  if (recorded.error?.code === "42501") throw new ApiError(403, "micro_action_ineligible", "Learning prerequisites or recommendation context do not permit this action");
  const result = dataOrThrow(recorded.data as Row | null, recorded.error, "Atomic Micro attempt");
  if (!result) throw new Error("Micro attempt returned no result");
  const progress = object(result.progress);
  const attempt = object(result.attempt);
  json(response, 200, { correct: attempt ? Boolean(attempt.completion_accepted) : correct,
    completed: metadata.data.actionRunId ? object(result.actionRun)?.status === 'completed' : progress?.status === "completed", actionStepIds: result.actionStepIds, attemptId: attempt?.id, evidenceSequence: attempt?.sequence,
    duplicate: result.duplicate, pathProgress: progress ? mapProgress(progress) : undefined });
});
