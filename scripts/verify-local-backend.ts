import { releaseHeaders } from "../api/_lib/http.js";
import { createHash, randomUUID } from "node:crypto";
import { validWorkCriteria } from "../src/shared/learning/reviewDecision";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import healthHandler from "../api/_handlers/health";
import knowledgeHandler from "../api/knowledge";
import coursesHandler from "../api/_handlers/courses";
import courseAuthoringHandler from "../api/_handlers/course-authoring";
import progressHandler from "../api/_handlers/progress";
import microHandler from "../api/_handlers/micro";
import learningHandler from "../api/_handlers/learning";
import workflowsHandler from "../api/workflows";
import materialsHandler from "../api/materials";
import domainsHandler from "../api/domains";
import assistantHandler from "../api/assistant";
import { assertLocalSupabaseUrl } from "./local-supabase";
import { loadContentExpectations } from "./content-snapshot-expectations";

type Handler = (request: VercelRequest, response: VercelResponse) => Promise<void> | void;
type Invocation = { status: number; body: any; headers: Record<string, string | string[]> };

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function invoke(handler: Handler, method: string, token?: string, body?: unknown, query: Record<string, string> = {}): Promise<Invocation> {
  let status = 200;
  let responseBody: unknown;
  const headers: Record<string, string | string[]> = {};
  const response = {
    status(code: number) { status = code; return response; },
    json(value: unknown) { responseBody = value; return response; },
    setHeader(name: string, value: string | string[]) { headers[name] = value; return response; }
  } as unknown as VercelResponse;
  const request = {
    method,
    headers: { ...releaseHeaders(), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body,
    query
  } as unknown as VercelRequest;
  await handler(request, response);
  return { status, body: responseBody, headers };
}

function assertStatus(result: Invocation, expected: number, operation: string) {
  assert.equal(result.status, expected, `${operation}: expected ${expected}, received ${result.status} (${JSON.stringify(result.body)})`);
}

const supabaseUrl = assertLocalSupabaseUrl(required("SUPABASE_URL"));
const content = loadContentExpectations();
const secretKey = required("SUPABASE_SECRET_KEY");
const publishableKey = required("VITE_SUPABASE_PUBLISHABLE_KEY");
const server = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const password = `Local-${suffix}-Aa1!`;
const emails = [`backend-a-${suffix}@eduflow.local`, `backend-b-${suffix}@eduflow.local`];
const createdUserIds: string[] = [];
let uploadedPath: string | undefined;
let uploadedCourseId: string | undefined;
let authoredCourse: {id:string;owner:string} | undefined;
const uploadedMaterialId = `local-backend-${suffix}`;

try {
  const users = [];
  for (const [index, email] of emails.entries()) {
    const created = await server.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: `Local Verifier ${index + 1}` } });
    assert.ifError(created.error);
    assert.ok(created.data.user);
    createdUserIds.push(created.data.user.id);
    const client = createClient(supabaseUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const signedIn = await client.auth.signInWithPassword({ email, password });
    assert.ifError(signedIn.error);
    assert.ok(signedIn.data.session);
    users.push({ client, token: signedIn.data.session.access_token, user: signedIn.data.user });
  }
  const [adminUser, ordinaryUser] = users;

  assertStatus(await invoke(healthHandler, "GET"), 200, "health");
  const publicKnowledge = await invoke(knowledgeHandler, "GET");
  assertStatus(publicKnowledge, 200, "anonymous public Knowledge read");
  assert.ok(publicKnowledge.body.graph.nodes.length > 0);
  assert.ok(publicKnowledge.body.graph.nodes.every((node: any) => node.scope === "global" && node.status === "active"));
  assert.equal(publicKnowledge.body.profile, null);
  assert.deepEqual(publicKnowledge.body.governance.candidates, []);
  assert.deepEqual(publicKnowledge.body.governance.proposals, []);
  const publicCourses = await invoke(coursesHandler, "GET");
  assertStatus(publicCourses, 200, "anonymous Published Course read");
  assert.ok(publicCourses.body.courses.length > 0);
  assert.ok(publicCourses.body.courses.every((item: any) => item.course.lifecycle === "published"));
  const publicMicro = await invoke(microHandler, "GET");
  assertStatus(publicMicro, 200, "anonymous published Micro read");
  assert.ok(publicMicro.body.paths.length > 0);
  assert.deepEqual(publicMicro.body.pathProgress, []);
  assertStatus(await invoke(progressHandler, "GET"), 401, "anonymous progress denial");
  assertStatus(await invoke(learningHandler, "GET"), 401, "anonymous learner state denial");
  assertStatus(await invoke(courseAuthoringHandler, "GET", undefined, undefined, { courseId: content.otherCourseId }), 401, "anonymous authoring denial");
  assertStatus(await invoke(assistantHandler, "GET"), 401, "anonymous Assistant denial");
  const knowledge = await invoke(knowledgeHandler, "GET", adminUser.token);
  assertStatus(knowledge, 200, "knowledge read");
  assert.ok(knowledge.body.graph.nodes.length >= publicKnowledge.body.graph.nodes.length);
  assert.ok(knowledge.body.graph.edges.length >= publicKnowledge.body.graph.edges.length);
  assert.ok(knowledge.body.governance.domains.length > 0);

  const capabilityUpdate = await server.from("profiles").update({ capabilities: ["global-domain-admin"] }).eq("id", adminUser.user.id);
  assert.ifError(capabilityUpdate.error);

  const courses = await invoke(coursesHandler, "GET", adminUser.token);
  assertStatus(courses, 200, "course read");
  const missingCourseIds = content.courseIds.filter((courseId) => !courses.body.courses.some((item: any) => item.course.id === courseId));
  assert.deepEqual(missingCourseIds, [], "all imported content snapshot Courses must be visible");
  const golden = courses.body.courses.find((item: any) => item.course.id === content.verificationCourseId);
  assert.ok(golden, "Golden Course must be available through the API");
  assert.equal(golden.chapters.length, content.goldenChapterCount);
  assert.equal(golden.assignments.length, content.goldenAssignmentIds.length);
  const goldenDefinitionFingerprint = createHash("sha256").update(JSON.stringify(golden)).digest("hex");
  assert.deepEqual(
    new Set(golden.assignments.map((item: any) => item.experience?.type ?? "artifact")),
    new Set(content.goldenAssignmentTypes)
  );
  assert.deepEqual(golden.assignments.map((item: any) => item.id).sort(), content.goldenAssignmentIds);
  const importedAssignments = courses.body.courses
    .filter((item: any) => content.courseIds.includes(item.course.id))
    .flatMap((item: any) => item.assignments);
  const importedAssignmentIds = importedAssignments.map((item: any) => `${item.courseId}:${item.id}`);
  assert.equal(new Set(importedAssignmentIds).size, importedAssignmentIds.length, "imported Assignment identities must be unique");
  assert.ok(importedAssignments.every((item: any) => Boolean(item.mode && item.expectedOutput)), "every imported Practice must carry a submission contract");
  assertStatus(await invoke(coursesHandler, "GET", adminUser.token, undefined, { id: "missing-course" }), 404, "unknown course denial");
  const pdfMaterial = courses.body.courses.flatMap((item: any) => item.materials).find((item: any) => item.source?.kind === "pdf");
  assert.ok(pdfMaterial);
  assert.equal(pdfMaterial.source.url, undefined, "managed Course Runtime must not contain a temporary signed URL");
  const source = await invoke(materialsHandler, "GET", adminUser.token, undefined, { courseId: pdfMaterial.courseId, materialId: pdfMaterial.id });
  assertStatus(source, 200, "just-in-time PDF source resolution");
  assert.match(String(source.headers["Cache-Control"]), /no-store/);
  const pdfResponse = await fetch(source.body.sourceUrl);
  assert.equal(pdfResponse.status, 200);
  const pdfBytes = Buffer.from(await pdfResponse.arrayBuffer());
  assert.equal(pdfBytes.subarray(0, 5).toString(), "%PDF-");
  const pdfPageCount = Number(pdfMaterial.source.pageCount);

  // LLM language understanding proposes candidates; product logic revalidates
  // them and persists every Search/Brief result in the owning timeline.
  const goalText = "我想做一个能看我自己的资料，然后根据资料回答问题的东西。";
  const assistantContext = { workspace: "explore", experienceMode: "learn" };
  let goalPlan = await invoke(assistantHandler, "POST", ordinaryUser.token, { action: "plan-goal", goalText, context: assistantContext });
  assertStatus(goalPlan, 200, "Assistant Goal planning");
  if (goalPlan.body.status === "needs_clarification") {
    goalPlan = await invoke(assistantHandler, "POST", ordinaryUser.token, { action: "plan-goal", sessionId: goalPlan.body.sessionId, clarificationMessageId: goalPlan.body.messageId, goalText: "明确目标：学习 RAG、Reranking 和 Citation，用它们检索私有资料并给出有依据的回答。", context: assistantContext });
    assertStatus(goalPlan, 200, "Assistant Goal clarification follow-up");
  }
  if (goalPlan.body.status === "needs_clarification") {
    goalPlan = await invoke(assistantHandler, "POST", ordinaryUser.token, { action: "plan-goal", sessionId: goalPlan.body.sessionId, clarificationMessageId: goalPlan.body.messageId, goalText: "是的，先只保留直接完成检索、重排和引用这三个核心成果的学习目标；准备步骤由系统作为必要基础处理。", context: assistantContext });
    assertStatus(goalPlan, 200, "Assistant Goal semantic-scope follow-up");
  }
  assert.ok(goalPlan.body.plan, `Goal Planner did not reach a plan: ${JSON.stringify(goalPlan.body)}`);
  assert.equal(goalPlan.body.plan.resolution.status, "ready");
  assert.ok(goalPlan.body.plan.resolution.targetKnowledge.length > 0);
  assert.ok(goalPlan.body.plan.resolution.targetKnowledge.every((item: any) => knowledge.body.graph.nodes.some((node: any) => node.id === item.id)), "Goal targets must be existing visible Knowledge IDs");
  assert.equal(goalPlan.body.plan.prerequisiteCycleDetected, false);
  const candidate = goalPlan.body.plan.matches[0];
  assert.ok(candidate, "Goal planning must expose at least one readable Course candidate");
  const personalBefore = await server.from("courses").select("id").eq("course_type", "personal");
  assert.ifError(personalBefore.error);
  const observedActivity = async (token: string, courseId: string) => {
    const response = await invoke(progressHandler, "GET", token);
    assertStatus(response, 200, "member activity read");
    const row = response.body.courseStates.find((state: {courseId: string}) => state.courseId === courseId);
    return row ? row.activityVersion : "none";
  };
  const existingSelection = await invoke(assistantHandler, "POST", ordinaryUser.token, { action: "use-existing-course", planningMessageId: goalPlan.body.messageId, courseId: candidate.courseId, activityVersion:await observedActivity(ordinaryUser.token,candidate.courseId), context: assistantContext });
  assertStatus(existingSelection, 200, "explicit existing Course selection");
  assert.equal(existingSelection.body.courseId, candidate.courseId, "existing Course identity must be reused regardless of advisory match level");
  const personalAfterExisting = await server.from("courses").select("id").eq("course_type", "personal");
  assert.equal(personalAfterExisting.data?.length, personalBefore.data?.length, "existing Course selection must not create a Personal Course");

  const refined = await invoke(assistantHandler, "POST", ordinaryUser.token, { action: "refine-goal", planningMessageId: goalPlan.body.messageId, refinement: "这些课程太理论了，我更想实际做东西。", context: assistantContext });
  assertStatus(refined, 200, "Assistant Goal refinement");
  assert.notEqual(refined.body.messageId, goalPlan.body.messageId, "refinement must append a new timeline result");
  const sourceBrief = await invoke(assistantHandler, "POST", ordinaryUser.token, { action: "prepare-course-brief", planningMessageId: goalPlan.body.messageId, sourceCourseId: candidate.courseId, requestedAdjustments: "保留能做项目的部分", referenceMaterialIntent: "none", context: assistantContext });
  assertStatus(sourceBrief, 201, "Course Creation Brief from existing Course");
  assert.equal(sourceBrief.body.brief.sourceCourseId, candidate.courseId);
  const personalBrief = await invoke(assistantHandler, "POST", ordinaryUser.token, { action: "prepare-course-brief", planningMessageId: refined.body.messageId, referenceMaterialIntent: "upload_in_creator", context: assistantContext });
  assertStatus(personalBrief, 201, "personalized route Course Creation Brief");
  assert.equal(personalBrief.body.brief.sourceCourseId, undefined);
  const personalAfterBriefs = await server.from("courses").select("id").eq("course_type", "personal");
  assert.equal(personalAfterBriefs.data?.length, personalBefore.data?.length, "Brief preparation must not create a Personal Course");
  const timelineRows = await server.from("assistant_messages").select("id,session_id,structured_content").eq("session_id", goalPlan.body.sessionId).not("structured_content", "is", null).order("created_at");
  assert.ifError(timelineRows.error);
  assert.deepEqual(timelineRows.data?.map((row: any) => row.structured_content.type), ["course_search", "course_search", "course_creation_brief", "course_creation_brief"]);
  assertStatus(await invoke(assistantHandler, "GET", ordinaryUser.token, undefined, { messageId: sourceBrief.body.messageId }), 200, "Brief owner reload");
  assertStatus(await invoke(assistantHandler, "GET", adminUser.token, undefined, { messageId: sourceBrief.body.messageId }), 404, "other-user Brief denial");

  const draftTargetIds = personalBrief.body.brief.targetKnowledge.map((item: any) => item.id);
  const draftPrerequisiteIds = refined.body.plan.prerequisiteKnowledge.map((item: any) => item.id).filter((id: string) => !draftTargetIds.includes(id));
  const draftKnowledgeIds = [...draftPrerequisiteIds, ...draftTargetIds];
  const draftCreatorBody = {
    creationBriefMessageId: personalBrief.body.messageId,
    requirements: { goal: personalBrief.body.brief.goal, learnerFoundation: "会一点 Python", timeConstraint: "两周", preferences: ["实践优先"] },
    scope: { targetKnowledgeIds: draftTargetIds, prerequisiteKnowledgeIds: draftPrerequisiteIds, optionalKnowledgeIds: [] },
    curriculum: { chapters: [{ id: "creator-route", title: "目标路线", knowledgeIds: draftKnowledgeIds }] },
    creatorMetadata: { desiredMaterialKnowledgeIds: [], desiredMicroKnowledgeIds: [], desiredAssignmentKnowledgeIds: draftTargetIds }
  };
  const knowledgeStateBeforeDraft = await server.from("user_knowledge_states").select("node_id").eq("user_id", ordinaryUser.user.id);
  assert.ifError(knowledgeStateBeforeDraft.error);
  const firstDraftSave = await invoke(coursesHandler, "POST", ordinaryUser.token, draftCreatorBody);
  assertStatus(firstDraftSave, 201, "first Personal Draft save");
  const secondDraftSave = await invoke(coursesHandler, "POST", ordinaryUser.token, draftCreatorBody);
  assertStatus(secondDraftSave, 201, "idempotent Personal Draft second save");
  const changedDraftSave = await invoke(coursesHandler, "POST", ordinaryUser.token, {
    ...draftCreatorBody,
    curriculum: { chapters: [{ id: "creator-route", title: "实践优先目标路线", knowledgeIds: draftKnowledgeIds }] }
  });
  assertStatus(changedDraftSave, 201, "Personal Draft structural resave");
  assert.equal(firstDraftSave.body.courseId, secondDraftSave.body.courseId);
  assert.equal(firstDraftSave.body.courseId, changedDraftSave.body.courseId);
  assertStatus(await invoke(coursesHandler, "GET", ordinaryUser.token, undefined, { id: firstDraftSave.body.courseId }), 200, "Personal Draft owner preview");
  assertStatus(await invoke(coursesHandler, "GET", adminUser.token, undefined, { id: firstDraftSave.body.courseId }), 404, "Personal Draft admin denial");
  const oneCoursePerBrief = await server.from("courses").select("id,lifecycle,creator_metadata").eq("creation_brief_message_id", personalBrief.body.messageId);
  assert.ifError(oneCoursePerBrief.error); assert.equal(oneCoursePerBrief.data?.length, 1); assert.deepEqual(oneCoursePerBrief.data?.[0].creator_metadata?.desiredAssignmentKnowledgeIds, draftTargetIds);
  const publishedDraft = await invoke(coursesHandler, "PATCH", ordinaryUser.token, { courseId: firstDraftSave.body.courseId, lifecycle: "published" });
  assertStatus(publishedDraft, 200, "Personal Draft explicit publish");
  const saveAfterPublish = await invoke(coursesHandler, "POST", ordinaryUser.token, draftCreatorBody);
  assertStatus(saveAfterPublish, 201, "published Brief idempotent reopen");
  assert.equal(saveAfterPublish.body.courseId, firstDraftSave.body.courseId); assert.equal(saveAfterPublish.body.lifecycle, "published");
  const membershipAfterPublish = await server.from("user_course_states").select("is_active,recent_lesson_id").eq("user_id", ordinaryUser.user.id).eq("course_id", firstDraftSave.body.courseId).single();
  assert.ifError(membershipAfterPublish.error); assert.equal(membershipAfterPublish.data.is_active, true); assert.equal(membershipAfterPublish.data.recent_lesson_id, null);
  const assignmentStateAfterPublish = await server.from("user_assignment_states").select("assignment_id").eq("user_id", ordinaryUser.user.id).eq("course_id", firstDraftSave.body.courseId);
  const materialStateAfterPublish = await server.from("user_material_states").select("material_id").eq("user_id", ordinaryUser.user.id).eq("course_id", firstDraftSave.body.courseId);
  assert.ifError(assignmentStateAfterPublish.error); assert.ifError(materialStateAfterPublish.error); assert.equal(assignmentStateAfterPublish.data?.length, 0); assert.equal(materialStateAfterPublish.data?.length, 0);
  const knowledgeStateAfterPublish = await server.from("user_knowledge_states").select("node_id").eq("user_id", ordinaryUser.user.id);
  assert.ifError(knowledgeStateAfterPublish.error); assert.equal(knowledgeStateAfterPublish.data?.length, knowledgeStateBeforeDraft.data?.length, "Course publish must not manufacture Knowledge progress");

  // Authoring drafts are server-owned, isolated from learners, versioned, and
  // only materialize canonical Course rows during Publish.
  const teacherRole = await server.from("profiles").update({ role: "teacher" }).eq("id", adminUser.user.id);
  assert.ifError(teacherRole.error);
  const manualCourse = await invoke(coursesHandler, "POST", adminUser.token, { title: `Manual ${suffix}`, description: "Created without AI" });
  assertStatus(manualCourse, 201, "manual course creation");
  const manualCourseId = manualCourse.body.courseId;
  assert.ok(typeof manualCourseId==="string" && manualCourseId && manualCourseId!==content.verificationCourseId);
  authoredCourse={id:manualCourseId,owner:adminUser.user.id};
  const teacherCourses = await invoke(coursesHandler, "GET", adminUser.token);
  assertStatus(teacherCourses, 200, "teacher reads draft course");
  const manualRuntime = teacherCourses.body.courses.find((item: any) => item.course.id === manualCourseId);
  assert.ok(manualRuntime && manualRuntime.course.lifecycle === "draft");
  assertStatus(await invoke(courseAuthoringHandler, "GET", ordinaryUser.token, undefined, { courseId: manualCourseId }), 403, "learner authoring draft denial");
  const draftState = { schemaVersion: 2, courseId: manualCourseId, addedLinks: [], removedLinks: [], generatedMaterials: [], addedChapters: [], chapterUpdates: {}, removedChapterIds: [], chapterOrder: [], addedKnowledgeNodeIds: [], addedKnowledgeCandidates: [], removedKnowledgeNodeIds: [], knowledgeChapterOverrides: {}, addedDependencies: [], removedDependencyIds: [], manualNodePositions: {} };
  const saveDraft = await invoke(courseAuthoringHandler, "PUT", adminUser.token, { state: draftState, previewRuntime: manualRuntime, expectedRevision: 0 }, { courseId: manualCourseId });
  assertStatus(saveDraft, 200, "teacher authoring draft save"); assert.equal(saveDraft.body.revision, 1);
  const reloadedDraft = await invoke(courseAuthoringHandler, "GET", adminUser.token, undefined, { courseId: manualCourseId });
  assertStatus(reloadedDraft, 200, "teacher authoring draft reload"); assert.equal(reloadedDraft.body.draft.revision, 1);
  assertStatus(await invoke(courseAuthoringHandler, "PUT", adminUser.token, { state: draftState, previewRuntime: manualRuntime, expectedRevision: 0 }, { courseId: manualCourseId }), 409, "authoring draft stale write denial");
  const learnerBeforePublish = await invoke(coursesHandler, "GET", ordinaryUser.token);
  assertStatus(learnerBeforePublish, 200, "learner course read before publish"); assert.ok(!learnerBeforePublish.body.courses.some((item: any) => item.course.id === manualCourseId));
  const published = await invoke(courseAuthoringHandler, "POST", adminUser.token, { expectedRevision: 1 }, { courseId: manualCourseId });
  assertStatus(published, 422, "incomplete authoring draft publish denial");
  const retainedDraft = await invoke(courseAuthoringHandler, "GET", adminUser.token, undefined, { courseId: manualCourseId });
  assertStatus(retainedDraft, 200, "rejected draft retained"); assert.equal(retainedDraft.body.draft.revision, 1);
  const learnerAfterPublish = await invoke(coursesHandler, "GET", ordinaryUser.token);
  assertStatus(learnerAfterPublish, 200, "learner course read after rejected publish"); assert.ok(!learnerAfterPublish.body.courses.some((item: any) => item.course.id === manualCourseId));

  const routeKnowledgeId = golden.curriculumCoverages[0].nodeId;
  const danglingPreview = { ...manualRuntime, curriculumCoverages: [{ id: `${manualCourseId}:coverage:dangling`, courseId: manualCourseId, lessonId: "another-course:lesson", nodeId: routeKnowledgeId, role: "introduce", order: 0 }] };
  const danglingSave = await invoke(courseAuthoringHandler, "PUT", adminUser.token, { state: draftState, previewRuntime: danglingPreview, expectedRevision: 1 }, { courseId: manualCourseId });
  assertStatus(danglingSave, 200, "dangling authoring preview save");
  assertStatus(await invoke(courseAuthoringHandler, "POST", adminUser.token, { expectedRevision: danglingSave.body.revision }, { courseId: manualCourseId }), 500, "dangling Course-owned reference publish denial");

  const routeOnlyPreview = { ...manualRuntime, curriculumCoverages: [{ id: `${manualCourseId}:coverage:1`, courseId: manualCourseId, lessonId: manualRuntime.lessons[0].id, nodeId: routeKnowledgeId, role: "introduce", order: 0 }] };
  const routeOnlySave = await invoke(courseAuthoringHandler, "PUT", adminUser.token, { state: draftState, previewRuntime: routeOnlyPreview, expectedRevision: danglingSave.body.revision }, { courseId: manualCourseId });
  assertStatus(routeOnlySave, 200, "route-only authoring preview save");
  const routeOnlyPublish = await invoke(courseAuthoringHandler, "POST", adminUser.token, { expectedRevision: routeOnlySave.body.revision }, { courseId: manualCourseId });
  assertStatus(routeOnlyPublish, 200, "valid route without targetOutcome publish");
  const publishedRouteOnly = await invoke(coursesHandler, "GET", ordinaryUser.token, undefined, { id: manualCourseId });
  assertStatus(publishedRouteOnly, 200, "learner reads route-only published Course");
  assert.equal(publishedRouteOnly.body.course.course.targetOutcome, undefined);

  // Exercise repeated Publish and learner-state preservation only on the
  // disposable Course created by this verifier. Canonical Golden definitions
  // remain a read-only regression oracle.
  const authoringCourseId = manualCourseId;
  const authoredKnowledgeId = routeKnowledgeId;
  const baselineMaterialId = `${authoringCourseId}:material:baseline`;
  const baselineSegmentId = `${baselineMaterialId}:segment:1`;
  const baselineAssignmentId = `${authoringCourseId}:assignment:baseline`;
  const baselinePathId = `${authoringCourseId}:micro:baseline`;
  const baselinePath = { id: baselinePathId, knowledgeId: authoredKnowledgeId, courseId: authoringCourseId, scope: "course", title: "Verifier baseline Micro", description: "Stable across a later Publish", mode: "learn", estimatedMinutes: 2, required: false, status: "published", units: [{ id: `${baselinePathId}:unit`, pathId: baselinePathId, title: "Baseline", position: 0, estimatedMinutes: 2, required: true, steps: [{ id: `${baselinePathId}:step`, kind: "explanation", title: "Baseline", body: "Stable baseline content." }] }] };
  const baselineMaterial = { id: baselineMaterialId, courseId: authoringCourseId, order: 0, title: "Verifier baseline Material", type: "document", segments: [{ id: baselineSegmentId, order: 0, title: "Baseline", content: "Stable baseline material." }] };
  const baselineAssignment = { id: baselineAssignmentId, courseId: authoringCourseId, order: 0, title: "Verifier baseline Assignment", description: "Stable across a later Publish", requirements: ["Provide evidence"], expectedOutput: "Evidence", acceptanceCriteria: ["Evidence is present"], mode: "instruction", estimatedMinutes: 2, experience: { type: "code", prompt: "Provide evidence" } };
  const baselineRuntime = {
    ...publishedRouteOnly.body.course,
    materials: [baselineMaterial],
    materialKnowledgeCoverages: [{ id: `${baselineMaterialId}:coverage`, materialId: baselineMaterialId, segmentId: baselineSegmentId, nodeId: authoredKnowledgeId, role: "introduce" }],
    assignments: [baselineAssignment],
    assignmentCoverages: [{ id: `${baselineAssignmentId}:coverage`, assignmentId: baselineAssignmentId, nodeId: authoredKnowledgeId, role: "assess", required: false }]
  };
  const baselineState = { ...draftState, courseId: authoringCourseId, microPathsEdited: true, microPaths: [baselinePath] };
  const baselineSave = await invoke(courseAuthoringHandler, "PUT", adminUser.token, { state: baselineState, previewRuntime: baselineRuntime, expectedRevision: 0 }, { courseId: authoringCourseId });
  assertStatus(baselineSave, 200, "temporary authoring baseline save");
  assertStatus(await invoke(courseAuthoringHandler, "POST", adminUser.token, { expectedRevision: baselineSave.body.revision }, { courseId: authoringCourseId }), 200, "temporary authoring baseline publish");
  // Exercise a persisted PDF source and real Assignment history across unchanged identities.
  const preservedPdfPath = `verify-preserved-${suffix}.pdf`;
  assert.ifError((await server.storage.from("course-materials").upload(preservedPdfPath, pdfBytes, { contentType: "application/pdf" })).error);
  assert.ifError((await server.from("materials").update({ material_type: "pdf", storage_path: preservedPdfPath, page_count: pdfPageCount, uploaded_by: adminUser.user.id }).eq("course_id",authoringCourseId).eq("id",baselineMaterialId)).error);
  assert.ifError((await server.from("user_knowledge_states").upsert({ user_id:adminUser.user.id,node_id:authoredKnowledgeId,status:"learned" })).error);
  assertStatus(await invoke(learningHandler,"POST",adminUser.token,{action:"start-assignment",courseId:authoringCourseId,assignmentId:baselineAssignmentId}),200,"baseline Assignment start before republish");
  assertStatus(await invoke(learningHandler,"POST",adminUser.token,{action:"submit-assignment",courseId:authoringCourseId,assignmentId:baselineAssignmentId,idempotencyKey:`preserve-${suffix}`,response:{kind:"code",code:"export const boundary = \"defined\";",fileName:"boundary.ts"}}),200,"baseline Assignment submission before republish");
  const baselineAttempts=await server.from("learning_attempts").select("*").eq("course_id",authoringCourseId);assert.ifError(baselineAttempts.error);assert.equal(baselineAttempts.data!.length,1);
  const publishedBaseResponse = await invoke(coursesHandler, "GET", adminUser.token, undefined, { id: authoringCourseId });
  assertStatus(publishedBaseResponse, 200, "temporary published authoring baseline read");
  const publishedBase = publishedBaseResponse.body.course;
  const authoredPathId = `authored-micro-${suffix}`;
  const authoredAssignmentId = `authored-assignment-${suffix}`;
  const authoringBaseMicro = await invoke(courseAuthoringHandler, "GET", adminUser.token, undefined, { courseId: authoringCourseId });
  assertStatus(authoringBaseMicro, 200, "published Micro authoring baseline read");
  const authoredPath = { id: authoredPathId, knowledgeId: authoredKnowledgeId, courseId: authoringCourseId, scope: "course", title: "Verifier authored Micro", description: "Draft-only until Publish", mode: "learn", estimatedMinutes: 8, required: true, status: "draft", units: [{ id: `${authoredPathId}:unit`, pathId: authoredPathId, title: "Verifier Unit", position: 0, estimatedMinutes: 8, required: true, steps: [
    { id: `${authoredPathId}:explanation`, kind: "explanation", title: "Verifier explanation", body: "Explain the verifiable boundary." },
    { id: `${authoredPathId}:choice`, kind: "interaction", title: "Verifier choice", body: "Choose the verifiable boundary.", interaction: { type: "choice", options: ["Verifiable boundary", "Memorized title"], correctIndex: 0 }, successFeedback: "Correct", retryFeedback: "Retry" },
    { id: `${authoredPathId}:multiple`, kind: "interaction", title: "Verifier multiple choice", body: "Choose both valid boundaries.", interaction: { type: "multiple-choice", options: ["Input contract", "Output evidence", "Theme"], correctIndexes: [0,1] }, successFeedback: "Correct", retryFeedback: "Retry" },
    { id: `${authoredPathId}:fill`, kind: "interaction", title: "Verifier fill blank", body: "Name the validation component.", interaction: { type: "fill-blank", answers: ["Verifier"] }, successFeedback: "Correct", retryFeedback: "Retry" },
    { id: `${authoredPathId}:ordering`, kind: "interaction", title: "Verifier ordering", body: "Order the boundary.", interaction: { type: "ordering", items: ["Input","Verify","Evidence"], correctOrder: ["Input","Verify","Evidence"] }, successFeedback: "Correct", retryFeedback: "Retry" },
    { id: `${authoredPathId}:trace`, kind: "interaction", title: "Verifier trace", body: "Locate the break.", interaction: { type: "trace", steps: [{ id: "input", label: "Input" },{ id: "skip", label: "Skip validation" }], correctStepId: "skip" }, successFeedback: "Correct", retryFeedback: "Retry" },
    { id: `${authoredPathId}:workflow`, kind: "interaction", title: "Verifier workflow", body: "Build the workflow.", interaction: { type: "mini-workflow", nodes: ["START","VERIFY","END"], correctOrder: ["START","VERIFY","END"] }, successFeedback: "Correct", retryFeedback: "Retry" },
    { id: `${authoredPathId}:h5p`, kind: "interaction", title: "Verifier H5P", body: "Complete the imported content.", interaction: { type: "h5p", contentRef: "golden-h5p-agent-fill-blanks", adapter: "h5p-standalone", completionPolicy: "passed" }, successFeedback: "Correct", retryFeedback: "Retry" },
    { id: `${authoredPathId}:summary`, kind: "summary", title: "Verifier summary", body: "The boundary is persisted." }
  ] }] };
  const authoredAssignment = { id: authoredAssignmentId, courseId: authoringCourseId, order: Math.max(-1, ...publishedBase.assignments.map((item: any) => item.order)) + 1, title: "Verifier authored Assignment", description: "A manually authored Assignment", requirements: ["Provide evidence"], expectedOutput: "Verifiable answer", acceptanceCriteria: ["Meets stated boundary"], mode: "instruction", estimatedMinutes: 5, experience: { type: "code", prompt: "Provide evidence" } };
  const authoredCoverage = { id: `${authoredAssignmentId}:coverage`, assignmentId: authoredAssignmentId, nodeId: authoredKnowledgeId, role: "assess", required: true };
  const authoredState = { ...draftState, courseId: authoringCourseId, microPathsEdited: true, microPaths: [...authoringBaseMicro.body.baseMicroPaths, authoredPath], assignments: [...publishedBase.assignments, authoredAssignment], assignmentCoverages: [...publishedBase.assignmentCoverages, authoredCoverage] };
  const authoredPreview = { ...publishedBase, assignments: authoredState.assignments, assignmentCoverages: authoredState.assignmentCoverages };
  const preservedAssignment = publishedBase.assignments[0];
  const preservedMaterial = publishedBase.materials[0];
  const preservedSegment = preservedMaterial.segments[0];
  const preservedPath = authoringBaseMicro.body.baseMicroPaths[0];
  const preservedUnit = preservedPath.units[0];
  const preservedStep = preservedUnit.steps[0];
  const criterionNode = await server.from("knowledge_nodes").select("current_revision_id").eq("id",authoredKnowledgeId).single(); assert.ifError(criterionNode.error);
  assert.ifError((await server.from("mastery_criteria").insert({ id: `verify-publish-${suffix}`,version:1,knowledge_id:authoredKnowledgeId,knowledge_revision_id:criterionNode.data!.current_revision_id,title:"Publish mapping integrity",description:"Local integration fixture",cognitive_level:"understand",criterion_type:"conceptual",display_order:0 })).error);
  assert.ifError((await server.from("micro_step_criteria").insert({ step_id:preservedStep.id,criterion_id:`verify-publish-${suffix}`,criterion_version:1,purpose:"instruction" })).error);
  assert.ifError((await server.from("user_course_states").upsert({ user_id: adminUser.user.id, course_id: authoringCourseId, recent_lesson_id: publishedBase.lessons[0].id })).error);
  assert.ifError((await server.from("user_material_states").upsert({ user_id: adminUser.user.id, course_id: authoringCourseId, material_id: preservedMaterial.id, recent_segment_id: preservedSegment.id, viewed_segment_ids: [preservedSegment.id], completed_segment_ids: [], progress: 25 })).error);
  assert.ifError((await server.from("user_micro_path_progress").upsert({ user_id: adminUser.user.id, path_id: preservedPath.id, status: "in_progress", current_unit_id: preservedUnit.id, current_step_id: preservedStep.id, started_at: new Date().toISOString() })).error);
  const learnerOldPublished = await invoke(coursesHandler, "GET", ordinaryUser.token);
  assert.ok(!learnerOldPublished.body.courses.find((item: any) => item.course.id === authoringCourseId).assignments.some((item: any) => item.id === authoredAssignmentId), "learner must not see unpublished Assignment edit");
  const authoredSave = await invoke(courseAuthoringHandler, "PUT", adminUser.token, { state: authoredState, previewRuntime: authoredPreview, expectedRevision: 0 }, { courseId: authoringCourseId });
  assertStatus(authoredSave, 200, "authored Micro and Assignment draft save");
  const authoringPreview = await invoke(courseAuthoringHandler, "GET", adminUser.token, undefined, { courseId: authoringCourseId });
  assertStatus(authoringPreview, 200, "authored draft preview read"); assert.ok(authoringPreview.body.draft.state.microPaths.some((item: any) => item.id === authoredPathId)); assert.ok(authoringPreview.body.draft.previewRuntime.assignments.some((item: any) => item.id === authoredAssignmentId));
  const authoredPublish = await invoke(courseAuthoringHandler, "POST", adminUser.token, { expectedRevision: authoredSave.body.revision }, { courseId: authoringCourseId });
  assertStatus(authoredPublish, 200, "authored Micro and Assignment publish");
  const preservedCriterion = await server.from("micro_step_criteria").select("step_id").eq("criterion_id",`verify-publish-${suffix}`).single(); assert.ifError(preservedCriterion.error);
  assert.equal(preservedCriterion.data!.step_id,preservedStep.id,"unchanged stable Step mapping must survive Course Publish");
  assert.equal((await server.from("user_assignment_states").select("status").eq("user_id", adminUser.user.id).eq("course_id", authoringCourseId).eq("assignment_id", preservedAssignment.id).single()).data?.status, "submitted", "stable Assignment state must survive republish");
  const preservedSource=await server.from("materials").select("storage_path,page_count,uploaded_by").eq("course_id",authoringCourseId).eq("id",preservedMaterial.id).single();assert.ifError(preservedSource.error);
  assert.deepEqual(preservedSource.data,{storage_path:preservedPdfPath,page_count:pdfPageCount,uploaded_by:adminUser.user.id});
  const preservedAttempts=await server.from("learning_attempts").select("*").eq("course_id",authoringCourseId);assert.ifError(preservedAttempts.error);assert.deepEqual(preservedAttempts.data,baselineAttempts.data);
  assert.equal((await server.from("user_material_states").select("recent_segment_id").eq("user_id", adminUser.user.id).eq("course_id", authoringCourseId).eq("material_id", preservedMaterial.id).single()).data?.recent_segment_id, preservedSegment.id, "stable Material state must survive republish");
  assert.equal((await server.from("user_micro_path_progress").select("status").eq("user_id", adminUser.user.id).eq("path_id", preservedPath.id).single()).data?.status, "in_progress", "stable Micro progress must survive republish");
  const learnerNewPublished = await invoke(coursesHandler, "GET", ordinaryUser.token);
  assert.ok(learnerNewPublished.body.courses.find((item: any) => item.course.id === authoringCourseId).assignments.some((item: any) => item.id === authoredAssignmentId), "learner sees authored Assignment only after Publish");
  const invalidH5PPaths=authoredState.microPaths.map((path:any)=>path.id!==authoredPathId?path:{
    ...path,
    units:path.units.map((unit:any)=>({
      ...unit,
      steps:unit.steps.map((step:any)=>step.interaction?.type==="h5p"
        ?{...step,interaction:{...step.interaction,contentRef:"missing-h5p-content"}}
        :step)
    }))
  });
  const invalidH5PState={...authoredState,microPaths:invalidH5PPaths};
  const invalidH5PSave=await invoke(courseAuthoringHandler,"PUT",adminUser.token,{state:invalidH5PState,previewRuntime:authoredPreview,expectedRevision:0},{courseId:authoringCourseId});
  assertStatus(invalidH5PSave,200,"invalid H5P draft save is allowed before Publish validation");
  const readBlockedDraft=async()=>{
    const result=await invoke(courseAuthoringHandler,"GET",adminUser.token,undefined,{courseId:authoringCourseId});
    assertStatus(result,200,"author can inspect the rejected draft");
    assert.equal(result.body.draft.revision,invalidH5PSave.body.revision);
    return result.body.draft;
  };
  const beforeRejection=await readBlockedDraft();
  assertStatus(await invoke(courseAuthoringHandler,"POST",adminUser.token,{expectedRevision:invalidH5PSave.body.revision},{courseId:authoringCourseId}),422,"missing published H5P reference blocks Publish");
  // A direct service delete is forbidden. The temporary course owns cleanup.
  const removal=await server.from("course_authoring_drafts").delete()
    .eq("course_id",authoredCourse.id).eq("author_user_id",authoredCourse.owner).eq("revision",beforeRejection.revision);
  assert.equal(removal.error?.code,"42501","direct draft delete denial");
  assert.deepEqual(await readBlockedDraft(),beforeRejection,"neither rejected operation may change the draft");
  const goldenAfterAuthoring = await invoke(coursesHandler, "GET", adminUser.token, undefined, { id: content.verificationCourseId });
  assertStatus(goldenAfterAuthoring, 200, "canonical Golden Course read-only guard");
  assert.equal(goldenAfterAuthoring.body.course.assignments.length, content.goldenAssignmentIds.length, "verifier must not mutate canonical Golden Assignments");
  assert.equal(createHash("sha256").update(JSON.stringify(goldenAfterAuthoring.body.course)).digest("hex"), goldenDefinitionFingerprint, "verifier must not mutate the canonical Golden definition");

  const micro = await invoke(microHandler, "GET", adminUser.token);
  assertStatus(micro, 200, "database-backed Micro read");
  assert.ok(micro.body.paths.some((item: any) => item.id === authoredPathId), "published authored Micro must be readable by runtime");
  const agentPath = micro.body.paths.find((item: any) => item.knowledgeId === routeKnowledgeId && item.units.some((unit: any) => unit.steps.some((step: any) => step.interaction?.type === "h5p")));
  assert.ok(agentPath, "Golden Micro hierarchy must be read from the database");
  assert.ok(agentPath.units.length >= 1, "Golden Micro hierarchy must contain at least one Unit");
  const unpublishedPathId = `verify-unpublished-micro-${suffix}`;
  const unpublishedUnitId = `${unpublishedPathId}:unit`;
  const unpublishedStepId = `${unpublishedPathId}:step`;
  assert.ifError((await server.from("micro_learning_paths").insert({ id: unpublishedPathId, knowledge_id: routeKnowledgeId, scope: "global", title: "Unpublished verifier path", mode: "learn", estimated_minutes: 1, required: true, status: "draft" })).error);
  assert.ifError((await server.from("micro_units").insert({ id: unpublishedUnitId, path_id: unpublishedPathId, title: "Unpublished unit", position: 0, estimated_minutes: 1, required: true })).error);
  assert.ifError((await server.from("micro_steps").insert({ id: unpublishedStepId, unit_id: unpublishedUnitId, position: 0, kind: "interaction", title: "Unpublished H5P", content: "Verifier-only unpublished content", interaction: { type: "h5p", contentRef: "golden-h5p-agent-fill-blanks", adapter: "h5p-standalone", completionPolicy: "passed" } })).error);
  assertStatus(await invoke(microHandler, "POST", adminUser.token, { action: "start", pathId: unpublishedPathId }), 404, "unpublished Micro start denial");
  assertStatus(await invoke(microHandler, "POST", adminUser.token, { action: "resolve-h5p", pathId: unpublishedPathId, unitId: unpublishedUnitId, stepId: unpublishedStepId, contentRef: "golden-h5p-agent-fill-blanks" }), 404, "unpublished H5P resolution denial");
  assert.ifError((await server.from("micro_learning_paths").delete().eq("id", unpublishedPathId)).error);
  const submissionFor = (step:any,eventSuffix:string) => {
    const interaction=step.interaction;if(!interaction)return undefined;
    if(interaction.type==="choice")return interaction.options[interaction.correctIndex];
    if(interaction.type==="multiple-choice")return interaction.correctIndexes;
    if(interaction.type==="fill-blank")return interaction.answers[0];
    if(interaction.type==="trace")return interaction.correctStepId;
    if(interaction.type==="ordering"||interaction.type==="mini-workflow")return interaction.correctOrder;
    return {kind:"h5p-result",contentRef:interaction.contentRef,eventId:`verify:${eventSuffix}:${step.id}`,result:{completed:true,success:true,score:1,maxScore:1}};
  };
  assertStatus(await invoke(microHandler, "POST", adminUser.token, { action: "start", pathId: agentPath.id }), 200, "Micro start");
  const h5pStep=agentPath.units.flatMap((unit:any)=>unit.steps).find((step:any)=>step.interaction?.type==="h5p"),h5pUnit=agentPath.units.find((unit:any)=>unit.steps.some((step:any)=>step.id===h5pStep.id));
  assertStatus(await invoke(microHandler,"POST",adminUser.token,{action:"resolve-h5p",pathId:agentPath.id,unitId:h5pUnit.id,stepId:h5pStep.id,contentRef:h5pStep.interaction.contentRef}),200,"H5P content load");
  assertStatus(await invoke(microHandler,"POST",adminUser.token,{action:"resolve-h5p",pathId:agentPath.id,unitId:h5pUnit.id,stepId:h5pStep.id,contentRef:"wrong-content"}),404,"wrong H5P contentRef rejection");
  const incomplete=await invoke(microHandler,"POST",adminUser.token,{action:"complete-step",pathId:agentPath.id,unitId:h5pUnit.id,stepId:h5pStep.id,submission:{kind:"h5p-result",contentRef:h5pStep.interaction.contentRef,eventId:"verify:incomplete",result:{completed:false,success:false}}});assertStatus(incomplete,200,"incomplete H5P result");assert.equal(incomplete.body.correct,false);
  assertStatus(await invoke(microHandler,"POST",adminUser.token,{action:"complete-step",pathId:agentPath.id,unitId:h5pUnit.id,stepId:h5pStep.id,submission:{kind:"h5p-result",contentRef:"wrong-content",eventId:"verify:wrong",result:{completed:true,success:true}}}),400,"unrelated H5P completion rejection");
  let completedResult:any;for(const unit of agentPath.units)for(const step of unit.steps){completedResult=await invoke(microHandler,"POST",adminUser.token,{action:"complete-step",pathId:agentPath.id,unitId:unit.id,stepId:step.id,submission:submissionFor(step,"admin")});assertStatus(completedResult,200,`Micro Step ${step.id}`);assert.equal(completedResult.body.correct,true);}
  assert.equal(completedResult.body.completed,true,"Golden Agent Micro completes after all Native and H5P Steps");
  assertStatus(await invoke(microHandler,"POST",adminUser.token,{action:"complete-step",pathId:agentPath.id,unitId:h5pUnit.id,stepId:h5pStep.id,submission:submissionFor(h5pStep,"admin")}),200,"duplicate H5P completion is idempotent");
  const evidenceCount=await server.from("knowledge_evidence").select("id",{count:"exact",head:true}).eq("user_id",adminUser.user.id).eq("event_type","micro_path_completed").eq("source_entity_id",agentPath.id);assert.ifError(evidenceCount.error);assert.equal(evidenceCount.count,1,"duplicate H5P completion must not duplicate Evidence");
  const startedKnowledge = await invoke(progressHandler, "GET", adminUser.token);
  assertStatus(startedKnowledge, 200, "Learning state after Micro");
  assert.equal(startedKnowledge.body.userKnowledge.find((item: any) => item.nodeId === agentPath.knowledgeId)?.status, "learned", "Required learn-path completion records learned without manufacturing mastery");
  assert.ok(startedKnowledge.body.userKnowledge.find((item: any) => item.nodeId === agentPath.knowledgeId)?.evidence?.some((item: any) => item.type === "micro_path_completed"));

  // Explicit local integration preconditions. Baseline verifier previously assumed
  // unrelated Knowledge was ready; production correctly rejects it. These fixtures
  // are not performance Evidence and are not used by the real learning-data Golden.
  const prepareAssignment = async (userId:string,courseId:string,assignmentId:string) => {
    const coverage=await server.from("assignment_coverages").select("node_id").eq("course_id",courseId).eq("assignment_id",assignmentId);assert.ifError(coverage.error);
    assert.ifError((await server.from("user_knowledge_states").upsert(coverage.data!.map(row=>({user_id:userId,node_id:row.node_id,status:"learned"})))).error);
    const dependencies=await server.from("assignment_dependencies").select("source_assignment_id").eq("course_id",courseId).eq("target_assignment_id",assignmentId).eq("strength","hard");assert.ifError(dependencies.error);
    if(dependencies.data!.length)assert.ifError((await server.from("user_assignment_states").upsert(dependencies.data!.map(row=>({user_id:userId,course_id:courseId,assignment_id:row.source_assignment_id,status:"accepted",progress:100})))).error);
  };
  const traceAssignmentId = content.traceAssignment.id;
  assertStatus(await invoke(learningHandler,"POST",adminUser.token,{action:"start-assignment",courseId:content.verificationCourseId,assignmentId:traceAssignmentId}),403,"unready Assignment remains blocked");
  await prepareAssignment(adminUser.user.id,content.verificationCourseId,traceAssignmentId);
  assertStatus(await invoke(learningHandler, "POST", adminUser.token, { action: "start-assignment", courseId: content.verificationCourseId, assignmentId: traceAssignmentId }), 200, "Assignment start");
  const deterministicSubmit = await invoke(learningHandler, "POST", adminUser.token, { action: "submit-assignment", courseId: content.verificationCourseId, assignmentId: traceAssignmentId, response: { kind: "trace", selectedStepId: content.traceAssignment.faultyStepId }, idempotencyKey: `verify-trace-${suffix}` });
  assertStatus(deterministicSubmit, 200, "deterministic Assignment acceptance"); assert.equal(deterministicSubmit.body.status, "accepted");
  const manualAssignmentId = content.manualAssignmentId;
  await prepareAssignment(ordinaryUser.user.id,content.verificationCourseId,manualAssignmentId);
  assertStatus(await invoke(learningHandler, "POST", ordinaryUser.token, { action: "start-assignment", courseId: content.verificationCourseId, assignmentId: manualAssignmentId }), 200, "learner Assignment start for manual acceptance");
  const submittedAssignment = await invoke(learningHandler, "POST", ordinaryUser.token, { action: "submit-assignment", courseId: content.verificationCourseId, assignmentId: manualAssignmentId, response: { kind: "code", code: "export const evidence = true;", fileName: "evidence.ts" }, idempotencyKey: `verify-manual-${suffix}` });
  assertStatus(submittedAssignment, 200, "learner Assignment submission for manual acceptance"); assert.equal(submittedAssignment.body.status, "submitted");
  assertStatus(await invoke(learningHandler, "GET", ordinaryUser.token, undefined, { courseId: content.verificationCourseId }), 403, "learner Assignment review denial");
  const reviewQueue = await invoke(learningHandler, "GET", adminUser.token, undefined, { courseId: content.verificationCourseId });
  assertStatus(reviewQueue, 200, "teacher Assignment review queue");
  assert.ok(reviewQueue.body.submissions.some((item: any) => item.assignmentId === manualAssignmentId && item.learnerUserId === ordinaryUser.user.id && item.status === "submitted"));
  async function acceptanceRequest(receipt:Invocation,courseId:string,assignmentId:string) {
    assert.equal(receipt.body.status,"submitted");
    const {attemptId,resultId}=receipt.body;
    const original=await invoke(learningHandler,"GET",adminUser.token,undefined,{reviewAttemptId:attemptId});
    assertStatus(original,200,"teacher reads this submission's exact rubric");
    const {submission}=original.body;
    assert.equal(submission.attemptId,attemptId);
    assert.equal(submission.resultId,resultId);
    assert.equal(submission.courseId,courseId);
    assert.equal(submission.assignmentId,assignmentId);
    assert.equal(submission.learnerUserId,ordinaryUser.user.id);
    assert.equal(submission.review.canGrade,true);
    const criteria:unknown=submission.criteria;
    assert.ok(validWorkCriteria(criteria));
    return {action:"review-personal-goal",requestId:randomUUID(),attemptId,resultId,
      courseRevision:submission.courseRevision??null,
      judgments:criteria.map((criterion,index)=>({...criterion,index,passed:true,
        evidence:`Synthetic code submission exports the evidence flag for item ${index+1}.`}))};
  }
  const manualDecision=await acceptanceRequest(submittedAssignment,content.verificationCourseId,manualAssignmentId);
  const manualAcceptance = await invoke(learningHandler, "POST", adminUser.token, manualDecision);
  assertStatus(manualAcceptance, 200, "teacher manual Assignment acceptance");
  assert.equal(manualAcceptance.body.result.outcome,"passed");
  const acceptedQueue = await invoke(learningHandler, "GET", adminUser.token, undefined, { courseId: content.verificationCourseId });
  assert.ok(acceptedQueue.body.submissions.some((item: any) => item.assignmentId === manualAssignmentId &&
    item.status === "accepted" && item.attemptId===manualDecision.attemptId && item.resultId===manualAcceptance.body.result.result_id));
  assertStatus(await invoke(learningHandler,"POST",adminUser.token,{...manualDecision,requestId:randomUUID()}),409,"duplicate manual Assignment acceptance denial");
  assertStatus(await invoke(learningHandler, "POST", adminUser.token, { action: "accept-assignment", courseId: content.verificationCourseId, assignmentId: manualAssignmentId, learnerUserId: ordinaryUser.user.id }), 409, "retired Assignment acceptance entry denial");
  await prepareAssignment(ordinaryUser.user.id,authoringCourseId,authoredAssignmentId);
  assertStatus(await invoke(learningHandler, "POST", ordinaryUser.token, { action: "start-assignment", courseId: authoringCourseId, assignmentId: authoredAssignmentId }), 200, "second required Assignment start");
  const secondSubmission=await invoke(learningHandler, "POST", ordinaryUser.token, { action: "submit-assignment", courseId: authoringCourseId, assignmentId: authoredAssignmentId, response: { kind: "code", code: "export const evidence = true;", fileName: "evidence.ts" }, idempotencyKey: `verify-authored-${suffix}` });
  assertStatus(secondSubmission,200,"second required Assignment submission");
  const secondDecision=await acceptanceRequest(secondSubmission,authoringCourseId,authoredAssignmentId);
  const secondAcceptance=await invoke(learningHandler,"POST",adminUser.token,secondDecision);
  assertStatus(secondAcceptance,200,"second required Assignment acceptance");
  assert.equal(secondAcceptance.body.result.outcome,"passed");
  assertStatus(await invoke(microHandler, "POST", ordinaryUser.token, { action: "start", pathId: agentPath.id }), 200, "accepted-before-Micro learner start");
  let reverseResult:any;for(const unit of agentPath.units)for(const step of unit.steps){reverseResult=await invoke(microHandler,"POST",ordinaryUser.token,{action:"complete-step",pathId:agentPath.id,unitId:unit.id,stepId:step.id,submission:submissionFor(step,"learner")});assertStatus(reverseResult,200,`accepted-before-Micro ${step.id}`);assert.equal(reverseResult.body.correct,true);}
  assert.equal(reverseResult.body.completed,true,"accepted-before-Micro completion");
  assertStatus(await invoke(microHandler, "POST", ordinaryUser.token, { action: "start", pathId: authoredPathId }), 200, "second required Micro start");
  let authoredMicroComplete:any;for(const step of authoredPath.units[0].steps){authoredMicroComplete=await invoke(microHandler,"POST",ordinaryUser.token,{action:"complete-step",pathId:authoredPathId,unitId:authoredPath.units[0].id,stepId:step.id,submission:submissionFor(step,"authored")});assertStatus(authoredMicroComplete,200,`authored Micro ${step.id}`);assert.equal(authoredMicroComplete.body.correct,true);}
  assert.equal(authoredMicroComplete.body.completed, true, "second required authored Micro completion");
  const reverseProgress = await invoke(progressHandler, "GET", ordinaryUser.token);
  assert.equal(reverseProgress.body.userKnowledge.find((item: any) => item.nodeId === agentPath.knowledgeId)?.status, "learned", "Assignment acceptance and Micro completion must not manufacture mastery");

  const progressBody = {
    userId: ordinaryUser.user.id,
    courseId: content.progressCourseId,
    recentLessonId: content.progressLessonId,
    assignmentStates: { [content.progressAssignmentId]: { assignmentId: content.progressAssignmentId, status: "submitted", progress: 75 } },
    materialStates: {}
  };
  assertStatus(await invoke(progressHandler, "PUT", adminUser.token, progressBody), 403, "forged progress owner denial");
  assertStatus(await invoke(progressHandler, "PUT", adminUser.token, { ...progressBody, userId: adminUser.user.id }), 400, "empty reading denial");
  const joined = await invoke(progressHandler, "POST", adminUser.token, {
    action: "activate-course", courseId: progressBody.courseId, expectedUserId: adminUser.user.id,
    activityVersion: await observedActivity(adminUser.token,progressBody.courseId),
  });
  assertStatus(joined, 200, "join published course");
  assert.equal(joined.body.state.userId, adminUser.user.id);
  assert.equal(joined.body.state.isActive, true);
  const adminProgress = await invoke(progressHandler, "GET", adminUser.token);
  assertStatus(adminProgress, 200, "progress read");
  assert.equal(adminProgress.body.courseStates[0].userId, adminUser.user.id, "server must ignore a forged userId");
  assert.ok(adminProgress.body.courseStates.some((state: any) =>
    state.userId === adminUser.user.id && state.courseId === progressBody.courseId && state.isActive), "confirmed membership readback");
  const ordinaryProgress = await invoke(progressHandler, "GET", ordinaryUser.token);
  assertStatus(ordinaryProgress, 200, "second-user progress read");
  assert.ok(ordinaryProgress.body.courseStates.every((item: any) => item.userId === ordinaryUser.user.id), "manual acceptance must not expose another learner's progress");
  const crossUserRead = await ordinaryUser.client.from("user_course_states").select("*").eq("user_id", adminUser.user.id);
  assert.ifError(crossUserRead.error);
  assert.equal(crossUserRead.data?.length, 0);
  const crossUserWrite = await ordinaryUser.client.from("user_course_states").insert({ user_id: adminUser.user.id, course_id: content.otherCourseId });
  assert.ok(crossUserWrite.error, "RLS must reject cross-user progress writes");

  // The old client-authored simulation writer is gone. Formal Run retention/execution
  // is covered by the Workflow Worker suite and scripts/workflow/checks/verify-unified.ts.
  assertStatus(await invoke(workflowsHandler,"GET",adminUser.token,undefined,{resource:"configuration"}),200,"Workflow configuration read");
  assertStatus(await invoke(workflowsHandler,"GET",ordinaryUser.token,undefined,{resource:"configuration"}),200,"isolated Workflow configuration read");
  assertStatus(await invoke(workflowsHandler,"PUT",adminUser.token,{state:{workflows:[]}}),404,"retired Legacy Workflow write denial");

  const uploadRequest = { courseId: content.otherCourseId, filename: "local-verifier.pdf", contentType: "application/pdf", size: pdfBytes.byteLength };
  assertStatus(await invoke(materialsHandler, "POST", ordinaryUser.token, uploadRequest), 403, "non-admin upload denial");
  assertStatus(await invoke(materialsHandler, "POST", adminUser.token, { ...uploadRequest, courseId: "missing-course" }), 404, "unknown course denial");
  const upload = await invoke(materialsHandler, "POST", adminUser.token, uploadRequest);
  assertStatus(upload, 200, "signed upload creation");
  uploadedPath = upload.body.path;
  uploadedCourseId = uploadRequest.courseId;
  const uploadResult = await adminUser.client.storage.from("course-materials").uploadToSignedUrl(upload.body.path, upload.body.token, pdfBytes, { contentType: "application/pdf" });
  assert.ifError(uploadResult.error);
  const metadata = {
    courseId: content.otherCourseId, materialId: uploadedMaterialId, order: 999,
    title: "Local verifier PDF", path: uploadedPath, contentType: "application/pdf", pageCount: pdfPageCount,
    segments: Array.from({ length: pdfPageCount }, (_, index) => ({ id: `${uploadedMaterialId}-page-${index + 1}`, order: index + 1, page: index + 1, title: `Page ${index + 1}` }))
  };
  assertStatus(await invoke(materialsHandler, "PUT", adminUser.token, metadata), 201, "material metadata write");
  const uploadedRow = await server.from("materials").select("id").eq("course_id", content.otherCourseId).eq("id", uploadedMaterialId).maybeSingle();
  assert.ifError(uploadedRow.error);
  assert.equal(uploadedRow.data?.id, uploadedMaterialId);

  const incompleteMetadata = { ...metadata, materialId: `${uploadedMaterialId}-invalid`, segments: metadata.segments.slice(0, pdfPageCount - 1) };
  assertStatus(await invoke(materialsHandler, "PUT", adminUser.token, incompleteMetadata), 400, "incomplete PDF metadata denial");
  assertStatus(await invoke(domainsHandler, "PUT", ordinaryUser.token, knowledge.body.governance), 403, "non-admin Domain mutation denial");
  assertStatus(await invoke(domainsHandler, "PUT", adminUser.token, knowledge.body.governance), 200, "admin Domain mutation");

  console.log("Local backend verification passed: Auth, Health, Knowledge, Goal timeline/Briefs, Course visibility, Micro progress, learning state, evidence, signed PDF, RLS, Workflows, upload, and authorization.");
} finally {
  await server.from("micro_step_criteria").delete().eq("criterion_id",`verify-publish-${suffix}`);
  await server.from("mastery_criteria").delete().eq("id",`verify-publish-${suffix}`);
  try {
    if(authoredCourse){
      const removal=await server.from("courses").delete().eq("id",authoredCourse.id)
        .eq("author_user_id",authoredCourse.owner).select("id").single();
      assert.ifError(removal.error);
      assert.equal(removal.data?.id,authoredCourse.id);
      const drafts=await server.from("course_authoring_drafts").select("course_id").eq("course_id",authoredCourse.id);
      assert.ifError(drafts.error);
      assert.deepEqual(drafts.data,[],"the temporary course must cascade deletion of its draft");
    }
  } finally {
    if (uploadedMaterialId && uploadedCourseId) await server.from("materials").delete().eq("course_id", uploadedCourseId).eq("id", uploadedMaterialId);
    await server.storage.from("course-materials").remove([`verify-preserved-${suffix}.pdf`]);
    if (uploadedPath) await server.storage.from("course-materials").remove([uploadedPath]);
    for (const userId of createdUserIds) await server.auth.admin.deleteUser(userId);
  }
}
