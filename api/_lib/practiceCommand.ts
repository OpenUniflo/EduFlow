import {outputContractSchema,submissionReferences} from "../../src/features/course/learningPoints/outputContract.js";
import {checkOutputUse,requireInputs,submittedBindings} from "./outputOperation.js";
import type {SupabaseClient} from "@supabase/supabase-js";
import {createServerSupabase} from "./supabase.js";
import {dataOrThrow} from "./query.js";
import {ApiError} from "./http.js";
import {requirePublishedCourse} from "./courseMembership.js";
import {freezeAssignmentWorkflow,freezeBrowserReferences} from "./assignmentWorkflowSnapshot.js";
import {workflowDigest,workflowSecretProjection} from "./workflowV2Protocol.js";
import {practiceReceiptScope} from "./practiceContext.js";
import {practiceConflict} from "../../src/shared/learning/practiceLifecycle.js";
import {learnerEdition} from "./platformEdition.js";
import { validatePlatformCases } from "./platformCaseResults.js";
import {checkSelectedSubmission,unchangedResults} from "../../src/features/course/practice/resultDelivery.js";
import {projectedDelivery} from "../../src/features/course/practice/resultContract.js";
import {settingsSchema} from "../../src/features/course/classroom/practiceSettings.js";
import { definitionConfirmation } from "../../src/features/course/practice/definitionDelivery.js";
import {inputSelection,platformOutputTask} from "./platformOutputs.js";
import {planCPreview} from "./planCPreview.js";
import { requireSafeSubmission } from "./submissionPrivacy.js";
import { requireAnswerWork } from "./linkedAnswer.js";
import { usesBrowserAI } from "./runtime.js";
import { checkDisplayedPractice, requirePracticeAccount, practiceGateConflict, requirePracticeRevision, startPractice } from "./practiceStart.js";
import { isArtifactPracticeExecutor, practiceOutputText } from '../../src/shared/learning/practiceBoundary.js';
import { isDeepStrictEqual } from "node:util";
import { evaluateAssignmentResponse, parseAssignmentResponse } from "./assignmentEvaluator.js";
import { assignmentActionScope, readAssignmentEligibility } from "./assignmentEligibility.js";
import { requireAssignmentActionRun } from "./edgeActionRuns.js";
type Row=Record<string,unknown>;
const text=(row:Row,key:string)=>String(row[key]);
const REVIEW_ATTEMPT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Command={
  courseId:string;assignmentId:string;action:"start-assignment"|"submit-assignment";
  actionRunId?:string;repeatAttemptId?:string;idempotencyKey?:string;
  courseRevision?:unknown;expectedUserId?:unknown;activeRouteVersionId?:unknown;
  response?:unknown;evaluator?:unknown;practiceInputs?:unknown;practiceRun?:unknown;
};

// A later assessment or handoff changes the displayed result, never the
// learner's original choice. Legacy automatic grading proves no such choice.
async function originalEvaluator(client:SupabaseClient,actor:string,body:Command,
  attemptId:string,response:Row,latest:Row):Promise<"teacher"|"ai"|undefined> {
  const selected=response.requestedEvaluator;
  if(response.kind==="workflow")return selected===undefined || selected==="teacher" ? "teacher" : undefined;
  if(selected!==undefined)return selected==="teacher" || selected==="ai" ? selected : undefined;
  let first:Row|null=latest;
  if(latest.version!==1){
    const result=await client.from("performance_results").select("outcome,evaluator_kind,feedback")
      .eq("attempt_id",attemptId).eq("version",1).eq("user_id",actor)
      .eq("course_id",body.courseId).eq("assignment_id",body.assignmentId).maybeSingle();
    first=dataOrThrow(result.data as Row|null,result.error,"Original submission evaluator");
  }
  if(!first || first.outcome!=="pending")return;
  const candidate=first.evaluator_kind==="manual" ? "teacher" : first.evaluator_kind==="ai" ? "ai" : undefined;
  const feedback=first.feedback as Row|null;
  if([feedback?.requestedEvaluator,feedback?.evaluator].some(hint=>hint!==undefined && hint!==candidate))return;
  return candidate;
}

/** Panel and assistant share authorization, replay, start and the final write.
 * The adapter may format a text response only after resolving the real task. */
export async function executePractice(client:SupabaseClient,actor:string,body:Command,
  supplied?:SupabaseClient,assistant?:(assignment:Row,revision?:string)=>unknown):Promise<Record<string,unknown>> {
  requirePracticeAccount(actor,body.expectedUserId);
  const liveCourse=await requirePublishedCourse(client, body.courseId);
  const personal=liveCourse.course_type==="personal";
  const evaluator=body.evaluator??"teacher";
  if(evaluator!=="teacher" && evaluator!=="ai")
    throw new ApiError(400,"invalid_evaluator","请选择教师或 AI 评估者。");
  if(usesBrowserAI() && evaluator==="ai")
    throw new ApiError(410,"CLOUD_EVALUATION_DISABLED","私人模型仅提供建议，请提交给教师批阅。");
  if(body.response && typeof body.response==="object" &&
      ("requestedEvaluator" in body.response || "evaluator" in body.response))
    throw new ApiError(400,"invalid_assignment_response","请在提交选项中选择评估者。");
  const resultContext=(releaseId:string,templateId:string,inputs:Record<string,string>)=>({
    owner:actor,task:{courseId:body.courseId,id:body.assignmentId,workflowTemplateId:templateId},
    releaseId,inputs,bindings:body.practiceRun,
  });
  const selected=inputSelection.safeParse(body.practiceInputs??{});
  if(!selected.success || Object.keys(selected.data).length>32)throw new ApiError(400,"invalid_practice_inputs","请选择有效的成果版本。");
  const practiceInputs=selected.data;
  // Recover an acknowledged submission before checking today's mutable execution conditions.
  if (body.action === 'submit-assignment' && body.idempotencyKey) {
    const savedResult = await client.from('learning_attempts').select('id,response,action_run_id,withdrawn_at,attempt_number,submitted_at').eq('user_id', actor).eq('course_id', body.courseId).eq('assignment_id', body.assignmentId).eq('idempotency_key', body.idempotencyKey).maybeSingle();
    const saved = dataOrThrow(savedResult.data, savedResult.error, 'Saved Action submission');
    if (saved) {
      if (saved.withdrawn_at != null) throw new ApiError(409, 'attempt_withdrawn', practiceConflict.withdrawn);
      // The assistant only formats the learner's answer, using the type of
      // the acknowledged submission rather than a possible replacement task.
      const replay = parseAssignmentResponse(assistant
        ? assistant({experience:{type:saved.response?.kind}}) : body.response);
      if (!replay || (replay.kind==="workflow" && replay.resultArtifact &&
        !await unchangedResults(replay.resultArtifact,resultContext(replay.resultArtifact.releaseId,replay.resultArtifact.templateId,practiceInputs))) ||
        ((saved.response?.workflowSnapshot?.delivery==="definition" || saved.response?.linkedWork) && body.practiceRun!==undefined) ||
        !isDeepStrictEqual(saved.response?.practiceInputs??{},practiceInputs) || (saved.action_run_id??null) !== (body.actionRunId??null) ||
        !isDeepStrictEqual(parseAssignmentResponse(saved.response,true), replay)) throw new ApiError(409, 'assignment_idempotency_conflict', practiceConflict.key);
      let historyOnly=false;
      if (personal || planCPreview() || body.courseRevision!==undefined) {
        const original=await practiceReceiptScope(actor,body.courseId,body.assignmentId,saved.id,{
          revision:body.courseRevision,run:body.actionRunId,
        });
        if(!original)throw new ApiError(409,"practice_terms_changed","无法核对原提交，请查看原记录或为当前任务重新提交。");
        const issued=personal ? undefined : await learnerEdition(client,actor,body.courseId);
        historyOnly=personal ? !original.personalCurrent : original.revision!==(issued?.revision??liveCourse.revision);
      }
      const result = await client.from('performance_results').select('id,version,outcome,feedback,evaluated_at,evaluator_kind')
        .eq('attempt_id', saved.id).order('version', { ascending: false }).limit(1).maybeSingle();
      const persisted = dataOrThrow(result.data, result.error, 'Saved Action result');
      const original=persisted && await originalEvaluator(client,actor,body,saved.id,saved.response,persisted);
      if(!original)throw new ApiError(409,"assignment_evaluator_unverified","原提交的评估者无法核实，请在学习记录中查看原回执。");
      if(original!==evaluator)throw new ApiError(409,"assignment_idempotency_conflict",practiceConflict.key);
      // A lost reply may be recovered after reissue. Do not treat that read
      // as a submission or an evaluation request against the replacement task.
      if(historyOnly)return {historyOnly:true,status:"history_only",duplicate:true,attemptId:saved.id,resultId:persisted.id};
      return { status: persisted.outcome === 'passed' ? 'accepted' : persisted.outcome === 'failed' ? 'needs_revision' : 'submitted', accepted: persisted.outcome === 'passed', attemptId: saved.id, attemptNumber:saved.attempt_number,submittedAt:saved.submitted_at,evaluatedAt:persisted.evaluated_at,evaluatorKind:persisted.evaluator_kind, resultId: persisted.id, outcome: persisted.outcome, duplicate: true, feedback: persisted.feedback, ...(saved.response?.kind === "workflow" ? { response: saved.response } : {}) };
    }
  }
  const edition=await learnerEdition(client,actor,body.courseId);
  const revision=edition?.revision??liveCourse.revision;
  const publishedCourse=edition?.content.courses??liveCourse;
  const assignmentResult = edition ? {data:edition.content.course_assignments.find(row=>row.id===body.assignmentId)??null,error:null}
    : await client.from("course_assignments").select("*").eq("course_id", body.courseId).eq("id", body.assignmentId).maybeSingle();
  const assignment = dataOrThrow(assignmentResult.data as Row | null, assignmentResult.error, "Assignment lookup");
  if (!assignment) throw new ApiError(404, "assignment_not_found", "无法访问这项实践任务。");
  const actionRun = body.actionRunId ? await requireAssignmentActionRun(client, actor, body.courseId, body.assignmentId, body.actionRunId) : null;
  if (assistant) {
    // A previous display or read in this turn takes precedence over a fresh lookup.
    if(body.courseRevision!==undefined)checkDisplayedPractice(body.courseRevision,revision);
    body={...body,courseRevision:requirePracticeRevision(revision)};
  } else if (body.action!=="start-assignment" || actionRun?.status!=="completed") {
    checkDisplayedPractice(body.courseRevision,revision);
  }
  const definitionOnly=(assignment.practice_settings as Row|null)?.submissionMode==="definition";

  const mode=(assignment.practice_settings as Row|null)?.submissionMode;
  const results=projectedDelivery(mode);
  if(assistant) {
    if(assignment.mode==="workflow"||(assignment.experience as Row|null)?.type==="workflow")
      throw new ApiError(422,"workflow_submission_required",mode==="proofs" ? "请在实践任务中核对并提交本机运行证明。" : results ? "请在实践任务中逐案例核对并提交选定结果。" : definitionOnly
        ? "请在实践任务中核对并提交已保存的工作流定义，无需运行。" : "请在作品画布中提交工作流。");
    body={...body,response:assistant(assignment,requirePracticeRevision(revision))};
  }
  if (!isArtifactPracticeExecutor(assignment) && (assignment.experience as {type?:string}|null)?.type !== 'workflow' && assignment.mode !== 'workflow') throw new ApiError(422, 'practice_executor_unavailable', '理解检查不属于成果实践，请使用小练习。');
  let repeatAssignment=false;
  if(body.action==='start-assignment' && body.repeatAttemptId && !actionRun) {
    const latest=await client.from('learning_attempts').select('id,action_run_id').eq('user_id',actor).eq('course_id',body.courseId).eq('assignment_id',body.assignmentId).is('action_run_id',null).is('withdrawn_at',null).order('attempt_number',{ascending:false}).limit(1).maybeSingle();
    const previousAttempt=dataOrThrow(latest.data,latest.error,'Repeated Assignment');
    repeatAssignment=previousAttempt?.id===body.repeatAttemptId && !previousAttempt.action_run_id;
    if(!repeatAssignment) throw new ApiError(409,'repeat_attempt_conflict','This attempt is no longer the latest standalone practice. Read its saved result.');
  }
  // The teacher receives learner-provided work. The API checks the course,
  // assignment and official dependencies without receiving local Micro progress.
  const browserReview = process.env.EDUFLOW_BROWSER_RUNTIME === "1" && !actionRun;
  const { previous, eligibility } = await readAssignmentEligibility(client, actor, body.courseId, body.assignmentId, actionRun ? assignmentActionScope(actionRun) : undefined, repeatAssignment ? 'started' : undefined, browserReview);
  if (body.action === 'start-assignment' && actionRun?.status === 'completed') { return { status: 'completed' }; }
  if (eligibility.reason) throw new ApiError(403, "assignment_prerequisite_required", eligibility.reason);
  if(assistant && (personal || !browserReview || planCPreview()) && eligibility.canStart && !eligibility.canSubmit) {
    await executePractice(client,actor,{courseId:body.courseId,assignmentId:body.assignmentId,action:"start-assignment",courseRevision:revision},supplied);
    return executePractice(client,actor,body,supplied);
  }
  if (body.action === "start-assignment") {
    if (!eligibility.canStart) throw new ApiError(409, "assignment_state_conflict", practiceConflict.submitted);
    if (browserReview&&!personal&&!planCPreview()&&!previous?.unverifiedStart) { return { status: "started" }; }
    const expectedRoute=actionRun && (body.activeRouteVersionId===undefined
      ? actionRun.execution_snapshot.routeVersionId : body.activeRouteVersionId);
    if(actionRun && (!expectedRoute || expectedRoute!==actionRun.activeRouteVersionId))
      throw new ApiError(409,"action_transition_rejected","路线已变化，请重新打开原行动后再开始。");
    await startPractice(supplied??createServerSupabase(),{
      actor,course:body.courseId,task:body.assignmentId,revision,repeat:body.repeatAttemptId,
      execution:actionRun ? {id:actionRun.id,routeVersionId:actionRun.activeRouteVersionId!} : undefined,
    });
    return { status: "started" };
  }
  requireSafeSubmission(body.response);
  const submission = parseAssignmentResponse(body.response);
  if (!submission || !body.idempotencyKey) throw new ApiError(400, "invalid_assignment_response", "A valid response and idempotency key are required");
  const workflowAssignment = assignment.mode === "workflow" || (assignment.experience as Row | null)?.type === "workflow";
  if (workflowAssignment !== (submission.kind === "workflow")) throw new ApiError(422, "assignment_response_kind_mismatch", "提交类型与本次实践任务不符。");
  if(results){
    if(!planCPreview() || actionRun)
      throw new ApiError(409,"result_disabled","请从原课程实践页核对并提交指定案例的结果。");
    if(!previous?.started_at)throw new ApiError(409,"assignment_not_started",practiceConflict.start);
    const work=submission.kind==="workflow"?submission.resultArtifact:undefined;
    const template=text(assignment,"workflow_template_id");
    const settings=settingsSchema.safeParse(assignment.practice_settings);
    if(!work || !settings.success || (!practiceInputs.workflow && work.workflowId!==template) ||
       submission.kind!=="workflow" || submission.runId!==work.caseResults[work.caseResults.length-1]?.runId)
      throw new ApiError(422,"selected_results_required","请按案例提交已确认的结果及来源版本。");
    try {
      await checkSelectedSubmission(work,settings.data,resultContext(String(publishedCourse.revision),template,practiceInputs));
    } catch {
      throw new ApiError(409,"result_changed","提交的结果、任务要求或来源已变化，请核对字段和案例后重新确认。");
    }
  }else if(submission.kind==="workflow" && submission.resultArtifact){
    throw new ApiError(422,"unexpected_results","此任务未要求按字段提交结果。");
  }else if(definitionOnly){
    if(!planCPreview())throw new ApiError(409,"definition_disabled","当前入口暂不接收工作流定义，请重新打开课程。");
    if(body.practiceRun!==undefined || submission.kind!=="workflow" || submission.browserArtifact?.delivery!=="definition")
      throw new ApiError(422,"definition_required","本任务仅接收工作流定义。");
    if(!actionRun && !previous?.started_at)
      throw new ApiError(409,"assignment_not_started",practiceConflict.start);
    const {confirmation,...content}=submission.browserArtifact;
    if(confirmation!==await definitionConfirmation(actor,{courseId:body.courseId,id:body.assignmentId},practiceInputs,content))
      throw new ApiError(409,"definition_changed","作品、账号或引用已改变，请重新核对提交内容。");
  }else if(submission.kind==="workflow" && !submission.runId){
    throw new ApiError(422,"practice_run_required","请按本任务的要求提交运行记录。");
  }
  // A retry of a saved attempt remains idempotent, even after its state became submitted/accepted.
  // The existing RPC checks response equality and does not create another attempt for that key.
  if (!eligibility.canSubmit && !(browserReview && !planCPreview() && eligibility.canStart)) {
    const retryResult = await client.from("learning_attempts").select("id").eq("user_id", actor).eq("course_id", body.courseId).eq("assignment_id", body.assignmentId).eq("idempotency_key", body.idempotencyKey).maybeSingle();
    const retry = dataOrThrow(retryResult.data as Row | null, retryResult.error, "Assignment retry lookup");
    if(!retry)throw eligibility.viewOnly
      ? new ApiError(409,"assignment_state_conflict",practiceConflict.submitted)
      : new ApiError(409,"assignment_not_started",practiceConflict.start);
  }
  if (submission.kind === "code" && !submission.code?.trim()) throw new ApiError(400, "file_content_required", "请提交实际代码。");
  if (evaluator === "ai") {
    if (workflowAssignment) throw new ApiError(422, "ai_evaluation_unsupported_submission", "工作流提交需要老师验收，不能使用 AI 评估者。");
    const criteria = Array.isArray(assignment.acceptance_criteria)
      ? assignment.acceptance_criteria.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
      : [];
    if (!criteria.length) throw new ApiError(422, "ai_evaluation_criteria_unavailable", "这个实践没有可用的验收标准，请改交老师验收。");
  }
  const ruleEvaluation = evaluateAssignmentResponse(assignment, submission);
  const evaluation = evaluator === "ai" && ruleEvaluation.outcome === "pending"
    ? { outcome: "pending" as const, score: undefined, evaluatorKind: "ai" as const, feedback: { code: "ai_evaluation_pending", message: "提交已保存，等待 AI 评价。", requestedEvaluator: "ai", evaluator: "ai" } }
    : ruleEvaluation;
  const server = supplied??createServerSupabase();
  if(submission.kind==="answer" && submission.linkedWork){
    if(assignment.mode!=="instruction" || (assignment.experience as Row|null)?.type!=null ||
        body.practiceRun!==undefined || assistant || evaluator!=="teacher")
      throw new ApiError(422,"linked_work_unavailable","关联作品只能在普通实践任务中确认后交给教师批阅。");
    await requireAnswerWork(server,{owner:actor,task:{courseId:body.courseId,id:body.assignmentId},
      releaseId:requirePracticeRevision(revision),inputs:practiceInputs,...(actionRun?{actionRunId:actionRun.id}:{})},
      submission.text,submission.linkedWork);
  }
  const contract=assignment.output_contract?outputContractSchema.parse(assignment.output_contract):undefined;
  const links=submissionReferences(contract?.references??[],definitionOnly?"definition":undefined);
  // An Action does not import other work. An unselected optional source
  // needs no binding, while required or supplied values still fail closed.
  if((links.length && (!actionRun || links.some(link=>link.required))) || Object.keys(practiceInputs).length){
    if(!planCPreview() || actionRun || !links.length)
      throw new ApiError(409,"output_disabled","当前入口不能提交引用成果，请重新打开课程任务。");
    requireInputs(links,practiceInputs);
    if(Object.keys(practiceInputs).length){
      const target=await platformOutputTask(client,server,actor,{course:body.courseId,task:body.assignmentId});
      if(submission.kind==="workflow" && submission.browserArtifact?.delivery==="definition"){
        await checkOutputUse(server,actor,target,practiceInputs,{kind:"copy",workflowId:submission.browserArtifact.workflowId});
      }else if(submission.kind==="workflow" && (submission.resultArtifact || submission.browserArtifact)){
        const work=submission.resultArtifact??submission.browserArtifact!;
        const active=work.caseResults?.find(item=>item.runId===submission.runId);
        if(!active)throw new ApiError(409,"practice_run_required","请重新运行当前案例。");
        await checkOutputUse(server,actor,target,practiceInputs,{kind:"run",binding:submittedBindings(body.practiceRun,work),
          runId:submission.runId,caseId:active.caseId,workflowId:work.workflowId,revision:work.revision});
      }else{
        const value=practiceOutputText(assignment,submission);
        if(value===undefined)throw new ApiError(409,"practice_input_changed","请核对本次输入类型。");
        await checkOutputUse(server,actor,target,practiceInputs,{kind:"text",value});
      }
    }
  }
  let persistedSubmission = submission;
  if(submission.kind==="workflow" && submission.resultArtifact){
    const work=submission.resultArtifact;
    persistedSubmission={kind:"workflow",runId:submission.runId,workflowSnapshot:{
      delivery:mode==="proofs"?"proofs":"results",origin:"browser",workflowId:work.workflowId,revision:work.revision,name:"工作流",
      definitionHash:work.definitionHash,selectedResults:work,
    }};
  }else if (submission.kind === "workflow") {
    const { browserArtifact, ...response } = submission;
    const templateId = text(assignment, "workflow_template_id");
    if (planCPreview() && (!actionRun || definitionOnly)) {
      validatePlatformCases(assignment.practice_settings, response.runId, browserArtifact);
    } else if (browserArtifact?.caseResults) {
      throw new ApiError(422, "unexpected_cases", "当前入口不接收课程案例。");
    }
    if (browserArtifact) {
      if (planCPreview() && (!browserArtifact.courseRevision || browserArtifact.courseRevision !== publishedCourse.revision ||
          browserArtifact.actionRunId !== (body.actionRunId || undefined))) {
        throw new ApiError(409, "workflow_launch_changed", "课程版本或行动记录已变化，请刷新任务并重新确认。");
      }
      const serialized = JSON.stringify(browserArtifact);
      if ((definitionOnly ? (!practiceInputs.workflow && browserArtifact.workflowId!==templateId) :
          !REVIEW_ATTEMPT_ID.test(response.runId??"")) || browserArtifact.templateId !== templateId ||
          browserArtifact.definition.schemaVersion !== "2.0" || Buffer.byteLength(serialized) > 512 * 1024 ||
          serialized !== JSON.stringify(workflowSecretProjection(browserArtifact))) {
        throw new ApiError(400, "invalid_browser_artifact", "本机工作流提交与作业不匹配，或包含不可提交的数据。");
      }
      const references = planCPreview() ? await freezeBrowserReferences(browserArtifact) : undefined;
      persistedSubmission = { ...response, workflowSnapshot: { ...browserArtifact, references, origin: "browser", definitionHash: await workflowDigest(browserArtifact.definition) } };
    } else {
      if(!response.runId)throw new ApiError(422,"practice_run_required","请选择已完成的运行。");
      persistedSubmission = { ...response, workflowSnapshot: await freezeAssignmentWorkflow(server, actor, body.courseId, body.assignmentId, templateId, response.runId) };
    }
  }
  // The existing transaction compares the complete response under its lock.
  // Workflow delivery is teacher-only and retains its strict disclosure schema.
  const responseFields = { p_idempotency_key: body.idempotencyKey, p_response: {
    ...persistedSubmission,...(Object.keys(practiceInputs).length?{practiceInputs}:{}), submissionMode: "conversation",
    ...(submission.kind==="workflow" ? {} : {requestedEvaluator:evaluator}),
  } };
  const assignmentIdentity = { p_learner_user_id: actor, p_course_id: body.courseId, p_assignment_id: body.assignmentId };
  const submissionCommand=actionRun ? 'record_conversation_action_assignment_attempt' : 'record_conversation_assignment_attempt';
  const recorded = browserReview
    ? await server.rpc("record_browser_assignment_review", { ...assignmentIdentity, ...responseFields, p_revision:requirePracticeRevision(revision) })
    : await server.rpc(submissionCommand, {
        p_revision:requirePracticeRevision(revision),
        ...(actionRun ? { p_user_id: actor, p_run_id: actionRun.id } : assignmentIdentity), ...responseFields,
        p_outcome: evaluation.outcome, p_score: evaluation.score ?? null,
        p_feedback: evaluation.feedback, p_evaluator_kind: evaluation.evaluatorKind,
      });
  practiceGateConflict(recorded.error,browserReview ? "record_browser_assignment_review" : submissionCommand);
  if(recorded.error?.message==="assignment_not_started")
    throw new ApiError(409,"assignment_not_started",practiceConflict.start);
  if(recorded.error?.message==="Definition delivery changed")
    throw new ApiError(409,"definition_changed","任务版本或提交要求已变化，请重新核对。");
  if(planCPreview() && !actionRun && recorded.error?.code==="PT409")
    throw new ApiError(409,"practice_input_changed","必需的成果未选择、已撤销或与回答不一致，请重新核对。");
  if (recorded.error?.message === "assignment_review_already_submitted") {
    throw new ApiError(409, "assignment_state_conflict", practiceConflict.submitted);
  }
  if (recorded.error?.code === "23505") throw new ApiError(409, "assignment_idempotency_conflict", practiceConflict.key);
  if (actionRun && ['23514', 'PT409'].includes(recorded.error?.code ?? '')) throw new ApiError(409, 'assignment_action_changed', '行动条件或本次提交状态已变化，请刷新执行记录。');
  const result = dataOrThrow(recorded.data as Row[] | null, recorded.error, "Assignment Attempt and PerformanceResult write")[0];
  if (!result) throw new Error("Assignment result write returned no result");
  // Submissions update the real Assignment/Attempt state only. The next
  // Assistant turn reads that state from server-validated context; it never
  // receives a template operation message.
  const [persistedResult,attemptRow]=await Promise.all([
    server.from("performance_results").select("outcome,feedback,evaluator_kind,evaluated_at").eq("id",text(result,"result_id")).single(),
    server.from("learning_attempts").select("attempt_number,submitted_at").eq("user_id",actor).eq("id",text(result,"attempt_id")).single(),
  ]);
  const attempt=dataOrThrow(attemptRow.data as Row|null,attemptRow.error,"Submission receipt clock");
  const persisted = dataOrThrow(persistedResult.data as Row | null, persistedResult.error, "Persisted PerformanceResult lookup");
  const outcome = text(persisted,"outcome");
  return { status: outcome === "passed" ? "accepted" : outcome === "failed" ? "needs_revision" : "submitted", accepted: outcome === "passed", attemptId: text(result, "attempt_id"), attemptNumber:attempt.attempt_number,submittedAt:attempt.submitted_at,evaluatedAt:persisted.evaluated_at, resultId: text(result, "result_id"), outcome, evaluatorKind: text(persisted,"evaluator_kind"), duplicate: Boolean(result.duplicate), feedback: persisted.feedback, ...(persistedSubmission.kind === "workflow" ? { response: persistedSubmission } : {}) };
}

/** A withdrawal always names an owned receipt. Never guess the latest task. */
export async function withdrawPractice(client:SupabaseClient,actor:string,target:{
  courseId?:string;assignmentId?:string;attemptId:string;source:"panel"|"assistant";actionRunId?:string;
}) {
  const query=client.from("learning_attempts").select("id,attempt_number,course_id,assignment_id")
    .eq("id",target.attemptId).eq("user_id",actor);
  if(target.actionRunId)query.eq("action_run_id",target.actionRunId);
  if(target.courseId)query.eq("course_id",target.courseId);
  if(target.assignmentId)query.eq("assignment_id",target.assignmentId);
  const result=await query.maybeSingle();
  const attempt=dataOrThrow(result.data as Row|null,result.error,"Withdrawal Attempt ownership");
  if(!attempt)throw new ApiError(404,"attempt_not_found","找不到这份提交或已无查看权限。");
  const courseId=String(attempt.course_id);
  await requirePublishedCourse(client,courseId);
  const withdrawal=await createServerSupabase().rpc("withdraw_learning_attempt",{
    p_user_id:actor,p_attempt_id:target.attemptId,p_source:target.source,
  });
  const row=dataOrThrow(withdrawal.data as Row[]|null,withdrawal.error,"Assignment Attempt withdrawal")[0];
  return {withdrawn:true,courseId,assignmentId:String(attempt.assignment_id),
    attemptId:target.attemptId,attemptNumber:Number(attempt.attempt_number),
    alreadyWithdrawn:Boolean(row?.already_withdrawn),restoredStatus:row?.restored_status??null};
}
