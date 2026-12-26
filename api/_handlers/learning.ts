import {projectedDelivery} from "../../src/features/course/practice/resultContract.js";
import {selectedReceipt} from "../../src/features/course/practice/resultDelivery.js";
import {reviewAccess} from "../../src/shared/learning/practiceLifecycle.js";
import {selectedSubmission} from "../../src/shared/learning/submissionHistory.js";
import {ownerAttemptLocations} from "../_lib/attemptLocations.js";
import {reviewBasis} from "../_lib/reviewBasis.js";
import {executePractice,withdrawPractice} from "../_lib/practiceCommand.js";
import {planCPreview} from "../_lib/planCPreview.js";
import { usesBrowserAI } from "../_lib/runtime.js";
import { invitedWorkflowReviews, reviewerOptions } from "../_lib/privateWorkflowReviews.js";
import { proposePersonalWork } from "../_lib/personalCourseWork.js";
import { previewStandardBindings } from "../_lib/standardBindings.js";
import { parseResultPresentation } from "../../src/shared/workflow/resultPresentation.js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createServerSupabase, createUserSupabase } from "../_lib/supabase.js";
import { ApiError, handleApi, json, methodNotAllowed } from "../_lib/http.js";
import { allRows, dataOrThrow } from "../_lib/query.js";
import { activateCourse, requireCourseKnowledge, requirePublishedCourse } from "../_lib/courseMembership.js";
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
/** The queue carries only bounded identity metadata; full frozen documents are read per Attempt on demand. */
function reviewResponse(value: unknown) {
  const stored = value as Row | null;
  if (stored?.kind !== "workflow" || stored.workflowSnapshot == null) return stored;
  const snapshot = objectRow(stored.workflowSnapshot);
  if (!snapshot) return withoutSnapshot(stored);
  const projected = workflowProjection({
    workflowId: snapshot.workflowId, name: snapshot.name, revision: snapshot.revision, definitionHash: snapshot.definitionHash,
  }) as Row;
  return { kind: "workflow", ...(snapshot.delivery==="definition"?{}:{runId:stored.runId}), workflowSnapshot: {
    ...(snapshot.delivery==="definition" || projectedDelivery(snapshot.delivery)?{delivery:snapshot.delivery}:{}),
    workflowId: projected.workflowId, name: projected.name, revision: projected.revision, definitionHash: projected.definitionHash,
  } };
}
/** Return the complete stored frozen document for exactly one eligible Attempt, re-projected before transport. */
async function reviewAttemptResponse(value: unknown) {
  const stored = value as Row | null;
  if (stored?.kind !== "workflow" || stored.workflowSnapshot == null) return stored;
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
  const reviewAttemptId = typeof request.query?.reviewAttemptId === "string" ? request.query.reviewAttemptId : undefined;
  if (reviewAttemptId !== undefined) {
    if (request.method !== "GET") return methodNotAllowed(response, ["GET"]);
    if (!REVIEW_ATTEMPT_ID.test(reviewAttemptId)) throw new ApiError(400, "invalid_review_attempt", "A valid submitted Attempt identity is required");
    const server = await requireTeacher(user.id);
    const attemptResult = await server.from("learning_attempts")
      .select("id,user_id,course_id,assignment_id,action_run_id,attempt_number,submitted_at,withdrawn_at,response")
      .eq("id", reviewAttemptId).maybeSingle();
    const attempt = dataOrThrow(attemptResult.data as Row | null, attemptResult.error, "Review Attempt lookup");
    if (attempt?.withdrawn_at && planCPreview() && attempt.user_id!==user.id && !attempt.action_run_id) {
      const grant=await server.rpc("practice_review_courses",{p_reviewer:user.id}).eq("course_id",attempt.course_id).maybeSingle();
      if(dataOrThrow(grant.data,grant.error,"Withdrawn review scope")){
        json(response,200,{submission:{attemptId:reviewAttemptId,submittedAt:attempt.submitted_at,withdrawnAt:attempt.withdrawn_at}});
        return;
      }
    }
    if (!attempt || attempt.withdrawn_at != null) throw new ApiError(404, "review_attempt_not_found", "This submitted Attempt is not available for review");
    const basis=planCPreview()?(await reviewBasis(server,user.id,[reviewAttemptId])).get(reviewAttemptId):undefined;
    const visibility = planCPreview()?{data:basis,error:null}:await server.from("courses").select("id").eq("id",text(attempt,"course_id")).eq("course_type","standard").maybeSingle();
    if (!dataOrThrow(visibility.data,visibility.error,"Review course visibility")) {
      const grant=await server.from("pending_private_workflow_reviews").select("attempt_id").eq("attempt_id",reviewAttemptId).eq("reviewer_id",user.id).maybeSingle();
      if(!dataOrThrow(grant.data,grant.error,"Private review permission")) throw new ApiError(404,"review_unavailable","Submission unavailable");
    }
    let history:Row|undefined;
    if (attempt.action_run_id == null) {
      const stateResult = await server.from("user_assignment_states").select("status,submitted_at")
        .eq("user_id", text(attempt, "user_id")).eq("course_id", text(attempt, "course_id")).eq("assignment_id", text(attempt, "assignment_id"))
        .in("status", ["submitted", "accepted","needs_revision"]).maybeSingle();
      const state = dataOrThrow(stateResult.data as Row | null, stateResult.error, "Review Assignment state lookup");

      const latestResult = await server.from("learning_attempts").select("id")
        .eq("user_id", text(attempt, "user_id")).eq("course_id", text(attempt, "course_id")).eq("assignment_id", text(attempt, "assignment_id"))
        .is("action_run_id", null).is("withdrawn_at", null)
        .order("attempt_number", { ascending: false }).limit(1).maybeSingle();
      const latest = dataOrThrow(latestResult.data as Row | null, latestResult.error, "Latest Workflow review Attempt lookup");
      const current=latest?.id===attempt.id && state?.submitted_at===attempt.submitted_at;
      if (!current && !basis) throw new ApiError(404,"review_attempt_not_found","Submission unavailable");
      if (basis && reviewAccess(attempt.withdrawn_at,current,state?.status==="submitted")==="history") {
        const result=await server.from("performance_results").select("feedback,evaluated_at")
          .eq("attempt_id",reviewAttemptId).order("version",{ascending:false}).limit(1).maybeSingle();
        const saved=dataOrThrow(result.data,result.error,"Historical review feedback");
        history={readOnlyReason:"此版本仅供查阅。",feedback:saved?.feedback,evaluatedAt:saved?.evaluated_at};
      }
    } else {
      const result = await server.from("performance_results").select("outcome,version")
        .eq("attempt_id", text(attempt, "id")).order("version", { ascending: false }).limit(1).maybeSingle();
      const latest = dataOrThrow(result.data as Row | null, result.error, "Review PerformanceResult lookup");
      if (!latest || text(latest, "outcome") === "failed") throw new ApiError(404, "review_attempt_not_found", "This submitted Attempt is not available for review");
    }
    const restricted=objectRow(objectRow(attempt.response)?.workflowSnapshot)?.delivery;
    const definitionOnly=restricted==="definition" || projectedDelivery(restricted);
    const selectedFiles = definitionOnly?undefined:objectRow(attempt.response)?.attachmentSourceIds;
    const ids = Array.isArray(selectedFiles) ? selectedFiles.filter((id): id is string => typeof id === "string" && REVIEW_ATTEMPT_ID.test(id)) : [];
    const attachments = ids.length ? await server.from("user_evidence_sources")
      .select("id,title,parsed_lines,source_sha256").eq("user_id",text(attempt,"user_id")).in("id",ids)
      .eq("parse_status","ready") : {data:[],error:null};
    const files = dataOrThrow(attachments.data,attachments.error,"Submitted attachment review");
    json(response, 200, { submission: {
      ...basis,...history,
      attemptId: text(attempt, "id"), attemptNumber: Number(attempt.attempt_number), submittedAt: text(attempt, "submitted_at"),
      learnerUserId: text(attempt, "user_id"), courseId: text(attempt, "course_id"), assignmentId: text(attempt, "assignment_id"),
      response: await reviewAttemptResponse(attempt.response),
      ...(!definitionOnly && objectRow(attempt.response)?.practiceInputs ? {inputs:await (async()=>{
        const result=await server.rpc("platform_submitted_inputs",{p_actor:user.id,p_attempt:reviewAttemptId});
        return dataOrThrow(result.data,result.error,"Submitted output references");
      })()} : {}),
      ...(ids.length ? { attachments:ids.flatMap(id => {
        const file=files.find(row=>row.id===id);
        return file ? [{id, title:file.title, sha256:file.source_sha256, lines:file.parsed_lines}] : [];
      }) } : {}),
    } });
    return;
  }
  if (request.method === "GET") {
    const assignmentId = typeof request.query.assignmentId === "string" ? request.query.assignmentId : undefined;
    const learnerCourseId = typeof request.query.courseId === "string" ? request.query.courseId : undefined;
    if (assignmentId && learnerCourseId) {
      const actionRunId = typeof request.query.actionRunId === 'string' ? request.query.actionRunId : undefined;
      const attemptId = typeof request.query.attemptId === 'string' ? request.query.attemptId : undefined;
      // History keeps withdrawn Attempts visible; only a counting Attempt can
      // supply the current result. Counts come from the full owned set, never
      // from the truncated display slice.
      let historyQuery = client.from("learning_attempts").select("id,attempt_number,response,submitted_at,withdrawn_at,withdrawal_source,action_run_id").eq("user_id",user.id).eq("course_id",learnerCourseId).eq("assignment_id",assignmentId);
      if (actionRunId) historyQuery = historyQuery.eq('action_run_id', actionRunId);
      const allAttempts = await allRows(historyQuery.order("attempt_number",{ascending:false}),"Assignment Attempt history lookup");
      const historyIds = allAttempts.map(row => text(row,"id"));
      const resultRows: Row[] = [];
      for (let index = 0; index < historyIds.length; index += 100) {
        const ids = historyIds.slice(index, index + 100);
        const historyResults = await client.from("performance_results").select("id,attempt_id,outcome,feedback,evaluated_at,version,evaluator_kind").in("attempt_id",ids).order("version",{ascending:false});
        resultRows.push(...dataOrThrow(historyResults.data as Row[] | null, historyResults.error, "Assignment Result history lookup"));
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
      const selected=attemptId && allHistory.find(h=>h.attemptId===attemptId);
      if(selected&&!history.includes(selected))history.push(selected);
      const attempt=selectedSubmission(allAttempts,row=>text(row,"id"),row=>row.withdrawn_at!=null,attemptId);
      if (!attempt) { json(response,200,{result:null,history,summary}); return; }
      const resultId=typeof request.query.resultId==="string"?request.query.resultId:undefined;
      const performance=resultId===undefined ? latestResultByAttempt.get(text(attempt,"id")) :
        resultRows.find(row=>text(row,"attempt_id")===attemptId && text(row,"id")===resultId);
      if(resultId!==undefined && !performance){json(response,200,{result:null,history,summary});return}
      const snapshot=attemptId && planCPreview() ? {
        attemptId,attemptNumber:Number(attempt.attempt_number),response:attempt.response,
        submittedAt:text(attempt,"submitted_at"),withdrawnAt:attempt.withdrawn_at,
        location:(await ownerAttemptLocations(user.id,[{...attempt,course_id:learnerCourseId,assignment_id:assignmentId}])).get(attemptId)
      } : undefined;
      if (!performance) { json(response,200,{result:null,history,summary,...(snapshot?{snapshot}:{})}); return; }
      const attemptResponse = (attempt.response ?? {}) as Row;
      const attachmentIds = Array.isArray(attemptResponse.attachmentSourceIds)
        ? attemptResponse.attachmentSourceIds.filter((id): id is string => typeof id === "string")
        : [];
      const attachmentsResult = attachmentIds.length
        ? await client.from("user_evidence_sources").select("id,title").eq("user_id", user.id).in("id", attachmentIds)
        : { data: [], error: null };
      const attachments = dataOrThrow(attachmentsResult.data as Row[] | null, attachmentsResult.error, "Practice attachment names");
      const evaluation = await readAssignmentEvaluationStatus(createServerSupabase(), text(attempt,"id"));
      json(response,200,{history,summary,...(snapshot?{snapshot}:{}),result:{
        attemptId:text(attempt,"id"),attemptNumber:Number(attempt.attempt_number),resultId:text(performance,"id"),
        outcome:text(performance,"outcome"),accepted:text(performance,"outcome")==="passed",feedback:performance.feedback,
        evaluatorKind:text(performance,"evaluator_kind"),evaluatedAt:text(performance,"evaluated_at"),
        response:attempt.response,attachments:attachments.map(row => ({ id: text(row, "id"), title: text(row, "title") })),
        ...(evaluation ? { evaluation } : {})
      }}); return;
    }
    const server = await requireTeacher(user.id);
    const courseId = learnerCourseId;
    if (request.query?.scope === "invited") {
      json(response, 200, { submissions: await invitedWorkflowReviews(server, user.id, courseId) });
      return;
    }
    const invited = request.query?.includeInvitations==="1" ? await invitedWorkflowReviews(server,user.id,courseId) : [];
    const scopedCourses = client.from("courses").select("id").eq("course_type","standard");
    const reviewCourses = await allRows((request.query?.scope === "owned" ? scopedCourses.eq("author_user_id",user.id) : scopedCourses).order("id"),"Reviewable courses");
    const authorized=planCPreview()?new Set((await allRows(server.rpc("practice_review_courses",{p_reviewer:user.id})
      .order("course_id"),"Review scope")).map(r=>r.course_id)):null;
    const reviewCourseIds = reviewCourses.map(row=>String(row.id)).filter(id=>!authorized||authorized.has(id));
    if (!reviewCourseIds.length || (courseId && !reviewCourseIds.includes(courseId))) {
      json(response,200,{submissions:invited}); return;
    }
    const goalCriteria = planCPreview()?[]:await allRows(server.from("personal_learning_goal_criteria")
      .select("course_id,assignment_id,criterion_id,criterion_version,rubric_text").order("position").order("criterion_id"), "Review criteria");
    const definitions = planCPreview()?[]:await allRows(server.from("course_assignments").select("course_id,id,acceptance_criteria").order("course_id").order("id"), "Review rubric");
    const [coverages,standards] = await Promise.all([
      allRows(server.from("assignment_coverages").select("course_id,assignment_id,node_id").order("course_id").order("id"),"Assessed knowledge"),
      allRows(server.from("mastery_criteria").select("id,version,title,knowledge_id").eq("status","active").order("id").order("version"),"Current standards")
    ]);
    const standardsFor = (task: Row) => {
      const nodes = new Set(coverages.filter(row => row.course_id===task.course_id && row.assignment_id===task.assignment_id).map(row=>row.node_id));
      return standards.filter(row => nodes.has(row.knowledge_id)).map(row=>({id:row.id,version:row.version,title:row.title}));
    };
    const criteriaFor = (row: Row) => {
      const approved = goalCriteria.filter(link => link.course_id === row.course_id && link.assignment_id === row.assignment_id);
      if (!approved.length && !standardsFor(row).length) return [];
      const rubric = definitions.find(task => task.course_id === row.course_id && task.id === row.assignment_id)?.acceptance_criteria;
      return Array.isArray(rubric) ? rubric.map(text => {
        const link = approved.find(item => item.rubric_text === text);
        return {rubric:text, criterionId:link?.criterion_id, version:link?.criterion_version};
      }) : [];
    };
    let statesQuery = server.from("user_assignment_states").select("user_id,course_id,assignment_id,status,submitted_at,accepted_at").in("course_id",reviewCourseIds).in("status", ["submitted", "accepted","needs_revision"]).order("submitted_at", { ascending: false });
    if (courseId) statesQuery = statesQuery.eq("course_id", courseId);
    const states=(await allRows(statesQuery.order("user_id").order("course_id").order("assignment_id"),"Assignment submissions lookup"))
      .filter(row=>row.user_id!==user.id);
    let standaloneQuery = server.from("learning_attempts").select("id,user_id,course_id,assignment_id,attempt_number,submitted_at,response")
      .is("action_run_id", null).is("withdrawn_at", null).order("id");
    standaloneQuery = standaloneQuery.in("course_id",reviewCourseIds);
    if (courseId) standaloneQuery = standaloneQuery.eq("course_id", courseId);
    const standaloneAttempts = await allRows(standaloneQuery, "Standalone Workflow review attempts");
    const latestReviews = new Map<string, Row>();
    const versions=new Map<string,Row[]>();
    const reviewKey = (row: Row) => JSON.stringify([row.user_id, row.course_id, row.assignment_id]);
    for (const attempt of standaloneAttempts) {
      const key = reviewKey(attempt);
      if(authorized && attempt.user_id!==user.id) {
        const group=versions.get(key)??[];
        group.push({attemptId:attempt.id,attemptNumber:attempt.attempt_number,submittedAt:attempt.submitted_at});
        versions.set(key,group);
      }
      const previous = latestReviews.get(key);
      if (!previous || Number(attempt.attempt_number) > Number(previous.attempt_number)) latestReviews.set(key, attempt);
    }
    let actionAttemptsQuery = server.from('learning_attempts').select('id,user_id,course_id,assignment_id,action_run_id,attempt_number,submitted_at,response').not('action_run_id', 'is', null).is('withdrawn_at', null).order('id');
    actionAttemptsQuery = actionAttemptsQuery.in("course_id",reviewCourseIds);
    if (courseId) actionAttemptsQuery = actionAttemptsQuery.eq('course_id', courseId);
    const actionAttempts = (await allRows(actionAttemptsQuery, 'Action Assignment review attempts')).filter(a=>a.user_id!==user.id);
    const actionResults = actionAttempts.length ? await allRows(server.from('performance_results').select('attempt_id,outcome,version,evaluated_at').in('attempt_id', actionAttempts.map(row => row.id)).order('id'), 'Action review results') : [];
    const currentActionResults = actionAttempts.flatMap(attempt => {
      const result = actionResults.filter(row => row.attempt_id === attempt.id).sort((a, b) => Number(b.version) - Number(a.version))[0];
      return result && result.outcome !== 'failed' ? [{ attempt, result }] : [];
    });
    const learnerIds = [...new Set([...states.map((state) => text(state, "user_id")), ...actionAttempts.map(attempt => String(attempt.user_id))])];
    const profilesResult = learnerIds.length ? await server.from("profiles").select("id,display_name").in("id", learnerIds) : { data: [], error: null };
    const profiles = dataOrThrow(profilesResult.data as Row[] | null, profilesResult.error, "Assignment learner profiles lookup");
    const reviewed = await allRows(server.from("performance_results").select("id,attempt_id,version,outcome,feedback,evaluated_at").in("course_id",reviewCourseIds)
      .order("version",{ascending:false}).order("id"),"Frozen result versions");
    const displayNameById = new Map(profiles.map((profile) => [text(profile, "id"), text(profile, "display_name")]));
    // Resolve only IDs already admitted by the existing teacher queue.
    const attemptIds=[...latestReviews.values(),...currentActionResults.map(entry=>entry.attempt)].map(row=>String(row.id));
    const frozen=planCPreview()?await reviewBasis(server,user.id,attemptIds):undefined;
    function reviewTerms(task:Row,attempt?:Row){
      const saved=attempt && frozen?.get(String(attempt.id));
      if(!frozen)return {criteria:criteriaFor(task),standards:standardsFor(task)};
      if(!saved)return {criteria:[],standards:[],readOnlyReason:"缺少原始提交或验收标准，暂时只能查看。"};
      const result=reviewed.find(row=>row.attempt_id===attempt?.id);
      return {...saved,feedback:result?.feedback,evaluatedAt:result?.evaluated_at,
        standards:saved.termsChanged||saved.readOnlyReason?[]:standardsFor(task)};
    }
    json(response, 200, { submissions: [...invited,...states.filter(state=>!frozen || latestReviews.get(reviewKey(state))?.submitted_at===state.submitted_at).map((state) => {
      const attempt = latestReviews.get(reviewKey(state));
      const matching = attempt && attempt.submitted_at === state.submitted_at;
      return {
        learnerUserId: text(state, "user_id"), learnerName: displayNameById.get(text(state, "user_id")) || "Learner",
        courseId: text(state, "course_id"), assignmentId: text(state, "assignment_id"), status: text(state, "status"),
        submittedAt: state.submitted_at == null ? undefined : text(state, "submitted_at"), acceptedAt: state.accepted_at == null ? undefined : text(state, "accepted_at"),
        ...(matching && authorized ? {versions:versions.get(reviewKey(state))?.filter(v=>v.attemptId!==attempt.id)
          .sort((a,b)=>Number(b.attemptNumber)-Number(a.attemptNumber))} : {}),
        ...(matching && objectRow(attempt.response)?.practiceInputs &&
          !objectRow(objectRow(attempt.response)?.workflowSnapshot)?.delivery?{hasInputs:true}:{}),
        ...reviewTerms(state,matching?attempt:undefined), resultId: matching ? reviewed.find(result=>result.attempt_id===attempt.id)?.id : undefined,
        ...(matching ? { attemptId: String(attempt.id), attemptNumber: Number(attempt.attempt_number), response: reviewResponse(attempt.response) } : {}),
      };
    }), ...currentActionResults.map(({ attempt, result }) => ({
      learnerUserId: String(attempt.user_id), learnerName: displayNameById.get(String(attempt.user_id)) || 'Learner',
      courseId: String(attempt.course_id), assignmentId: String(attempt.assignment_id), status: result.outcome === 'passed' ? 'accepted' : 'submitted',
      submittedAt: String(attempt.submitted_at), acceptedAt: result.outcome === 'passed' ? String(result.evaluated_at) : undefined,
      ...reviewTerms(attempt,attempt),
      attemptId: String(attempt.id), actionRunId: String(attempt.action_run_id), attemptNumber: Number(attempt.attempt_number), response: reviewResponse(attempt.response),
    }))] });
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
  if (request.body?.action === "supplement-work-proofs") {
    const server=await requireTeacher(user.id);
    const {attemptId,resultId,proofs}=request.body;
    if (!REVIEW_ATTEMPT_ID.test(attemptId) || !REVIEW_ATTEMPT_ID.test(resultId) || !Array.isArray(proofs)) throw new ApiError(400,"invalid_review","缺少作品版本或证据");
    const result=await server.rpc("supplement_work_proofs",{p_reviewer:user.id,p_attempt:attemptId,p_expected_result:resultId,p_proofs:proofs});
    if(result.error) throw new ApiError(409,"review_conflict","作品、评价或标准发生变化，请刷新核对");
    json(response,200,{count:result.data});return;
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
  const body = request.body as { action?: "start-material" | "start-assignment" | "submit-assignment" | "accept-assignment" | "evaluate-assignment" | "handoff-assignment-evaluation" | "withdraw-attempt" | "review-personal-goal"; judgments?: unknown; nodeId?: string; courseId?: string; materialId?: string; assignmentId?: string; learnerUserId?: string; idempotencyKey?: string; response?: unknown; actionRunId?: string; conversation?: boolean; attemptId?: string; repeatAttemptId?: string; evaluator?: unknown; assistantSessionId?: string; source?: "panel" | "assistant" };
  if (!body.action) throw new ApiError(400, "invalid_learning_action", "An action is required");
  if (!["start-material","start-assignment","submit-assignment","accept-assignment","evaluate-assignment","handoff-assignment-evaluation","withdraw-attempt","review-personal-goal"].includes(body.action)) throw new ApiError(400,"invalid_learning_action","Unsupported learning action");
  if (body.action === "review-personal-goal") {
    const server = await requireTeacher(user.id);
    if (typeof body.attemptId !== "string" || !REVIEW_ATTEMPT_ID.test(body.attemptId) || !Array.isArray(body.judgments) || body.judgments.length > 30) {
      throw new ApiError(400, "invalid_rubric_judgments", "需要正式提交与完整的分项判定");
    }
    const result = await server.rpc("review_work_and_standards", {
      p_reviewer: user.id, p_attempt: body.attemptId, p_judgments: body.judgments, p_proofs: request.body.proofs ?? []
    });
    if(result.error?.code==="PT409")throw new ApiError(409,"practice_terms_changed","缺少原始题面或验收标准，暂时只能查看。");
    if (result.error?.code === "42501") throw new ApiError(403, "reviewer_authority_required", "需要独立评审权限");
    if (result.error?.code === "P0002") throw new ApiError(404, "review_attempt_not_found", "没有找到该提交");
    if (result.error?.code === "22023" || result.error?.code === "23514") {
      throw new ApiError(409, "invalid_rubric_judgments", "提交或量规已变更，请刷新后重新核对分项");
    }
    json(response, 200, { result: dataOrThrow(result.data, result.error, "Criterion review")[0] });
    return;
  }
  if (body.conversation != null && typeof body.conversation !== "boolean") throw new ApiError(400,"invalid_conversation_flag","Conversation flag must be boolean");
  if (body.evaluator != null && body.evaluator !== "teacher" && body.evaluator !== "ai") throw new ApiError(400, "invalid_evaluator", "The evaluator must be teacher or ai");
  if (body.action === "start-material") {
    if (!body.nodeId || !body.courseId || !body.materialId) throw new ApiError(400, "invalid_learning_action", "nodeId, courseId and materialId are required");
    await requireCourseKnowledge(client, body.courseId, body.nodeId);
    const [materialResult, coverageResult] = await Promise.all([
      client.from("materials").select("id").eq("course_id", body.courseId).eq("id", body.materialId).maybeSingle(),
      client.from("material_knowledge_coverages").select("id").eq("course_id", body.courseId).eq("material_id", body.materialId).eq("node_id", body.nodeId).limit(1)
    ]);
    const material = dataOrThrow(materialResult.data as Row | null, materialResult.error, "Material learning lookup");
    const coverage = dataOrThrow(coverageResult.data as Row[] | null, coverageResult.error, "Material Knowledge coverage lookup");
    if (!material || !coverage.length) throw new ApiError(404, "material_learning_unavailable", "This Material is not available for the selected learning content");
    await activateCourse(client, user.id, body.courseId);
    json(response, 200, { status: "learning" }); return;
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
    if (!assignment) throw new ApiError(404, "assignment_not_found", "Assignment is unavailable");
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
  if (body.action === "accept-assignment") {
    if(planCPreview())throw new ApiError(409,"review_receipt_required","请打开原提交，按原验收标准批阅。");
    if (!body.learnerUserId) throw new ApiError(400, "invalid_learning_action", "learnerUserId is required");
    const server = await requireTeacher(user.id);
    const course = await client.from("courses").select("id").eq("id",body.courseId).eq("course_type","standard").maybeSingle();
    if (!dataOrThrow(course.data,course.error,"Review course")) throw new ApiError(403,"item_review_required","私有课程作品需由获邀评审者逐项评价。");
    const stateResult = await server.from("user_assignment_states").select("status,started_at,submitted_at").eq("user_id", body.learnerUserId).eq("course_id", body.courseId).eq("assignment_id", body.assignmentId).maybeSingle();
    const state = dataOrThrow(stateResult.data as Row | null, stateResult.error, "Assignment submission lookup");
    if (!body.attemptId && (!state || text(state, "status") !== "submitted")) throw new ApiError(409, "assignment_not_submitted", "Only a submitted Assignment can be accepted");
    const reviewResult = await server.rpc("record_manual_assignment_review", { p_learner_user_id: body.learnerUserId, p_course_id: body.courseId, p_assignment_id: body.assignmentId, p_reviewer_user_id: user.id, ...(body.attemptId ? { p_attempt_id: body.attemptId } : {}) });
    if(reviewResult.error?.code==="PT409")throw new ApiError(409,"practice_terms_changed","任务或评价要求已有变化，请核对原提交。");
    if(reviewResult.error?.code==="P0002" || reviewResult.error?.code==="23514")
      throw new ApiError(409,"review_unavailable","该提交已撤回或评价状态已更新，请刷新后核对。");
    dataOrThrow(reviewResult.data, reviewResult.error, "Manual Assignment acceptance");
    // Manual review updates the Assignment/Result state; it never writes a
    // conversation operation message (batch 1).
    json(response, 200, { status: "accepted", accepted: true }); return;
  }
  const result=await executePractice(client,user.id,{
    courseId:body.courseId,assignmentId:body.assignmentId,action:body.action==="start-assignment"?"start-assignment":"submit-assignment",
    actionRunId:body.actionRunId,repeatAttemptId:body.repeatAttemptId,idempotencyKey:body.idempotencyKey,
    response:body.response,evaluator:body.evaluator,practiceInputs:request.body?.practiceInputs,practiceRun:request.body?.practiceRun,
  });
  json(response,200,result);
});
