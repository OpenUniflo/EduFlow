import { releaseHeaders } from "../api/_lib/http.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import learningHandler from "../api/_handlers/learning";
import navigationHandler from "../api/_handlers/navigation";
import microHandler from "../api/_handlers/micro";
import { assertLocalSupabaseUrl } from "./local-supabase";

type Handler = (request: VercelRequest, response: VercelResponse) => Promise<void> | void;
const required = (name: string) => { const value = process.env[name]; if (!value) throw new Error(`${name} is required`); return value; };
async function invoke(handler: Handler, method: string, token: string, body?: unknown, query: Record<string, string> = {}, expectedStatus = 200) {
  let status = 200; let responseBody: any;
  const response = { status(code: number) { status = code; return response; }, json(value: unknown) { responseBody = value; return response; }, setHeader() { return response; } } as unknown as VercelResponse;
  await handler({ method, headers: { ...releaseHeaders(), authorization: `Bearer ${token}` }, body, query } as unknown as VercelRequest, response);
  assert.equal(status, expectedStatus, JSON.stringify(responseBody));
  return responseBody;
}

const supabaseUrl = assertLocalSupabaseUrl(required("SUPABASE_URL"));
const server = createClient(supabaseUrl, required("SUPABASE_SECRET_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
const browser = createClient(supabaseUrl, required("VITE_SUPABASE_PUBLISHABLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
const suffix = randomUUID(); const email = `learning-loop-${suffix}@eduflow.local`; const password = `Loop-${suffix}-Aa1!`; let userId = "";
try {
  const created = await server.auth.admin.createUser({ email, password, email_confirm: true }); assert.ifError(created.error); userId = created.data.user!.id;
  const signedIn = await browser.auth.signInWithPassword({ email, password }); assert.ifError(signedIn.error); const token = signedIn.data.session!.access_token;
  const courseId = "ai-agents-in-depth"; const assignmentId = "book-v1-node-r10";
  const bypass = { p_learner_user_id: userId, p_course_id: courseId, p_assignment_id: assignmentId, p_idempotency_key: `bypass-${suffix}`, p_response: { kind: "trace", selectedStepId: "skip-observation" }, p_outcome: "passed", p_score: 1, p_feedback: {}, p_evaluator_kind: "rule" };
  const directWrite = await browser.rpc("record_assignment_attempt", bypass);
  assert.ok(directWrite.error, "authenticated clients must not call the result-writing RPC directly");
  const visible = await browser.from("courses").select("revision").eq("id", courseId).single();
  assert.ifError(visible.error);
  const currentWrite = await browser.rpc("record_conversation_assignment_attempt", {
    ...bypass, p_revision: visible.data!.revision,
    p_response: { ...bypass.p_response, submissionMode: "conversation" },
  });
  assert.ok(currentWrite.error, "authenticated clients must not call the current result-writing RPC directly");
  const microComplete=await invoke(microHandler,"POST",token,{action:"complete-step",pathId:"aiad-rt01-agent-loop",unitId:"aiad-rt01-agent-loop-unit",stepId:"aiad-rt01-trace",submission:"skip"});
  assert.equal(microComplete.correct,true);
  const membership=await server.from("user_course_states").select("is_active").eq("user_id",userId).eq("course_id",courseId).single();assert.ifError(membership.error);assert.equal(membership.data?.is_active,true,"direct Course Micro completion must activate membership");
  // Direct URL/API must not create any Assignment or Knowledge state before readiness.
  const snapshot = async () => {
    const tables = ["user_knowledge_states","user_course_states","user_assignment_states","learning_attempts","performance_results","knowledge_evidence","learning_events"];
    return Promise.all(tables.map(async table => { const result=await server.from(table).select("*").eq("user_id",userId);assert.ifError(result.error);return result.data; }));
  };
  const beforeBlocked = await snapshot();
  await invoke(learningHandler,"POST",token,{action:"start-assignment",courseId,assignmentId},{},403);
  await invoke(learningHandler,"POST",token,{action:"submit-assignment",courseId,assignmentId,idempotencyKey:`blocked-${suffix}`,response:{kind:"trace",selectedStepId:"skip-observation"}},{},403);
  assert.deepEqual(await snapshot(),beforeBlocked,"illegal requests must not mutate learner data");
  // This local-only integration fixture supplies actual coverage/dependency identities.
  const coverage=await server.from("assignment_coverages").select("node_id").eq("course_id",courseId).eq("assignment_id",assignmentId);assert.ifError(coverage.error);
  const readyKnowledge=await server.from("user_knowledge_states").upsert(coverage.data!.map(item=>({user_id:userId,node_id:item.node_id,status:"learned"})));assert.ifError(readyKnowledge.error);
  const dependencies=await server.from("assignment_dependencies").select("source_assignment_id").eq("course_id",courseId).eq("target_assignment_id",assignmentId).eq("strength","hard");assert.ifError(dependencies.error);
  if(dependencies.data!.length){
    const beforeDependency=await snapshot();await invoke(learningHandler,"POST",token,{action:"start-assignment",courseId,assignmentId},{},403);assert.deepEqual(await snapshot(),beforeDependency);
    const reported = await browser.from("user_assignment_states").upsert(dependencies.data!.map(item=>({user_id:userId,course_id:courseId,assignment_id:item.source_assignment_id,status:"completed",progress:100})));assert.ok(reported.error,"Legacy completed reports are not canonical acceptance");
    await invoke(learningHandler,"POST",token,{action:"start-assignment",courseId,assignmentId},{},403);
    const readyDependencies=await server.from("user_assignment_states").upsert(dependencies.data!.map(item=>({user_id:userId,course_id:courseId,assignment_id:item.source_assignment_id,status:"accepted",progress:100})));assert.ifError(readyDependencies.error);
  }
  const beforeDirectSubmit=await snapshot();
  await invoke(learningHandler,"POST",token,{action:"submit-assignment",courseId,assignmentId,idempotencyKey:`unstarted-${suffix}`,response:{kind:"trace",selectedStepId:"skip-observation"}},{},409);
  assert.deepEqual(await snapshot(),beforeDirectSubmit);
  await invoke(learningHandler, "POST", token, { action: "start-assignment", courseId, assignmentId });
  const key = `attempt-${suffix}`;
  const failed = await invoke(learningHandler, "POST", token, { action: "submit-assignment", courseId, assignmentId, idempotencyKey: key, response: { kind: "trace", selectedStepId: "verify" } });
  assert.equal(failed.outcome, "failed"); assert.equal(failed.status, "needs_revision"); assert.equal(failed.duplicate, false);
  const duplicate = await invoke(learningHandler, "POST", token, { action: "submit-assignment", courseId, assignmentId, idempotencyKey: key, response: { kind: "trace", selectedStepId: "verify" } });
  assert.equal(duplicate.attemptId, failed.attemptId); assert.equal(duplicate.resultId, failed.resultId); assert.equal(duplicate.outcome, "failed"); assert.equal(duplicate.duplicate, true);
  await invoke(learningHandler, "POST", token, { action: "submit-assignment", courseId, assignmentId, idempotencyKey: key, response: { kind: "trace", selectedStepId: "skip-observation" } }, {}, 409);
  const remediation = await invoke(navigationHandler, "GET", token, undefined, { courseId });
  // course-rule-v6 keeps Practice optional; failed Attempts must not replace teaching continuation.
  assert.equal(remediation.policyVersion, "course-rule-v6");
  assert.equal(remediation.nextAction.kind, "next");
  assert.equal(remediation.nextAction.resourceKind, "micro");
  assert.equal(remediation.nextAction.reasonCode, "begin_required_micro");
  assert.equal(remediation.nextAction.nodeId, "A02", "historical later learning must not preempt cold route frontier");
  const sameDecision = await invoke(navigationHandler, "GET", token, undefined, { courseId });
  assert.equal(sameDecision.decisionId, remediation.decisionId, "identical state must reuse its persisted NavigationDecision");
  const passed = await invoke(learningHandler, "POST", token, { action: "submit-assignment", courseId, assignmentId, idempotencyKey: `retry-${suffix}`, response: { kind: "trace", selectedStepId: "skip-observation" } });
  assert.equal(passed.outcome, "passed"); assert.equal(passed.status, "accepted");
  const beforeAcceptedRestart=await snapshot();
  await invoke(learningHandler,"POST",token,{action:"start-assignment",courseId,assignmentId},{},409);
  await invoke(learningHandler,"POST",token,{action:"submit-assignment",courseId,assignmentId,idempotencyKey:`accepted-new-${suffix}`,response:{kind:"trace",selectedStepId:"skip-observation"}},{},409);
  assert.deepEqual(await snapshot(),beforeAcceptedRestart);
  const passedRetry=await invoke(learningHandler,"POST",token,{action:"submit-assignment",courseId,assignmentId,idempotencyKey:`retry-${suffix}`,response:{kind:"trace",selectedStepId:"skip-observation"}});
  assert.equal(passedRetry.duplicate,true);assert.deepEqual(await snapshot(),beforeAcceptedRestart);
  const afterPass = await invoke(navigationHandler, "GET", token, undefined, { courseId });
  assert.notEqual(afterPass.decisionId, remediation.decisionId); assert.notEqual(afterPass.nextAction.kind, "remediation");
  assert.deepEqual(afterPass.nextAction, remediation.nextAction, "Assignment acceptance must not replace the incomplete teaching route");
  const attempts = await server.from("learning_attempts").select("id,attempt_number,response").eq("user_id", userId).eq("course_id", courseId).eq("assignment_id", assignmentId).order("attempt_number"); assert.ifError(attempts.error);
  const results = await server.from("performance_results").select("id,outcome").eq("user_id", userId).eq("course_id", courseId).eq("assignment_id", assignmentId).order("evaluated_at"); assert.ifError(results.error);
  assert.deepEqual(attempts.data?.map((row) => row.attempt_number), [1, 2]); assert.deepEqual(results.data?.map((row) => row.outcome), ["failed", "passed"]);
  console.log(JSON.stringify({ status: "PASS", failedAttempt: failed.attemptId, retryAttempt: passed.attemptId, remediationDecision: remediation.decisionId, afterPassDecision: afterPass.decisionId }, null, 2));
} finally {
  if (userId) { const removed = await server.auth.admin.deleteUser(userId); assert.ifError(removed.error); }
}
