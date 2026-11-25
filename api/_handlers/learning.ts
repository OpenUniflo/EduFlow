import { parseResultPresentation } from "../../src/shared/workflow/resultPresentation.js";
import { readActiveVersion } from '../_lib/routePlanning.js';
import { isArtifactPracticeExecutor } from '../../src/shared/learning/practiceBoundary.js';
import { isDeepStrictEqual } from "node:util";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createServerSupabase, createUserSupabase } from "../_lib/supabase.js";
import { ApiError, handleApi, json, methodNotAllowed } from "../_lib/http.js";
import { allRows, dataOrThrow } from "../_lib/query.js";
import { activateCourse, requireCourseKnowledge, requirePublishedCourse } from "../_lib/courseMembership.js";
import { evaluateAssignmentResponse, parseAssignmentResponse } from "../_lib/assignmentEvaluator.js";
import { freezeAssignmentWorkflow, projectAssignmentWorkflowReferences } from "../_lib/assignmentWorkflowSnapshot.js";
import { evaluateAssignmentAttempt, handoffAssignmentEvaluation, readAssignmentEvaluationStatus } from "../_lib/assignmentAiEvaluation.js";
import { workflowProjection } from "../_lib/workflowV2Protocol.js";

import { readAssignmentEligibility } from "../_lib/assignmentEligibility.js";
import { requireAssignmentActionRun } from "../_lib/edgeActionRuns.js";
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
  return { kind: "workflow", runId: stored.runId, workflowSnapshot: {
    workflowId: projected.workflowId, name: projected.name, revision: projected.revision, definitionHash: projected.definitionHash,
  } };
}
/** Return the complete stored frozen document for exactly one eligible Attempt, re-projected before transport. */
async function reviewAttemptResponse(value: unknown) {
  const stored = value as Row | null;
  if (stored?.kind !== "workflow" || stored.workflowSnapshot == null) return stored;
  const snapshot = objectRow(stored.workflowSnapshot);
  if (!snapshot) return withoutSnapshot(stored);
  const projected = workflowProjection(snapshot) as Row;
  const references = await projectAssignmentWorkflowReferences(projected.references ?? projected.workflowReferences);
  const resultPresentation = parseResultPresentation(projected.resultPresentation);
  return { ...stored, workflowSnapshot: {
    workflowId: projected.workflowId, name: projected.name, revision: projected.revision, definitionHash: projected.definitionHash,
    ...(projected.definition === undefined ? {} : { definition: projected.definition }),
    ...(references ? { references } : {}),
    ...(projected.output === undefined ? {} : { output: projected.output }),
    ...(resultPresentation ? { resultPresentation } : {}),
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
    if (!attempt || attempt.withdrawn_at != null) throw new ApiError(404, "review_attempt_not_found", "This submitted Attempt is not available for review");
    if (attempt.action_run_id == null) {
      const stored = objectRow(attempt.response);
      if (stored?.kind !== "workflow") throw new ApiError(404, "review_attempt_not_found", "This submitted Attempt is not available for review");
      // Standalone workflow Attempts reach the queue only when they match the
      // latest counting Assignment state and remain the latest such Attempt.
      const stateResult = await server.from("user_assignment_states").select("status,submitted_at")
        .eq("user_id", text(attempt, "user_id")).eq("course_id", text(attempt, "course_id")).eq("assignment_id", text(attempt, "assignment_id"))
        .in("status", ["submitted", "accepted"]).maybeSingle();
      const state = dataOrThrow(stateResult.data as Row | null, stateResult.error, "Review Assignment state lookup");
      if (!state || state.submitted_at !== attempt.submitted_at) throw new ApiError(404, "review_attempt_not_found", "This submitted Attempt is not available for review");
      const latestResult = await server.from("learning_attempts").select("id")
        .eq("user_id", text(attempt, "user_id")).eq("course_id", text(attempt, "course_id")).eq("assignment_id", text(attempt, "assignment_id"))
        .is("action_run_id", null).is("withdrawn_at", null).eq("response->>kind", "workflow")
        .order("attempt_number", { ascending: false }).limit(1).maybeSingle();
      const latest = dataOrThrow(latestResult.data as Row | null, latestResult.error, "Latest Workflow review Attempt lookup");
      if (!latest || text(latest, "id") !== text(attempt, "id")) throw new ApiError(404, "review_attempt_not_found", "This submitted Attempt is not available for review");
    } else {
      const result = await server.from("performance_results").select("outcome,version")
        .eq("attempt_id", text(attempt, "id")).order("version", { ascending: false }).limit(1).maybeSingle();
      const latest = dataOrThrow(result.data as Row | null, result.error, "Review PerformanceResult lookup");
      if (!latest || text(latest, "outcome") === "failed") throw new ApiError(404, "review_attempt_not_found", "This submitted Attempt is not available for review");
    }
    json(response, 200, { submission: {
      attemptId: text(attempt, "id"), attemptNumber: Number(attempt.attempt_number), submittedAt: text(attempt, "submitted_at"),
      learnerUserId: text(attempt, "user_id"), courseId: text(attempt, "course_id"), assignmentId: text(attempt, "assignment_id"),
      response: await reviewAttemptResponse(attempt.response),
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
      const attempt = attemptId
        ? allAttempts.find(row => text(row, "id") === attemptId) ?? null
        : allAttempts.find(row => row.withdrawn_at == null) ?? null;
      if (!attempt) { json(response,200,{result:null,history,summary}); return; }
      const performance = latestResultByAttempt.get(text(attempt,"id"));
      if (!performance) { json(response,200,{result:null,history,summary}); return; }
      const attemptResponse = (attempt.response ?? {}) as Row;
      const attachmentIds = Array.isArray(attemptResponse.attachmentSourceIds)
        ? attemptResponse.attachmentSourceIds.filter((id): id is string => typeof id === "string")
        : [];
      const attachmentsResult = attachmentIds.length
        ? await client.from("user_evidence_sources").select("id,title").eq("user_id", user.id).in("id", attachmentIds)
        : { data: [], error: null };
      const attachments = dataOrThrow(attachmentsResult.data as Row[] | null, attachmentsResult.error, "Practice attachment names");
      const evaluation = await readAssignmentEvaluationStatus(createServerSupabase(), text(attempt,"id"));
      json(response,200,{history,summary,result:{
        attemptId:text(attempt,"id"),attemptNumber:Number(attempt.attempt_number),resultId:text(performance,"id"),
        outcome:text(performance,"outcome"),accepted:text(performance,"outcome")==="passed",feedback:performance.feedback,
        evaluatorKind:text(performance,"evaluator_kind"),evaluatedAt:text(performance,"evaluated_at"),
        response:attempt.response,attachments:attachments.map(row => ({ id: text(row, "id"), title: text(row, "title") })),
        ...(evaluation ? { evaluation } : {})
      }}); return;
    }
    const server = await requireTeacher(user.id);
    const courseId = learnerCourseId;
    let statesQuery = server.from("user_assignment_states").select("user_id,course_id,assignment_id,status,submitted_at,accepted_at").in("status", ["submitted", "accepted"]).order("submitted_at", { ascending: false });
    if (courseId) statesQuery = statesQuery.eq("course_id", courseId);
    const statesResult = await statesQuery;
    const states = dataOrThrow(statesResult.data as Row[] | null, statesResult.error, "Assignment submissions lookup");
    let workflowAttemptsQuery = server.from("learning_attempts").select("id,user_id,course_id,assignment_id,attempt_number,submitted_at,response")
      .is("action_run_id", null).is("withdrawn_at", null).eq("response->>kind", "workflow").order("id");
    if (courseId) workflowAttemptsQuery = workflowAttemptsQuery.eq("course_id", courseId);
    const workflowAttempts = await allRows(workflowAttemptsQuery, "Standalone Workflow review attempts");
    const latestWorkflowReviews = new Map<string, Row>();
    const reviewKey = (row: Row) => JSON.stringify([row.user_id, row.course_id, row.assignment_id]);
    for (const attempt of workflowAttempts) {
      const key = reviewKey(attempt);
      const previous = latestWorkflowReviews.get(key);
      if (!previous || Number(attempt.attempt_number) > Number(previous.attempt_number)) latestWorkflowReviews.set(key, attempt);
    }
    let actionAttemptsQuery = server.from('learning_attempts').select('id,user_id,course_id,assignment_id,action_run_id,attempt_number,submitted_at,response').not('action_run_id', 'is', null).is('withdrawn_at', null).order('id');
    if (courseId) actionAttemptsQuery = actionAttemptsQuery.eq('course_id', courseId);
    const actionAttempts = await allRows(actionAttemptsQuery, 'Action Assignment review attempts');
    const actionResults = actionAttempts.length ? await allRows(server.from('performance_results').select('attempt_id,outcome,version,evaluated_at').in('attempt_id', actionAttempts.map(row => row.id)).order('id'), 'Action review results') : [];
    const currentActionResults = actionAttempts.flatMap(attempt => {
      const result = actionResults.filter(row => row.attempt_id === attempt.id).sort((a, b) => Number(b.version) - Number(a.version))[0];
      return result && result.outcome !== 'failed' ? [{ attempt, result }] : [];
    });
    const learnerIds = [...new Set([...states.map((state) => text(state, "user_id")), ...actionAttempts.map(attempt => String(attempt.user_id))])];
    const profilesResult = learnerIds.length ? await server.from("profiles").select("id,display_name").in("id", learnerIds) : { data: [], error: null };
    const profiles = dataOrThrow(profilesResult.data as Row[] | null, profilesResult.error, "Assignment learner profiles lookup");
    const displayNameById = new Map(profiles.map((profile) => [text(profile, "id"), text(profile, "display_name")]));
    json(response, 200, { submissions: [...states.map((state) => {
      const attempt = latestWorkflowReviews.get(reviewKey(state));
      const matching = attempt && attempt.submitted_at === state.submitted_at;
      return {
        learnerUserId: text(state, "user_id"), learnerName: displayNameById.get(text(state, "user_id")) || "Learner",
        courseId: text(state, "course_id"), assignmentId: text(state, "assignment_id"), status: text(state, "status"),
        submittedAt: state.submitted_at == null ? undefined : text(state, "submitted_at"), acceptedAt: state.accepted_at == null ? undefined : text(state, "accepted_at"),
        ...(matching ? { attemptId: String(attempt.id), attemptNumber: Number(attempt.attempt_number), response: reviewResponse(attempt.response) } : {}),
      };
    }), ...currentActionResults.map(({ attempt, result }) => ({
      learnerUserId: String(attempt.user_id), learnerName: displayNameById.get(String(attempt.user_id)) || 'Learner',
      courseId: String(attempt.course_id), assignmentId: String(attempt.assignment_id), status: result.outcome === 'passed' ? 'accepted' : 'submitted',
      submittedAt: String(attempt.submitted_at), acceptedAt: result.outcome === 'passed' ? String(result.evaluated_at) : undefined,
      attemptId: String(attempt.id), actionRunId: String(attempt.action_run_id), attemptNumber: Number(attempt.attempt_number), response: reviewResponse(attempt.response),
    }))] });
    return;
  }
  if (request.method !== "POST") return methodNotAllowed(response, ["GET", "POST"]);
  const body = request.body as { action?: "start-material" | "start-assignment" | "submit-assignment" | "accept-assignment" | "evaluate-assignment" | "handoff-assignment-evaluation" | "withdraw-attempt"; nodeId?: string; courseId?: string; materialId?: string; assignmentId?: string; learnerUserId?: string; idempotencyKey?: string; response?: unknown; actionRunId?: string; conversation?: boolean; attemptId?: string; repeatAttemptId?: string; evaluator?: unknown; assistantSessionId?: string; source?: "panel" | "assistant" };
  if (!body.action) throw new ApiError(400, "invalid_learning_action", "An action is required");
  if (!["start-material","start-assignment","submit-assignment","accept-assignment","evaluate-assignment","handoff-assignment-evaluation","withdraw-attempt"].includes(body.action)) throw new ApiError(400,"invalid_learning_action","Unsupported learning action");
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
    await requirePublishedCourse(client, body.courseId);
    const attemptResult = await client.from("learning_attempts").select("id,course_id,assignment_id,action_run_id").eq("id", body.attemptId).eq("user_id", user.id).eq("course_id", body.courseId).eq("assignment_id", body.assignmentId).maybeSingle();
    const attempt = dataOrThrow(attemptResult.data as Row | null, attemptResult.error, "Withdrawal Attempt ownership");
    if (!attempt) throw new ApiError(404, "attempt_not_found", "This Attempt does not belong to the authenticated learner");
    const withdrawal = await createServerSupabase().rpc("withdraw_learning_attempt", { p_user_id: user.id, p_attempt_id: body.attemptId, p_source: body.source });
    const rows = dataOrThrow(withdrawal.data as Row[] | null, withdrawal.error, "Assignment Attempt withdrawal");
    const row = rows[0];
    json(response, 200, { withdrawn: true, attemptId: body.attemptId, alreadyWithdrawn: Boolean(row?.already_withdrawn), restoredStatus: row?.restored_status ?? null }); return;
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
    if (!body.learnerUserId) throw new ApiError(400, "invalid_learning_action", "learnerUserId is required");
    const server = await requireTeacher(user.id);
    const stateResult = await server.from("user_assignment_states").select("status,started_at,submitted_at").eq("user_id", body.learnerUserId).eq("course_id", body.courseId).eq("assignment_id", body.assignmentId).maybeSingle();
    const state = dataOrThrow(stateResult.data as Row | null, stateResult.error, "Assignment submission lookup");
    if (!body.attemptId && (!state || text(state, "status") !== "submitted")) throw new ApiError(409, "assignment_not_submitted", "Only a submitted Assignment can be accepted");
    const reviewResult = await server.rpc("record_manual_assignment_review", { p_learner_user_id: body.learnerUserId, p_course_id: body.courseId, p_assignment_id: body.assignmentId, p_reviewer_user_id: user.id, ...(body.attemptId ? { p_attempt_id: body.attemptId } : {}) });
    dataOrThrow(reviewResult.data, reviewResult.error, "Manual Assignment acceptance");
    // Manual review updates the Assignment/Result state; it never writes a
    // conversation operation message (batch 1).
    json(response, 200, { status: "accepted", accepted: true }); return;
  }
  const assignmentResult = await client.from("course_assignments").select("*").eq("course_id", body.courseId).eq("id", body.assignmentId).maybeSingle();
  const assignment = dataOrThrow(assignmentResult.data as Row | null, assignmentResult.error, "Assignment lookup");
  if (!assignment) throw new ApiError(404, "assignment_not_found", "Assignment is unavailable");
  await requirePublishedCourse(client, body.courseId);
  // Recover an acknowledged submission before checking today's mutable execution conditions.
  if (body.action === 'submit-assignment' && body.idempotencyKey) {
    const savedResult = await client.from('learning_attempts').select('id,response,action_run_id,withdrawn_at').eq('user_id', user.id).eq('course_id', body.courseId).eq('assignment_id', body.assignmentId).eq('idempotency_key', body.idempotencyKey).maybeSingle();
    const saved = dataOrThrow(savedResult.data, savedResult.error, 'Saved Action submission');
    if (saved) {
      if (saved.withdrawn_at != null) throw new ApiError(409, 'attempt_withdrawn', 'This Attempt was withdrawn; submit again as a new Attempt.');
      const replay = parseAssignmentResponse(body.response);
      if (!replay || (saved.action_run_id??null) !== (body.actionRunId??null) || !isDeepStrictEqual(parseAssignmentResponse(saved.response), replay)) throw new ApiError(409, 'assignment_idempotency_conflict', 'This idempotency key belongs to a different execution or response');
      const result = await client.from('performance_results').select('id,outcome,feedback').eq('attempt_id', saved.id).order('version', { ascending: false }).limit(1).single();
      const persisted = dataOrThrow(result.data, result.error, 'Saved Action result');
      json(response, 200, { status: persisted.outcome === 'passed' ? 'accepted' : persisted.outcome === 'failed' ? 'needs_revision' : 'submitted', accepted: persisted.outcome === 'passed', attemptId: saved.id, resultId: persisted.id, outcome: persisted.outcome, duplicate: true, feedback: persisted.feedback, ...(saved.response?.kind === "workflow" ? { response: saved.response } : {}) }); return;
    }
  }
  if (!isArtifactPracticeExecutor(assignment) && (assignment.experience as {type?:string}|null)?.type !== 'workflow' && assignment.mode !== 'workflow') throw new ApiError(422, 'practice_executor_unavailable', '理解检查不属于成果实践，请使用小练习。');
  const actionRun = body.actionRunId ? await requireAssignmentActionRun(client, user.id, body.courseId, body.assignmentId, body.actionRunId) : null;
  let repeatAssignment=false;
  if(body.action==='start-assignment' && body.repeatAttemptId && !actionRun) {
    const latest=await client.from('learning_attempts').select('id,action_run_id').eq('user_id',user.id).eq('course_id',body.courseId).eq('assignment_id',body.assignmentId).order('attempt_number',{ascending:false}).limit(1).maybeSingle();
    const previousAttempt=dataOrThrow(latest.data,latest.error,'Repeated Assignment');
    repeatAssignment=previousAttempt?.id===body.repeatAttemptId && !previousAttempt.action_run_id;
    if(!repeatAssignment) throw new ApiError(409,'repeat_attempt_conflict','This attempt is no longer the latest standalone practice. Read its saved result.');
  }
  const { previous, eligibility } = await readAssignmentEligibility(client, user.id, body.courseId, body.assignmentId, actionRun ? {
    targetId: actionRun.execution_snapshot.targetId,
    reachableNodeIds:actionRun.executionReachableNodeIds,
    status: actionRun.status === 'in_progress' ? 'started' : actionRun.status === 'completed' ? 'completed' : 'not_started',
  } : undefined, repeatAssignment ? 'started' : undefined);
  if (body.action === 'start-assignment' && actionRun?.status === 'completed') { json(response, 200, { status: 'completed' }); return; }
  if (eligibility.reason) throw new ApiError(403, "assignment_prerequisite_required", eligibility.reason);
  const now = new Date().toISOString();
  if (body.action === "start-assignment") {
    if (!eligibility.canStart) throw new ApiError(409, "assignment_state_conflict", "This Assignment is submitted or complete; view its saved result instead");
    await activateCourse(client, user.id, body.courseId);
    if (actionRun) {
      const server = createServerSupabase();
      const started = await server.rpc('transition_route_action_v3', { p_user_id: user.id, p_run_id: actionRun.id, p_operation: 'start',p_expected_version_id:(await readActiveVersion(client,user.id,body.courseId))?.id??null });
      dataOrThrow(started.data, started.error, 'Start Assignment Action');
      const raised = await server.rpc('start_assignment_learning_state', { p_user_id: user.id, p_course_id: body.courseId, p_assignment_id: body.assignmentId });
      dataOrThrow(raised.data, raised.error, 'Start Assignment Knowledge state');
      json(response, 200, { status: 'started' }); return;
    }
    if (repeatAssignment || !previous || ["not_started", "needs_revision"].includes(text(previous, "status"))) {
      const write = await createServerSupabase().from("user_assignment_states").upsert({ user_id: user.id, course_id: body.courseId, assignment_id: body.assignmentId, status: "started", progress: 1, started_at: previous?.started_at ?? now, updated_at: now });
      dataOrThrow(write.data, write.error, "Assignment start");
    }
    const raised = await createServerSupabase().rpc('start_assignment_learning_state', { p_user_id: user.id, p_course_id: body.courseId, p_assignment_id: body.assignmentId });
    dataOrThrow(raised.data, raised.error, 'Start Assignment Knowledge state');

    json(response, 200, { status: "started" }); return;
  }
  const submission = parseAssignmentResponse(body.response);
  if (!submission || !body.idempotencyKey) throw new ApiError(400, "invalid_assignment_response", "A valid response and idempotency key are required");
  const workflowAssignment = assignment.mode === "workflow" || (assignment.experience as Row | null)?.type === "workflow";
  if (workflowAssignment !== (submission.kind === "workflow")) throw new ApiError(422, "assignment_response_kind_mismatch", "提交类型与本次动手任务不符。");
  // A retry of a saved attempt remains idempotent, even after its state became submitted/accepted.
  // The existing RPC checks response equality and does not create another attempt for that key.
  if (!eligibility.canSubmit) {
    const retryResult = await client.from("learning_attempts").select("id").eq("user_id", user.id).eq("course_id", body.courseId).eq("assignment_id", body.assignmentId).eq("idempotency_key", body.idempotencyKey).maybeSingle();
    const retry = dataOrThrow(retryResult.data as Row | null, retryResult.error, "Assignment retry lookup");
    if (!retry) throw new ApiError(409, "assignment_not_started", "Start an eligible Assignment before submitting; submitted or completed work cannot be resubmitted");
  }
  if (submission.kind !== 'workflow') {
    const ids = submission.attachmentSourceIds ?? [];
    if (submission.kind==='code' && !submission.code?.trim() && !ids.length) throw new ApiError(400, 'file_content_required', '请提交实际代码或已上传的文件。');
    if (ids.length) {
      const sources = await client.from('user_evidence_sources').select('id,source_sha256').in('id', ids).eq('user_id',user.id).eq('parse_status','ready').is('archived_at',null);
      const rows = dataOrThrow(sources.data,sources.error,'Practice attachment ownership');
      if (rows.length !== ids.length || rows.some(source => !source.source_sha256)) throw new ApiError(404,'practice_attachment_unavailable','请选择本人已解析且未归档的文件。');
    }
  }
  const evaluator: "teacher" | "ai" = body.evaluator === "ai" ? "ai" : "teacher";
  if (evaluator === "ai") {
    if (workflowAssignment) throw new ApiError(422, "ai_evaluation_unsupported_submission", "工作流提交需要老师验收，不能使用 AI 评估者。");
    const criteria = Array.isArray(assignment.acceptance_criteria)
      ? assignment.acceptance_criteria.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
      : [];
    if (!criteria.length) throw new ApiError(422, "ai_evaluation_criteria_unavailable", "这个实践没有可用的验收标准，请改交老师验收。");
  }
  const ruleEvaluation = evaluateAssignmentResponse(assignment, submission);
  const evaluation = evaluator === "ai" && ruleEvaluation.outcome === "pending"
    ? { outcome: "pending" as const, score: undefined, evaluatorKind: "ai" as const, feedback: { code: "ai_evaluation_pending", message: "提交已保存，AI 评估者正在逐条核对。", requestedEvaluator: "ai", evaluator: "ai" } }
    : ruleEvaluation;
  const server = createServerSupabase();
  const persistedSubmission = submission.kind === "workflow" ? {
    ...submission,
    workflowSnapshot: await freezeAssignmentWorkflow(server, user.id, body.courseId, body.assignmentId, text(assignment, "workflow_template_id"), submission.runId),
  } : submission;
  const recorded = await server.rpc(actionRun ? 'record_conversation_action_assignment_attempt' : 'record_conversation_assignment_attempt', {
    ...(actionRun ? { p_user_id: user.id, p_run_id: actionRun.id } : { p_learner_user_id: user.id, p_course_id: body.courseId, p_assignment_id: body.assignmentId }), p_idempotency_key: body.idempotencyKey,
    p_response: {...persistedSubmission,submissionMode:"conversation"}, p_outcome: evaluation.outcome, p_score: evaluation.score ?? null,
    p_feedback: evaluation.feedback, p_evaluator_kind: evaluation.evaluatorKind
  });
  if (recorded.error?.code === "23505") throw new ApiError(409, "assignment_idempotency_conflict", "This idempotency key was already used with a different response");
  if (actionRun && ['23514', 'PT409'].includes(recorded.error?.code ?? '')) throw new ApiError(409, 'assignment_action_changed', '行动条件或本次提交状态已变化，请刷新执行记录。');
  const result = dataOrThrow(recorded.data as Row[] | null, recorded.error, "Assignment Attempt and PerformanceResult write")[0];
  if (!result) throw new Error("Assignment result write returned no result");
  // Submissions update the real Assignment/Attempt state only. The next
  // Assistant turn reads that state from server-validated context; it never
  // receives a template operation message.
  const persistedResult = await server.from("performance_results").select("outcome,feedback,evaluator_kind").eq("id", text(result,"result_id")).single();
  const persisted = dataOrThrow(persistedResult.data as Row | null, persistedResult.error, "Persisted PerformanceResult lookup");
  const outcome = text(persisted,"outcome");
  json(response, 200, { status: outcome === "passed" ? "accepted" : outcome === "failed" ? "needs_revision" : "submitted", accepted: outcome === "passed", attemptId: text(result, "attempt_id"), resultId: text(result, "result_id"), outcome, evaluatorKind: text(persisted,"evaluator_kind"), duplicate: Boolean(result.duplicate), feedback: persisted.feedback, ...(persistedSubmission.kind === "workflow" ? { response: persistedSubmission } : {}) });
});
