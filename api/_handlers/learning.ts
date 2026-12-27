import {ownerPracticeBrief,personalReceiptMatches} from "../_lib/practiceContext.js";
import {savePlatformReview} from "../_lib/reviewDecision.js";
import {projectedDelivery} from "../../src/features/course/practice/resultContract.js";
import {selectedReceipt} from "../../src/features/course/practice/resultDelivery.js";
import {reviewQueue,resolveReview} from "../_lib/platformReview.js";
import {selectedSubmission} from "../../src/shared/learning/submissionHistory.js";
import {learnerEdition} from "../_lib/platformEdition.js";
import {matchesOrigin,practiceOrigin} from "../../src/shared/learning/courseLocations.js";
import {ownerAttemptLocations} from "../_lib/attemptLocations.js";
import {requireAssignmentActionRun} from "../_lib/edgeActionRuns.js";
import {assignmentActionScope,readAssignmentEligibility} from "../_lib/assignmentEligibility.js";
import {executePractice,withdrawPractice} from "../_lib/practiceCommand.js";
import {planCPreview} from "../_lib/planCPreview.js";
import { usesBrowserAI } from "../_lib/runtime.js";
import {reviewerOptions} from "../_lib/privateWorkflowReviews.js";
import { proposePersonalWork } from "../_lib/personalCourseWork.js";
import { previewStandardBindings } from "../_lib/standardBindings.js";
import { parseResultPresentation } from "../../src/shared/workflow/resultPresentation.js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createServerSupabase, createUserSupabase } from "../_lib/supabase.js";
import { ApiError, handleApi, json, methodNotAllowed } from "../_lib/http.js";
import { allRows, dataOrThrow } from "../_lib/query.js";
import { writeCourseMembership, requirePublishedCourse } from "../_lib/courseMembership.js";
import { projectAssignmentWorkflowReferences } from "../_lib/assignmentWorkflowSnapshot.js";
import { evaluateAssignmentAttempt, handoffAssignmentEvaluation, readAssignmentEvaluationStatus } from "../_lib/assignmentAiEvaluation.js";
import { workflowProjection } from "../_lib/workflowV2Protocol.js";

import { readMyPracticeSubmissions } from "../_lib/practiceSubmissions.js";
import { summarizeAssignmentAttempts, type PerformanceOutcome } from "../../src/shared/learning/assignmentAttempt.js";

type Row = Record<string, unknown>;
const text = (row: Row, key: string) => String(row[key]);
const REVIEW_ATTEMPT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function objectRow(value: unknown): Row | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : null;
}
function withoutSnapshot(stored: Row) {
  return Object.fromEntries(Object.entries(stored).filter(([key]) => key !== "workflowSnapshot"));
}
/** Return the complete stored frozen document for exactly one eligible Attempt, re-projected before transport. */
async function reviewAttemptResponse(value: unknown) {
  const raw=objectRow(value);
  if(!raw)return null;
  const {practiceInputs:_,requestedEvaluator:__,...stored}=raw;
  if (stored.kind !== "workflow" || stored.workflowSnapshot == null) return stored;
  const snapshot = objectRow(stored.workflowSnapshot);
  if (!snapshot) return withoutSnapshot(stored);
  if(projectedDelivery(snapshot.delivery)){
    const results=selectedReceipt(snapshot.selectedResults);
    return {kind:"workflow",workflowSnapshot:{
      delivery:snapshot.delivery,origin:"browser",name:"工作流",workflowId:results.workflowId,
      revision:results.revision,definitionHash:results.definitionHash,selectedResults:results,
    }};
  }
  const projected = workflowProjection(snapshot) as Row;
  const references = await projectAssignmentWorkflowReferences(projected.references ?? projected.workflowReferences);
  if(snapshot.delivery==="definition")return {kind:"workflow",workflowSnapshot:{
    delivery:"definition",origin:"browser",definition:projected.definition,
    workflowId:projected.workflowId,name:projected.name,revision:projected.revision,
    definitionHash:projected.definitionHash,...(references?{references}:{}),
  }};
  const resultPresentation = parseResultPresentation(projected.resultPresentation);
  return { ...stored, workflowSnapshot: {
    workflowId: projected.workflowId, name: projected.name, revision: projected.revision, definitionHash: projected.definitionHash,
    ...(projected.definition === undefined ? {} : { definition: projected.definition }),
    ...(references ? { references } : {}),
    ...(Array.isArray(projected.caseResults) ? {caseResults: projected.caseResults} : {}),
    ...(projected.output === undefined ? {} : { output: projected.output }),
    ...(resultPresentation ? { resultPresentation } : {}),
    ...(snapshot.origin === "browser" ? { origin: "browser" } : {}),
  } };
}
async function requireTeacher(userId: string) {
  const server = createServerSupabase();
  const profileResult = await server.from("profiles").select("role").eq("id", userId).maybeSingle();
  const profile = dataOrThrow(profileResult.data as Row | null, profileResult.error, "Teacher role lookup");
  if (!profile || !["teacher", "admin"].includes(text(profile, "role"))) throw new ApiError(403, "assignment_acceptance_forbidden", "Teacher or admin permission is required");
  return server;
}

export default handleApi(async (request: VercelRequest, response: VercelResponse) => {
  const { client, user } = await createUserSupabase(request);
  if ((request.method==="GET" && request.query.view==="research-consent") || (request.method==="POST" && request.body?.action==="research-consent")) {
    const db=createServerSupabase();
    const now=new Date();
    if(request.method==="POST") {
      const grant=request.body?.grant;
      if(typeof grant!=="boolean") throw new ApiError(400,"invalid_consent","请明确选择授权或撤回");
      const days=90*24*60*60_000;
      const changed=grant ? await db.from("learning_research_consent").upsert({owner_id:user.id,granted_at:now.toISOString(),window_start:new Date(+now-days).toISOString(),expires_at:new Date(+now+days).toISOString(),revoked_at:null}) :
        await db.from("learning_research_consent").update({revoked_at:now.toISOString()}).eq("owner_id",user.id);
      dataOrThrow(changed.data,changed.error,"Update learning data consent");
    }
    const read=await db.from("learning_research_consent").select("expires_at,revoked_at").eq("owner_id",user.id).maybeSingle();
    const row=dataOrThrow(read.data,read.error,"Read learning data consent");
    json(response,200,{enabled:Boolean(row && !row.revoked_at && Date.parse(row.expires_at)>+now),expiresAt:row?.expires_at});return;
  }

  if (request.query?.view === "private-workflow-review") {
    const attempt = request.query.attemptId;
    if (typeof attempt !== "string" || !REVIEW_ATTEMPT_ID.test(attempt)) throw new ApiError(400,"invalid_attempt","请选择冻结提交。");
    const db = createServerSupabase();
    if (request.method === "GET") { json(response,200,await reviewerOptions(db,user.id,attempt)); return; }
    if (request.method !== "POST") return methodNotAllowed(response,["GET","POST"]);
    const reviewer=request.body?.reviewerId;
    if (reviewer !== null && (typeof reviewer!=="string" || !REVIEW_ATTEMPT_ID.test(reviewer))) throw new ApiError(400,"invalid_reviewer","请选择评审者。");
    const change=await db.rpc("assign_private_workflow_reviewer",{p_owner:user.id,p_attempt:attempt,p_reviewer:reviewer});
    if(change.error) throw new ApiError(change.error.code==="42501"?403:409,"review_unavailable","邀请未保存，请核对本次待评提交和评审者。");
    json(response,200,{selected:reviewer});return;
  }
  if (request.query?.resource === "practice-submissions") {
    if (request.method !== "GET") return methodNotAllowed(response, ["GET"]);
    json(response, 200, await readMyPracticeSubmissions(client, user.id)); return;
  }
  const reviewAttemptId=request.query?.reviewAttemptId;
  if (reviewAttemptId !== undefined) {
    if (request.method !== "GET") return methodNotAllowed(response, ["GET"]);
    if(typeof reviewAttemptId!=="string" || !REVIEW_ATTEMPT_ID.test(reviewAttemptId))throw new ApiError(400,"invalid_review_attempt","请选择有效的回执。");
    const server = await requireTeacher(user.id);
    response.setHeader("Cache-Control","private, no-store");
    const {entry,audit}=await resolveReview(server,user.id,reviewAttemptId);
    if(audit){json(response,200,{submission:audit});return;}
    const raw=await server.from("learning_attempts").select("response,user_id")
      .eq("id",reviewAttemptId).eq("user_id",entry.learnerUserId).is("withdrawn_at",null).maybeSingle();
    const attempt=dataOrThrow(raw.data as Row|null,raw.error,"Authorized receipt");
    if(!attempt){
      const {audit}=await resolveReview(server,user.id,reviewAttemptId);
      if(audit){json(response,200,{submission:audit});return;}
      throw new ApiError(404,"review_attempt_not_found","此提交已不可用。");
    }
    const restricted=objectRow(objectRow(attempt.response)?.workflowSnapshot)?.delivery;
    const definitionOnly=restricted==="definition" || projectedDelivery(restricted);
    const selectedFiles = definitionOnly?undefined:objectRow(attempt.response)?.attachmentSourceIds;
    const ids = Array.isArray(selectedFiles) ? selectedFiles.filter((id): id is string => typeof id === "string" && REVIEW_ATTEMPT_ID.test(id)) : [];
    const attachments = ids.length ? await server.from("user_evidence_sources")
      .select("id,title,parsed_lines,source_sha256").eq("user_id",text(attempt,"user_id")).in("id",ids)
      .eq("parse_status","ready") : {data:[],error:null};
    const files = dataOrThrow(attachments.data,attachments.error,"Submitted attachment review");
    const refs=!definitionOnly && objectRow(objectRow(attempt.response)?.practiceInputs);
    const selected=refs?await server.rpc("platform_submitted_inputs",{p_actor:user.id,p_attempt:reviewAttemptId}):null;
    const inputs=selected?dataOrThrow(selected.data,selected.error,"Submitted output references"):undefined;
    const detail={
      response: await reviewAttemptResponse(attempt.response),
      ...(refs?{inputs,...(inputs?.length!==Object.keys(refs).length?
        {inputsUnavailableReason:"当前评阅范围不包括全部上游原件。"}:{})}:{}),
      ...(ids.length ? { attachments:ids.flatMap(id => {
        const file=files.find(row=>row.id===id);
        return file ? [{id, title:file.title, sha256:file.source_sha256, lines:file.parsed_lines}] : [];
      }) } : {}),
    };
    // Do not keep a body fetched during a withdrawal or reassignment.
    if(entry.review.scope==="invitation")await requireTeacher(user.id);
    const confirmed=await resolveReview(server,user.id,reviewAttemptId);
    json(response,200,{submission:confirmed.audit??{...confirmed.entry,...detail}});
    return;
  }
  if (request.method === "GET") {
    const assignmentId = typeof request.query.assignmentId === "string" ? request.query.assignmentId : undefined;
    const learnerCourseId = typeof request.query.courseId === "string" ? request.query.courseId : undefined;
    if (assignmentId && learnerCourseId) {
      response.setHeader("Cache-Control","private, no-store");
      const actionRunId = typeof request.query.actionRunId === 'string' ? request.query.actionRunId : undefined;
      const attemptId = typeof request.query.attemptId === 'string' ? request.query.attemptId : undefined;
      if([request.query.attemptId,request.query.actionRunId,request.query.resultId]
        .some(value=>value!==undefined && (typeof value!=="string" || !value.trim())) ||
        (actionRunId && !REVIEW_ATTEMPT_ID.test(actionRunId)) || (request.query.resultId!==undefined && !attemptId))
        throw new ApiError(404,"attempt_not_found","找不到这份提交或已无查看权限。");
      // History keeps withdrawn Attempts visible; only a counting Attempt can
      // supply the current result. Counts come from the full owned set, never
      // from the truncated display slice.
      let historyQuery = client.from("learning_attempts").select("id,attempt_number,response,submitted_at,withdrawn_at,withdrawal_source,action_run_id").eq("user_id",user.id).eq("course_id",learnerCourseId).eq("assignment_id",assignmentId);
      if (actionRunId) historyQuery = historyQuery.eq('action_run_id', actionRunId);
      else if (!attemptId) historyQuery = historyQuery.is("action_run_id",null);
      const attempts = await allRows(historyQuery.order("attempt_number",{ascending:false}),"Assignment Attempt history lookup");
      // Old links can carry the receipt alone. Resolve its actual run without
      // substituting a current ordinary answer or merging two executions.
      const selectedScope=attemptId ? attempts.find(row=>row.id===attemptId) : undefined;
      const allAttempts=attemptId ? attempts.filter(row=>selectedScope &&
        (row.action_run_id??null)===(selectedScope.action_run_id??null)) : attempts;
      let action;
      if(actionRunId && !attemptId){
        try{
          const run=await requireAssignmentActionRun(client,user.id,learnerCourseId,assignmentId,actionRunId);
          const scope=assignmentActionScope(run);
          const {eligibility}=await readAssignmentEligibility(client,user.id,learnerCourseId,assignmentId,scope);
          action={status:scope.status,eligibility,activeRouteVersionId:run.activeRouteVersionId??undefined,
            repeatedFromRunId:run.execution_snapshot?.repeatedFromRunId??undefined};
        }catch(error){
          // Losing the execution slot does not erase owned historical work.
          if(!allAttempts.length || !(error instanceof ApiError) || ![403,404,409].includes(error.status))throw error;
        }
      }
      const resultId=typeof request.query.resultId==="string"?request.query.resultId:undefined;
      const historyIds = allAttempts.map(row => text(row,"id"));
      const resultRows: Row[] = [];
      for (let index = 0; index < historyIds.length; index += 100) {
        const ids = historyIds.slice(index, index + 100);
        const historyResults=client.from("performance_results").select(resultId
          ? "id,attempt_id,outcome,evaluated_at,version,evaluator_kind"
          : "id,attempt_id,outcome,feedback,evaluated_at,version,evaluator_kind")
          .eq("user_id",user.id).eq("course_id",learnerCourseId).eq("assignment_id",assignmentId)
          .in("attempt_id",ids).order("version",{ascending:false}).order("id");
        resultRows.push(...await allRows(historyResults,"Assignment Result history lookup"));
      }
      const latestResultByAttempt = new Map<string, Row>();
      for (const row of resultRows) {
        const key = text(row, "attempt_id");
        if (!latestResultByAttempt.has(key)) latestResultByAttempt.set(key, row);
      }
      const allHistory = allAttempts.map((row) => {
        const outcome = latestResultByAttempt.get(text(row, "id"));
        return {
          attemptId: text(row, "id"), attemptNumber: Number(row.attempt_number),
          submittedAt: text(row, "submitted_at"), withdrawn: row.withdrawn_at != null,
          ...(row.withdrawn_at == null ? {} : { withdrawnAt: text(row, "withdrawn_at"), withdrawalSource: row.withdrawal_source == null ? undefined : text(row, "withdrawal_source") }),
          ...(outcome ? { resultId: text(outcome, "id"), outcome: text(outcome, "outcome") as PerformanceOutcome, evaluatorKind: text(outcome, "evaluator_kind") } : {})
        };
      });
      const summary = summarizeAssignmentAttempts(allHistory);
      const history = allHistory.slice(0, 50);
      const current=allHistory.find(row=>!row.withdrawn);
      if(current&&!history.includes(current))history.push(current);
      const selected=attemptId && allHistory.find(h=>h.attemptId===attemptId);
      if(selected&&!history.includes(selected))history.push(selected);
      const attempt=selectedSubmission(allAttempts,row=>text(row,"id"),row=>row.withdrawn_at!=null,attemptId);
      if (!attempt) { json(response,200,{result:null,history,summary,action}); return; }
      if(!attemptId && !actionRunId){
        const course=await client.from("courses").select("course_type").eq("id",learnerCourseId).maybeSingle();
        if(dataOrThrow(course.data,course.error,"Practice scope")?.course_type==="personal" &&
          !await personalReceiptMatches(user.id,learnerCourseId,assignmentId,text(attempt,"id"))){
          json(response,200,{result:null,history,summary});return;
        }
      }
      const latest=latestResultByAttempt.get(text(attempt,"id"));
      let performance=latest;
      if(resultId){
        if(!resultRows.some(row=>row.id===resultId && row.attempt_id===attemptId)){
          json(response,200,{result:null,history,summary,action});return;
        }
        // Resolve the exact feedback independently. Newer rows are needed
        // only for their identity and history, never as this review's text.
        const exact=await client.from("performance_results")
          .select("id,attempt_id,outcome,feedback,evaluated_at,version,evaluator_kind")
          .eq("user_id",user.id).eq("course_id",learnerCourseId).eq("assignment_id",assignmentId)
          .eq("attempt_id",text(attempt,"id")).eq("id",resultId).maybeSingle();
        performance=dataOrThrow(exact.data as Row|null,exact.error,"Selected Result lookup")??undefined;
        if(!performance){
          json(response,200,{result:null,history,summary,action});return;
        }
      }
      const historicalResult=!!resultId && latest?.id!==resultId;
      const {requestedEvaluator:_,...attemptResponse} = (attempt.response ?? {}) as Row;
      let snapshot;
      if(attemptId){
        const address=new URLSearchParams();
        for(const key of ["edition","point","chapter","lesson","position"]){
          const value=request.query[key];
          if(value!==undefined)address.set(key,typeof value==="string"?value:"");
        }
        const origin=practiceOrigin(address);
        if(origin && !planCPreview())throw new ApiError(404,"attempt_not_found","找不到这份提交或已无查看权限。");
        const edition=origin?await learnerEdition(client,user.id,learnerCourseId):undefined;
        const location=(await ownerAttemptLocations(user.id,[{...attempt,course_id:learnerCourseId,assignment_id:assignmentId}],
          edition?new Map([[learnerCourseId,edition]]):undefined)).get(attemptId);
        if(origin){
          const matches=location?.positions?.filter(place=>matchesOrigin(place,origin))??[];
          if(attempt.action_run_id!=null || !location || origin.edition!==location.revision || matches.length!==1)
            throw new ApiError(404,"attempt_not_found","找不到这份提交或已无查看权限。");
          location.positions=matches;location.chapterNumber=matches[0].chapterNumber;
        }
        const original=await ownerPracticeBrief(user.id,{...attempt,course_id:learnerCourseId,assignment_id:assignmentId});
        snapshot={attemptId,attemptNumber:Number(attempt.attempt_number),response:attemptResponse,
          ...(original?{original}:{}),
          submittedAt:text(attempt,"submitted_at"),withdrawnAt:attempt.withdrawn_at,location,
          ...(attempt.action_run_id?{actionRunId:attempt.action_run_id}:{})};
      }
      if (!performance) { json(response,200,{result:null,history,summary,action,...(snapshot?{snapshot}:{})}); return; }
      const attachmentIds = Array.isArray(attemptResponse.attachmentSourceIds)
        ? attemptResponse.attachmentSourceIds.filter((id): id is string => typeof id === "string")
        : [];
      const attachmentsResult = attachmentIds.length
        ? await client.from("user_evidence_sources").select("id,title").eq("user_id", user.id).in("id", attachmentIds)
        : { data: [], error: null };
      const attachments = dataOrThrow(attachmentsResult.data as Row[] | null, attachmentsResult.error, "Practice attachment names");
      const evaluation = historicalResult ? undefined : await readAssignmentEvaluationStatus(createServerSupabase(), text(attempt,"id"))
        ?? (performance.outcome === "pending" && performance.evaluator_kind === "ai" && !attempt.withdrawn_at
          ? { status: "not_started" } : undefined);
      json(response,200,{history,summary,action,...(snapshot?{snapshot}:{}),result:{
        attemptId:text(attempt,"id"),attemptNumber:Number(attempt.attempt_number),resultId:text(performance,"id"),
        outcome:text(performance,"outcome"),accepted:text(performance,"outcome")==="passed",feedback:performance.feedback,
        evaluatorKind:text(performance,"evaluator_kind"),evaluatedAt:text(performance,"evaluated_at"),
        response:attemptResponse,attachments:attachments.map(row => ({ id: text(row, "id"), title: text(row, "title") })),
        ...(historicalResult ? {historicalResult:true} : {}),
        ...(evaluation ? { evaluation } : {})
      }}); return;
    }
    const server = await requireTeacher(user.id);
    response.setHeader("Cache-Control","private, no-store");
    if((request.query.courseId!==undefined && !learnerCourseId?.trim()) ||
      (request.query.scope!==undefined && request.query.scope!=="owned" && request.query.scope!=="invited"))
      throw new ApiError(400,"invalid_review_scope","请选择有效的评阅范围。");
    const submissions=await reviewQueue(server,user.id,{course:learnerCourseId,
      owned:request.query?.scope==="owned",invited:request.query?.includeInvitations==="1",
      onlyInvited:request.query?.scope==="invited"});
    json(response,200,{submissions});
    return;
  }
  if (request.method !== "POST") return methodNotAllowed(response, ["GET", "POST"]);
  if (request.body?.action==="find-private-workflows" || request.body?.action==="adopt-private-workflow") {
    const {courseId,sourceAssignment,resourceVersion}=request.body;
    if(typeof courseId!=="string")throw new ApiError(400,"invalid_course","请选择私有课。");
    const server=createServerSupabase();
    if(request.body.action==="find-private-workflows"){
      const result=await server.rpc("available_private_workflows",{p_owner:user.id,p_course:courseId});
      json(response,200,{items:dataOrThrow(result.data,result.error,"读取适用的正式工作流")});return;
    }
    if(typeof sourceAssignment!=="string" || typeof resourceVersion!=="string")throw new ApiError(400,"invalid_resource","请先预览任务。");
    const result=await server.rpc("adopt_private_workflow",{p_owner:user.id,p_course:courseId,p_source:sourceAssignment,p_version:resourceVersion});
    if(result.error)throw new ApiError(409,"workflow_resource_changed","课程范围或来源任务已变化，请重新选择。");
    json(response,200,{assignmentId:result.data});return;
  }
  if (request.body?.action === "suggest-private-work" || request.body?.action === "adopt-private-work") {
    const {courseId,proposalId}=request.body;
    if (typeof courseId!=="string") throw new ApiError(400,"invalid_course","请选择私有课");
    const server=createServerSupabase();
    if(request.body.action==="suggest-private-work") {json(response,200,await proposePersonalWork(server,client,user.id,courseId));return;}
    if(typeof proposalId!=="string" || !REVIEW_ATTEMPT_ID.test(proposalId)) throw new ApiError(400,"invalid_proposal","请选择作品建议");
    const saved=await server.rpc("apply_personal_work",{p_owner:user.id,p_course:courseId,p_id:proposalId});
    if(saved.error) throw new ApiError(409,"private_work_changed","标准或课程已更改，请刷新后重试");
    json(response,200,{assignmentId:saved.data});return;
  }
  if (request.body?.action==="supplement-work-proofs" || request.body?.action==="review-personal-goal") {
    const server=await requireTeacher(user.id);
    json(response,200,await savePlatformReview(server,user.id,request.body));
    return;
  }
  if (request.body?.action === "preview-standard-bindings" || request.body?.action === "approve-standard-bindings") {
    const server = await requireTeacher(user.id);
    const {courseId,assignmentId,rubric,bindings} = request.body;
    if (typeof courseId !== "string" || typeof assignmentId !== "string") throw new ApiError(400,"invalid_target","请选择课程和作业");
    if (request.body.action === "preview-standard-bindings") {
      json(response,200,await previewStandardBindings(server,courseId,assignmentId)); return;
    }
    if (!Array.isArray(bindings) || !Array.isArray(rubric)) throw new ApiError(400,"missing_bindings","需要确认建议");
    const saved = await server.rpc("approve_course_standard_bindings", {p_actor:user.id,p_course:courseId,p_assignment:assignmentId,p_rubric:rubric,p_bindings:bindings});
    if (saved.error) throw new ApiError(409,"binding_conflict","标准或量规发生变化，请重新生成建议");
    json(response,200,{count:saved.data}); return;
  }
  const body = request.body as { action?: "start-material" | "start-assignment" | "submit-assignment" | "accept-assignment" | "evaluate-assignment" | "handoff-assignment-evaluation" | "withdraw-attempt"; nodeId?: string; courseId?: string; materialId?: string; segmentId?: string; revision?: string; assignmentId?: string; learnerUserId?: string; idempotencyKey?: string; response?: unknown; actionRunId?: string; conversation?: boolean; attemptId?: string; repeatAttemptId?: string; evaluator?: unknown; assistantSessionId?: string; source?: "panel" | "assistant" };
  if (!body.action) throw new ApiError(400, "invalid_learning_action", "An action is required");
  if (!["start-material","start-assignment","submit-assignment","accept-assignment","evaluate-assignment","handoff-assignment-evaluation","withdraw-attempt"].includes(body.action)) throw new ApiError(400,"invalid_learning_action","Unsupported learning action");
  if (body.conversation != null && typeof body.conversation !== "boolean") throw new ApiError(400,"invalid_conversation_flag","Conversation flag must be boolean");
  if (body.evaluator != null && body.evaluator !== "teacher" && body.evaluator !== "ai") throw new ApiError(400, "invalid_evaluator", "The evaluator must be teacher or ai");
  if (body.action === "start-material") {
    if (request.body.expectedUserId !== undefined && request.body.expectedUserId !== user.id)
      throw new ApiError(403, "progress_owner_changed", "学习账号已切换，请重新打开课程。");
    if (typeof body.nodeId !== "string" || !body.nodeId || typeof body.courseId !== "string" || !body.courseId ||
        typeof body.materialId !== "string" || !body.materialId ||
        (body.segmentId !== undefined && (typeof body.segmentId !== "string" || !body.segmentId))) throw new ApiError(400, "invalid_learning_action", "请选择课程、学习点和资料。");
    const activity = await writeCourseMembership(client, user.id, body.courseId, {
      activityVersion: request.body.activityVersion,
      operation: "open", materialId: body.materialId, nodeId: body.nodeId, revision: body.revision, segmentId: body.segmentId,
    });
    json(response, 200, { status: "learning", activityVersion: activity.activityVersion, activityMatched: activity.activityMatched, changed: activity.changed }); return;
  }
  if (body.action === "withdraw-attempt") {
    if (!body.courseId || !body.assignmentId || !body.attemptId) throw new ApiError(400, "invalid_learning_action", "courseId, assignmentId and attemptId are required");
    if (body.source !== "panel" && body.source !== "assistant") throw new ApiError(400, "invalid_withdrawal_source", "source must be panel or assistant");
    const {withdrawn,attemptId,alreadyWithdrawn,restoredStatus}=await withdrawPractice(client,user.id,{
      courseId:body.courseId,assignmentId:body.assignmentId,attemptId:body.attemptId,source:body.source,
    });
    json(response,200,{withdrawn,attemptId,alreadyWithdrawn,restoredStatus});return;
  }
  if (usesBrowserAI() &&
      (body.action === "evaluate-assignment" || body.action === "handoff-assignment-evaluation" || body.evaluator === "ai")) {
    throw new ApiError(410, "CLOUD_EVALUATION_DISABLED", "请使用自己配置的模型生成个人反馈，或提交给老师审查。");
  }
  if (body.action === "evaluate-assignment" || body.action === "handoff-assignment-evaluation") {
    if (!body.courseId || !body.assignmentId || !body.attemptId) throw new ApiError(400, "invalid_learning_action", "courseId, assignmentId and attemptId are required");
    await requirePublishedCourse(client, body.courseId);
    const assignmentResult = await client.from("course_assignments").select("id,mode,experience").eq("course_id", body.courseId).eq("id", body.assignmentId).maybeSingle();
    const assignment = dataOrThrow(assignmentResult.data as Row | null, assignmentResult.error, "Evaluation Assignment lookup");
    if (!assignment) throw new ApiError(404, "assignment_not_found", "无法访问这项实践任务。");
    if (body.action === "evaluate-assignment") {
      json(response, 200, await evaluateAssignmentAttempt({
        userClient: client, userId: user.id, courseId: body.courseId,
        assignmentId: body.assignmentId, attemptId: body.attemptId
      })); return;
    }
    json(response, 200, await handoffAssignmentEvaluation({
      userClient: client, userId: user.id, courseId: body.courseId,
      assignmentId: body.assignmentId, attemptId: body.attemptId
    })); return;
  }
  if (!body.courseId || !body.assignmentId) throw new ApiError(400, "invalid_learning_action", "courseId and assignmentId are required");
  if (body.action === "accept-assignment")
    throw new ApiError(409,"review_receipt_required","请打开原提交，按原验收标准批阅。");
  const result=await executePractice(client,user.id,{
    courseRevision:request.body.courseRevision,expectedUserId:request.body.expectedUserId,
    activeRouteVersionId:request.body.activeRouteVersionId,
    courseId:body.courseId,assignmentId:body.assignmentId,action:body.action==="start-assignment"?"start-assignment":"submit-assignment",
    actionRunId:body.actionRunId,repeatAttemptId:body.repeatAttemptId,idempotencyKey:body.idempotencyKey,
    response:body.response,evaluator:body.evaluator,practiceInputs:request.body?.practiceInputs,practiceRun:request.body?.practiceRun,
  });
  json(response,200,result);
});
