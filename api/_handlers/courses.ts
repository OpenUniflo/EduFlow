import { assertPublicPoints, validateReferenceEdits } from "../_lib/courseReferences.js";
import {planCPreview} from "../_lib/planCPreview.js";
import { usesBrowserAI } from "../_lib/runtime.js";
import {copyClassDraft} from "../_lib/copyClassDraft.js";
import { schedulePublishedCatalogRefresh } from "../_lib/refreshPublishedCatalog.js";
import { proposeNodeResources } from "../_lib/courseResourceDraft.js";
import { creatorCheckpoint } from "../_lib/creatorCheckpoint.js";
import { courseReadiness, requireReviewedReadiness, suggestResourceRepair } from "../_lib/courseReadiness.js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createOptionalUserSupabase, createServerSupabase, createUserSupabase } from "../_lib/supabase.js";
import { ApiError, handleApi, json, methodNotAllowed } from "../_lib/http.js";
import { dataOrThrow } from "../_lib/query.js";
import { parseAssistantStructuredContent } from "../../src/features/assistant/assistantContract.js";
import { parseBrowserCourseDraft, saveConfirmedBrowserBrief } from "../_lib/browserCourseBrief.js";

type Row = Record<string, unknown>;
const text = (row: Row, key: string) => String(row[key]);
const optionalText = (row: Row, key: string) => row[key] == null ? undefined : String(row[key]);
const number = (row: Row, key: string) => Number(row[key]);
type RangeQuery = { range(from: number, to: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> };
async function fetchAll(query: RangeQuery, label: string) {
  const output: Row[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    let result = await query.range(from, from + pageSize - 1);
    if (result.error?.message === "JWT issued at future") {
      await new Promise(resolve => setTimeout(resolve, 1050));
      result = await query.range(from, from + pageSize - 1);
    }
    if (result.error) throw new Error(`${label}: ${result.error.message}`);
    const page = (result.data ?? []) as Row[];
    output.push(...page);
    if (page.length < pageSize) return output;
  }
}

async function validatePersistedCourseForPublish(client: ReturnType<typeof createServerSupabase>, courseId: string) {
  const tableQueries = [
    ["courses", client.from("courses").select("*").eq("id", courseId).order("id")],
    ["course_curricula", client.from("course_curricula").select("*").eq("course_id", courseId).order("course_id").order("id")],
    ["curriculum_chapters", client.from("curriculum_chapters").select("*").eq("course_id", courseId).order("display_order").order("id")],
    ["curriculum_lessons", client.from("curriculum_lessons").select("*").eq("course_id", courseId).order("chapter_id").order("display_order").order("id")],
    ["curriculum_coverages", client.from("curriculum_coverages").select("*").eq("course_id", courseId).order("lesson_id").order("display_order").order("id")],
    ["course_target_knowledge", client.from("course_target_knowledge").select("*").eq("course_id", courseId).order("knowledge_id")],
    ["curriculum_sequences", client.from("curriculum_sequences").select("*").eq("course_id", courseId).order("id")],
    ["course_assignments", client.from("course_assignments").select("*").eq("course_id", courseId).order("display_order").order("id")],
    ["assignment_coverages", client.from("assignment_coverages").select("*").eq("course_id", courseId).order("id")],
    ["assignment_dependencies", client.from("assignment_dependencies").select("*").eq("course_id", courseId).order("id")],
    ["materials", client.from("materials").select("*").eq("course_id", courseId).order("display_order").order("id")],
    ["material_segments", client.from("material_segments").select("*").eq("course_id", courseId).order("material_id").order("display_order").order("id")],
    ["material_knowledge_coverages", client.from("material_knowledge_coverages").select("*").eq("course_id", courseId).order("id")]
  ] as const;
  const results = await Promise.all(tableQueries.map(([table, query]) => fetchAll(query, `Course publish ${table} validation`)));
  const rows = new Map(tableQueries.map(([table], index) => [table, results[index]]));
  const course = rows.get("courses")![0]; const curricula = rows.get("course_curricula")!; const chapters = rows.get("curriculum_chapters")!; const lessons = rows.get("curriculum_lessons")!; const coverages = rows.get("curriculum_coverages")!;
  if (!course || curricula.length !== 1 || !chapters.length || !lessons.length || !coverages.length) throw new ApiError(422, "course_structure_invalid", "课程结构尚不完整，暂时无法完成创建。");
  const chapterIds = new Set(chapters.map((row) => text(row, "id"))); const lessonIds = new Set(lessons.map((row) => text(row, "id"))); const coveredIds = new Set(coverages.map((row) => text(row, "node_id")));
  if (lessons.some((row) => !chapterIds.has(text(row, "chapter_id"))) || coverages.some((row) => !lessonIds.has(text(row, "lesson_id")))) throw new ApiError(422, "course_structure_invalid", "课程结构包含失效关系，暂时无法完成创建。");
  if (planCPreview() && course.course_type === "standard") {
    await assertPublicPoints(client, [...coveredIds]);
  } else {
    const knowledgeRows = await fetchAll(client.from("knowledge_nodes").select("id").in("id", [...coveredIds]).eq("status", "active").order("id"), "Course publish Knowledge validation");
    const activeIds = new Set(knowledgeRows.map((row) => text(row, "id")));
    if (activeIds.size !== coveredIds.size) throw new ApiError(422, "course_knowledge_invalid", "课程包含不可用的学习内容，暂时无法完成创建。");
  }
  const targets = rows.get("course_target_knowledge")!;
  if (optionalText(course, "course_type") === "personal" && (!targets.length || targets.some((row) => !coveredIds.has(text(row, "knowledge_id"))))) throw new ApiError(422, "course_target_invalid", "个人课程的核心目标无效。");
  const assignmentIds = new Set(rows.get("course_assignments")!.map((row) => text(row, "id"))); const materialIds = new Set(rows.get("materials")!.map((row) => text(row, "id"))); const segmentPairs = new Set(rows.get("material_segments")!.map((row) => `${text(row, "material_id")}:${text(row, "id")}`));
  if (rows.get("assignment_coverages")!.some((row) => !assignmentIds.has(text(row, "assignment_id")) || !coveredIds.has(text(row, "node_id")))) throw new ApiError(422, "course_assignment_invalid", "课程动手任务包含失效关系。");
  if (rows.get("material_knowledge_coverages")!.some((row) => !materialIds.has(text(row, "material_id")) || !segmentPairs.has(`${text(row, "material_id")}:${text(row, "segment_id")}`) || !coveredIds.has(text(row, "node_id")))) throw new ApiError(422, "course_material_invalid", "课程学习资料包含失效关系。");
  const dependencyRows = rows.get("assignment_dependencies")!; const dependencies = new Map<string, string[]>();
  dependencyRows.forEach((row) => { const source = text(row, "source_assignment_id"); const target = text(row, "target_assignment_id"); if (!assignmentIds.has(source) || !assignmentIds.has(target) || source === target) throw new ApiError(422, "course_assignment_invalid", "课程动手任务依赖无效。"); dependencies.set(source, [...(dependencies.get(source) ?? []), target]); });
  const visiting = new Set<string>(); const visited = new Set<string>();
  function visit(id: string) { if (visiting.has(id)) throw new ApiError(422, "course_assignment_cycle", "课程动手任务依赖不能形成循环。"); if (visited.has(id)) return; visiting.add(id); (dependencies.get(id) ?? []).forEach(visit); visiting.delete(id); visited.add(id); }
  assignmentIds.forEach(visit);
  const materialCovered = new Set(rows.get("material_knowledge_coverages")!.map((row) => text(row, "node_id"))).size;
  const assignmentCovered = new Set(rows.get("assignment_coverages")!.map((row) => text(row, "node_id"))).size;
  return { valid: true, knowledgeCount: coveredIds.size, materialCovered, assignmentCovered, warnings: { missingMaterial: coveredIds.size - materialCovered, missingAssignment: coveredIds.size - assignmentCovered, microCoverageAvailable: false } };
}

export default handleApi(async (request: VercelRequest, response: VercelResponse) => {
  if(typeof request.query.creatorCheckpoint==="string" && (request.method==="GET" || request.method==="PUT")){
    json(response,200,await creatorCheckpoint(request,request.query.creatorCheckpoint));return;
  }
  if (typeof request.query.readinessCourseId === "string" && ["GET","POST"].includes(request.method ?? "")) {
    const {client,user}=await createUserSupabase(request);
    const id=request.query.readinessCourseId;
    const [course,profile]=await Promise.all([
      client.from("courses").select("id,course_type,owner_user_id,author_user_id").eq("id",id).maybeSingle(),
      client.from("profiles").select("role").eq("id",user.id).maybeSingle()
    ]);
    const courseRow=dataOrThrow(course.data,course.error,"Course resource review");
    const role=dataOrThrow(profile.data,profile.error,"Course resource reviewer")?.role;
    if (!courseRow || (planCPreview() && courseRow.course_type==="standard" && courseRow.author_user_id && courseRow.author_user_id!==user.id) || !(courseRow.course_type==="personal" ? courseRow.owner_user_id===user.id : ["teacher","admin"].includes(role)))
      throw new ApiError(403,"course_edit_required","须由课程维护者查看发布检查。");
    const server=createServerSupabase();
    const draft=courseRow.course_type==="standard" && request.query.draft==="1";
    if (request.method === "GET") json(response,200,await courseReadiness(server,id,draft));
    else if(request.body?.action==="draft-resources")json(response,200,await proposeNodeResources(server,user.id,id,request.body.node,draft));
    else if(request.body?.action==="apply-resource-draft"){
      const applied=await server.rpc("publish_course_resource_draft",{p_actor:user.id,p_course:id,p_id:request.body.proposalId,p_checks:Array.isArray(request.body.checks)?request.body.checks:[]});
      json(response,200,{added:dataOrThrow(applied.data,applied.error,"采用已审阅的教学资源")});
    }
    else json(response,200,await suggestResourceRepair(server,id,draft,request.body?.node,request.body?.standard ?? null));
    return;
  }
  if (request.method === "POST") {
    const { client, user } = await createUserSupabase(request);
    const payload = request.body as { copyFrom?:string; classScoped?:boolean; title?: string; description?: string; targetOutcome?: string; accentColor?: string; browserBriefId?: string; creationBriefMessageId?: string; requirements?: { goal?: string; learnerFoundation?: string; timeConstraint?: string; preferences?: string[]; referenceCourseId?: string }; scope?: { targetKnowledgeIds?: string[]; prerequisiteKnowledgeIds?: string[]; optionalKnowledgeIds?: string[] }; curriculum?: { chapters?: Array<{ id?: string; title?: string; knowledgeIds?: string[] }> }; creatorMetadata?: { desiredMaterialKnowledgeIds?: string[]; desiredMicroKnowledgeIds?: string[]; desiredAssignmentKnowledgeIds?: string[] } };
    if (payload?.browserBriefId !== undefined && (!usesBrowserAI() || payload.creationBriefMessageId)) {
      throw new ApiError(400, "invalid_browser_course_draft", "当前入口不支持此课程草稿请求。");
    }
    const body: typeof payload = payload?.browserBriefId !== undefined ? parseBrowserCourseDraft(payload) : payload ?? {};
    if (body.creationBriefMessageId || body.browserBriefId) {
      let brief: Extract<ReturnType<typeof parseAssistantStructuredContent>, { type: "course_creation_brief" }> | undefined;
      if (body.creationBriefMessageId) {
        const messageResult = await client.from("assistant_messages").select("structured_content,session_id").eq("id", body.creationBriefMessageId).maybeSingle();
        const messageRow = dataOrThrow(messageResult.data as Row | null, messageResult.error, "Course Creation Brief lookup");
        if (!messageRow) throw new ApiError(404, "course_creation_brief_not_found", "Course Creation Brief not found");
        const sessionResult = await client.from("assistant_sessions").select("id").eq("id", text(messageRow, "session_id")).eq("user_id", user.id).maybeSingle();
        if (!dataOrThrow(sessionResult.data as Row | null, sessionResult.error, "Course Creation Brief ownership lookup")) throw new ApiError(404, "course_creation_brief_not_found", "Course Creation Brief not found");
        let stored;
        try { stored = parseAssistantStructuredContent(messageRow.structured_content); }
        catch { throw new ApiError(409, "invalid_course_creation_brief", "Course Creation Brief is invalid"); }
        if (stored?.type !== "course_creation_brief") throw new ApiError(409, "course_creation_brief_required", "The timeline item is not a Course Creation Brief");
        brief = stored;
      }
      const goal = body.requirements?.goal?.trim() ?? "";
      const targetKnowledgeIds = [...new Set(body.scope?.targetKnowledgeIds ?? [])];
      const prerequisiteKnowledgeIds = [...new Set(body.scope?.prerequisiteKnowledgeIds ?? [])];
      const optionalKnowledgeIds = [...new Set(body.scope?.optionalKnowledgeIds ?? [])];
      const scopeIds = [...new Set([...prerequisiteKnowledgeIds, ...optionalKnowledgeIds, ...targetKnowledgeIds])];
      const chapters = body.curriculum?.chapters ?? [];
      if (!goal || goal.length > 1000 || !targetKnowledgeIds.length || !chapters.length || chapters.length > 20) throw new ApiError(400, "invalid_course_creator_design", "Confirmed requirements, target Knowledge, and curriculum Chapters are required");
      const placedIds = chapters.flatMap((chapter) => Array.isArray(chapter.knowledgeIds) ? chapter.knowledgeIds : []);
      if (placedIds.length !== new Set(placedIds).size || placedIds.length !== scopeIds.length || scopeIds.some((id) => !placedIds.includes(id))) throw new ApiError(400, "invalid_course_creator_structure", "Curriculum placement must contain every scoped Knowledge exactly once");
      if (chapters.some((chapter) => !chapter.title?.trim() || !chapter.knowledgeIds?.length)) throw new ApiError(400, "invalid_course_creator_structure", "Every Chapter requires a title and Knowledge placement");
      const [knowledgeResult, edgeResult] = await Promise.all([
        client.from("knowledge_nodes").select("id,title,description").in("id", scopeIds).eq("status", "active"),
        client.from("knowledge_edges").select("source_node_id,target_node_id,relation").eq("relation", "prerequisite").eq("lifecycle_status", "active")
      ]);
      const visible = new Map(dataOrThrow(knowledgeResult.data as Row[] | null, knowledgeResult.error, "Course Creator Knowledge validation").map(row => [text(row, "id"), row]));
      if (visible.size !== scopeIds.length) throw new ApiError(422, "course_creator_knowledge_unavailable", "Course scope includes unavailable Knowledge");
      const edgeRows = dataOrThrow(edgeResult.data as Row[] | null, edgeResult.error, "Course Creator prerequisite validation");
      const byTarget = new Map<string, string[]>();
      edgeRows.forEach((row) => byTarget.set(text(row, "target_node_id"), [...(byTarget.get(text(row, "target_node_id")) ?? []), text(row, "source_node_id")]));
      const factual = new Set<string>();
      function visit(nodeId: string, visiting = new Set<string>()) {
        if (visiting.has(nodeId)) return;
        const next = new Set(visiting); next.add(nodeId);
        (byTarget.get(nodeId) ?? []).forEach((sourceId) => { factual.add(sourceId); visit(sourceId, next); });
      }
      targetKnowledgeIds.forEach((id) => visit(id));
      if (prerequisiteKnowledgeIds.some((id) => !factual.has(id))) throw new ApiError(422, "invalid_course_creator_prerequisite", "Prerequisite labels must come from factual KnowledgeEdges");
      if ([...factual].some((id) => !targetKnowledgeIds.includes(id) && !prerequisiteKnowledgeIds.includes(id))) throw new ApiError(422, "incomplete_course_creator_prerequisite", "Course scope must include the factual prerequisite closure");
      const sourceCourseId = body.requirements?.referenceCourseId?.trim() || brief?.sourceCourseId;
      if (brief && sourceCourseId !== brief.sourceCourseId) throw new ApiError(422, "invalid_course_creator_reference", "Reference Course must come from the owned Course Creation Brief");
      const learnerFoundationValue = body.requirements?.learnerFoundation;
      const timeConstraintValue = body.requirements?.timeConstraint;
      const preferenceValues = body.requirements?.preferences;
      const desiredMaterialValues = body.creatorMetadata?.desiredMaterialKnowledgeIds;
      const desiredMicroValues = body.creatorMetadata?.desiredMicroKnowledgeIds;
      const desiredAssignmentValues = body.creatorMetadata?.desiredAssignmentKnowledgeIds;
      if (typeof learnerFoundationValue !== "string" || typeof timeConstraintValue !== "string" || !Array.isArray(preferenceValues) || preferenceValues.some((value) => typeof value !== "string")
        || !Array.isArray(desiredMaterialValues) || desiredMaterialValues.some((id) => typeof id !== "string")
        || !Array.isArray(desiredMicroValues) || desiredMicroValues.some((id) => typeof id !== "string")
        || !Array.isArray(desiredAssignmentValues) || desiredAssignmentValues.some((id) => typeof id !== "string")) throw new ApiError(400, "invalid_course_creator_metadata", "Course Creator recovery metadata is invalid");
      const learnerFoundation = learnerFoundationValue.trim();
      const timeConstraint = timeConstraintValue.trim();
      const preferences = [...new Set(preferenceValues.map((value) => value.trim()).filter(Boolean))];
      const desiredMaterialKnowledgeIds = [...new Set(desiredMaterialValues)];
      const desiredMicroKnowledgeIds = [...new Set(desiredMicroValues)];
      const desiredAssignmentKnowledgeIds = [...new Set(desiredAssignmentValues)];
      if (!learnerFoundation || learnerFoundation.length > 500 || !timeConstraint || timeConstraint.length > 300 || preferences.length > 8 || preferences.some((value) => value.length > 160)) throw new ApiError(400, "invalid_course_creator_metadata", "Course Creator requirements metadata is invalid");
      if ([...desiredMaterialKnowledgeIds, ...desiredMicroKnowledgeIds, ...desiredAssignmentKnowledgeIds].some((id) => !scopeIds.includes(id))) throw new ApiError(400, "invalid_course_creator_metadata", "Desired assets must reference scoped Knowledge");
      const creatorMetadata = {
        schemaVersion: 1,
        learnerFoundation,
        timeConstraint,
        preferences,
        ...(brief?.requestedAdjustments ? { requestedAdjustments: brief.requestedAdjustments } : {}),
        desiredMaterialKnowledgeIds,
        desiredMicroKnowledgeIds,
        desiredAssignmentKnowledgeIds
      };
      const briefMessageId = body.browserBriefId ? await saveConfirmedBrowserBrief(client, user.id, {
        browserBriefId: body.browserBriefId, goal, sourceCourseId,
        targetKnowledge: targetKnowledgeIds.map(id => ({
          id, title: text(visible.get(id)!, "title"), description: text(visible.get(id)!, "description"),
        })),
      }) : body.creationBriefMessageId;
      const result = await createServerSupabase().rpc("create_personal_course_draft_for_brief", {
        p_owner_user_id: user.id, p_creation_brief_message_id: briefMessageId, p_goal_text: goal, p_source_course_id: sourceCourseId ?? null,
        p_target_knowledge_ids: targetKnowledgeIds,
        p_chapters: chapters.map((chapter) => ({ title: chapter.title!.trim(), knowledgeIds: chapter.knowledgeIds })),
        p_creator_metadata: creatorMetadata
      });
      const rows = dataOrThrow(result.data as Row[] | null, result.error, "Personal Course Draft creation");
      if (!rows[0]) throw new ApiError(500, "course_draft_creation_failed", "Course Draft was not created");
      json(response, 201, { courseId: text(rows[0], "course_id"), lifecycle: text(rows[0], "lifecycle"), ...(body.browserBriefId ? { briefMessageId } : {}) }); return;
    }
    const title = body.title?.trim(); const targetOutcome = body.targetOutcome?.trim();
    if (!title) throw new ApiError(400, "invalid_course", "title is required");
    const profile = await client.from("profiles").select("role").eq("id", user.id).maybeSingle();
    const profileRow = dataOrThrow(profile.data as Row | null, profile.error, "Course creation role lookup");
    if (!profileRow || !["teacher", "admin"].includes(text(profileRow, "role"))) throw new ApiError(403, "course_creation_forbidden", "Only teachers may create courses");
    const id = `course-${crypto.randomUUID()}`; const chapterId = `${id}:chapter:1`; const lessonId = `${id}:lesson:1`; const server = createServerSupabase();
    let cloned: ReturnType<typeof copyClassDraft> | undefined;
    if (body.copyFrom && body.classScoped===true) {
      const source=await server.from("courses").select("id").eq("id",body.copyFrom).eq("author_user_id",user.id).eq("class_scoped",true).maybeSingle();
      if (!source.data || source.error) throw new ApiError(404,"not_found","找不到可复制的课程");
      const draft=await server.from("course_authoring_drafts").select("payload").eq("course_id",body.copyFrom).eq("author_user_id",user.id).maybeSingle();
      dataOrThrow(draft.data,draft.error,"Copy course draft");
      if (draft.data) cloned=copyClassDraft(draft.data.payload as unknown as Parameters<typeof copyClassDraft>[0],id,title);
      if (planCPreview() && cloned) {
        await validateReferenceEdits(server, user.id, cloned.state, cloned.state);
      }
    }
    const createdAt = new Date().toISOString();
    const courseWrite = await server.from("courses").insert({ id, title, class_scoped:body.classScoped===true, description: body.description?.trim() || title, target_outcome: targetOutcome || null, accent_color: body.accentColor?.trim() || "#7d6ee7", generation_status: "draft", lifecycle: "draft", author_user_id: user.id, revision: "draft-1", created_at: createdAt, updated_at: createdAt }).select("id").maybeSingle();
    dataOrThrow(courseWrite.data as Row | null, courseWrite.error, "Course creation write");
    const curriculumWrite = await server.from("course_curricula").insert({ course_id: id, id: `${id}:curriculum`, generation_mode: "manual" }); dataOrThrow(curriculumWrite.data, curriculumWrite.error, "Curriculum creation write");
    if (body.classScoped === true) {
      if (cloned) {
        const copy=await server.from("course_authoring_drafts").insert({course_id:id,author_user_id:user.id,schema_version:2,payload:cloned,revision:1});
        if(copy.error){
          await server.from("courses").delete().eq("id",id).eq("author_user_id",user.id).eq("lifecycle","draft");
          throw new ApiError(409,"copy_failed","无法复制课程草稿，请刷新后重试。");
        }
      }
      json(response, 201, { courseId: id }); return;
    }
    const chapterWrite = await server.from("curriculum_chapters").insert({ course_id: id, id: chapterId, title: "开始设计", description: "先添加本篇章的原子 Knowledge、课件和实训。", display_order: 0, color: body.accentColor?.trim() || "#7d6ee7", outcome: targetOutcome || "" }); dataOrThrow(chapterWrite.data, chapterWrite.error, "Chapter creation write");
    const lessonWrite = await server.from("curriculum_lessons").insert({ course_id: id, id: lessonId, chapter_id: chapterId, title: "课程起点", display_order: 0 }); dataOrThrow(lessonWrite.data, lessonWrite.error, "Lesson creation write");
    json(response, 201, { courseId: id }); return;
  }
  if (request.method === "PATCH") {
    const { client, user } = await createUserSupabase(request);
    const body = request.body as { courseId?: string; lifecycle?: string; readinessDigest?: string };
    if (!body.courseId || !["draft", "published", "archived"].includes(String(body.lifecycle))) throw new ApiError(400, "invalid_course_lifecycle", "courseId and a valid lifecycle are required");
    const [profile, courseResult] = await Promise.all([
      client.from("profiles").select("role").eq("id", user.id).maybeSingle(),
      client.from("courses").select("id,lifecycle,course_type,owner_user_id,class_scoped,author_user_id").eq("id", body.courseId).maybeSingle()
    ]);
    const profileRow = dataOrThrow(profile.data as Row | null, profile.error, "Course lifecycle role lookup");
    const courseRow = dataOrThrow(courseResult.data as Row | null, courseResult.error, "Course lifecycle ownership lookup");
    if (!courseRow) throw new ApiError(404, "course_not_found", "Course not found");
    if(courseRow.class_scoped && (courseRow.author_user_id!==user.id || body.lifecycle==="published"))throw new ApiError(403,"class_publication_only","请在课程画布中向班级发布课程。");
    const manager = Boolean(profileRow && ["teacher", "admin"].includes(text(profileRow, "role")));
    const courseType = optionalText(courseRow, "course_type") ?? "standard";
    if(planCPreview() && courseType==="standard" && courseRow.author_user_id && courseRow.author_user_id!==user.id)
      throw new ApiError(403,"course_lifecycle_forbidden","请由课程作者修改发布状态。");
    const personalOwner = courseType === "personal" && optionalText(courseRow, "owner_user_id") === user.id;
    if (!(manager && courseType === "standard") && !personalOwner) throw new ApiError(403, "course_lifecycle_forbidden", "Course lifecycle permission is required");
    const server = createServerSupabase();
    if (body.lifecycle === "published") {
      await validatePersistedCourseForPublish(server, body.courseId);
      requireReviewedReadiness(await courseReadiness(server,body.courseId,false),body.readinessDigest);
    }
    const write = await server.from("courses").update({ lifecycle: body.lifecycle, generation_status: body.lifecycle === "published" ? "ready" : undefined, updated_at: new Date().toISOString() }).eq("id", body.courseId).select("id,lifecycle").maybeSingle();
    const row = dataOrThrow(write.data as Row | null, write.error, "Course lifecycle update");
    if (!row) throw new ApiError(404, "course_not_found", "Course not found");
    if (body.lifecycle === "published" && personalOwner) {
      const membership = await server.from("user_course_states").upsert({ user_id: user.id, course_id: body.courseId, is_active: true, updated_at: new Date().toISOString() });
      dataOrThrow(membership.data, membership.error, "Personal Course membership activation");
    }
    if (courseType === "standard") schedulePublishedCatalogRefresh();
    json(response, 200, { courseId: text(row, "id"), lifecycle: text(row, "lifecycle") }); return;
  }
  if (request.method !== "GET") return methodNotAllowed(response, ["GET", "POST", "PATCH"]);
  const publishCheckCourseId = typeof request.query.publishCheckCourseId === "string" ? request.query.publishCheckCourseId : undefined;
  if (publishCheckCourseId) {
    const { client, user } = await createUserSupabase(request);
    const courseResult = await client.from("courses").select("id,course_type,owner_user_id").eq("id", publishCheckCourseId).maybeSingle();
    const course = dataOrThrow(courseResult.data as Row | null, courseResult.error, "Course publish check ownership");
    if (!course || (optionalText(course, "course_type") === "personal" && optionalText(course, "owner_user_id") !== user.id)) throw new ApiError(404, "course_not_found", "Course not found");
    json(response, 200, { validation: await validatePersistedCourseForPublish(createServerSupabase(), publishCheckCourseId) });
    return;
  }
  const { client, user } = await createOptionalUserSupabase(request);
  const courseId = typeof request.query.id === "string" ? request.query.id : undefined;
  const creationBriefMessageId = typeof request.query.creationBriefMessageId === "string" ? request.query.creationBriefMessageId : undefined;
  if (creationBriefMessageId && !user) throw new ApiError(401, "authentication_required", "Authentication is required");
  const onlyPrivate = request.query.view === "private";
  if (onlyPrivate && !user) throw new ApiError(401, "authentication_required", "Authentication is required");
  const [courseRows, profileResult] = await Promise.all([
    fetchAll(client.from("courses").select("*").order("id"), "Course list"),
    user ? client.from("profiles").select("role").eq("id", user.id).maybeSingle() : { data: null, error: null },
  ]);
  const profile = dataOrThrow(profileResult.data as Row | null, profileResult.error, "Course role lookup");
  const canManage = profile && ["teacher", "admin"].includes(text(profile, "role"));
  const readableCourseRows = courseRows.filter((row) => {
    if (courseId && text(row, "id") !== courseId) return false;
    if (text(row, "course_type") === "personal") return Boolean(user && optionalText(row, "owner_user_id") === user.id);
    return text(row, "lifecycle") === "published" ? !onlyPrivate : Boolean(canManage);
  });
  if (courseId && !readableCourseRows.length) throw new ApiError(404, "course_not_found", "Course not found");
  if (onlyPrivate && !readableCourseRows.length) return json(response, 200, { courses: [] });
  const scopedIds = onlyPrivate || courseId ? readableCourseRows.map(row => text(row, "id")) : undefined;
  function selectCourseRows(table: string) {
    const query = client.from(table).select("*");
    return scopedIds ? query.in("course_id", scopedIds) : query;
  }
  const queries = await Promise.all([
    fetchAll(selectCourseRows("course_curricula").order("course_id"),"Course curricula"),
    fetchAll(selectCourseRows("curriculum_chapters").order("course_id").order("display_order").order("id"),"Course chapters"),
    fetchAll(selectCourseRows("curriculum_lessons").order("course_id").order("display_order").order("id"),"Course lessons"),
    fetchAll(selectCourseRows("curriculum_coverages").order("course_id").order("lesson_id").order("display_order").order("id"),"Course coverages"),
    fetchAll(selectCourseRows("curriculum_sequences").order("course_id").order("id"),"Course sequences"),
    fetchAll(selectCourseRows("course_assignments").order("course_id").order("display_order").order("id"),"Course assignments"),
    fetchAll(selectCourseRows("assignment_coverages").order("course_id").order("id"),"Assignment coverages"),
    fetchAll(selectCourseRows("assignment_dependencies").order("course_id").order("id"),"Assignment dependencies"),
    fetchAll(selectCourseRows("chapter_outcomes").order("course_id").order("id"),"Chapter outcomes"),
    fetchAll(selectCourseRows("assignment_outcome_compositions").order("course_id").order("id"),"Assignment outcomes"),
    fetchAll(selectCourseRows("final_projects").order("course_id").order("id"),"Final projects"),
    fetchAll(selectCourseRows("final_project_outcome_compositions").order("course_id").order("id"),"Final project outcomes"),
    fetchAll(selectCourseRows("materials").order("course_id").order("display_order").order("id"),"Course materials"),
    fetchAll(selectCourseRows("material_segments").order("course_id").order("material_id").order("display_order").order("id"),"Material segments"),
    fetchAll(selectCourseRows("material_knowledge_coverages").order("course_id").order("id"),"Material coverages"),
    fetchAll(selectCourseRows("course_target_knowledge").order("course_id").order("knowledge_id"),"Course targets")
  ]);
  const [curriculumRows, chapterRows, lessonRows, coverageRows, sequenceRows, assignmentRows, assignmentCoverageRows, assignmentDependencyRows, chapterOutcomeRows, assignmentOutcomeRows, finalProjectRows, finalProjectOutcomeRows, materialRows, segmentRows, materialCoverageRows, targetKnowledgeRows] = queries;
  const runtimes = readableCourseRows.map((courseRow) => {
    const id = text(courseRow, "id");
    const curriculumRow = curriculumRows.find((row) => text(row, "course_id") === id);
    if (!curriculumRow) {
      if (!planCPreview()) throw new Error(`Course ${id} has no curriculum`);
      // Keep other courses usable during a partial import. A direct lookup
      // must fail explicitly so resuming a brief never creates a duplicate.
      if (courseId || (creationBriefMessageId && optionalText(courseRow, "creation_brief_message_id") === creationBriefMessageId &&
          optionalText(courseRow, "owner_user_id") === user?.id)) {
        throw new ApiError(409, "course_structure_invalid", "课程结构尚不完整，暂时无法打开。");
      }
      console.warn("course_catalog_missing_curriculum", { courseId: id });
      return null;
    }
    const materials = materialRows.filter((row) => text(row, "course_id") === id).map((row) => {
      const materialId = text(row, "id");
      const path = optionalText(row, "storage_path");
      const pageCount = row.page_count == null ? undefined : number(row, "page_count");
      return {
        id: materialId, courseId: id, order: number(row, "display_order"),
        title: text(row, "title"), description: optionalText(row, "description"), type: ["pptx", "docx"].includes(text(row, "material_type")) ? "document" : text(row, "material_type"),
        source: path && pageCount ? { kind: "pdf", pageCount } : undefined,
        duration: optionalText(row, "duration"),
        segments: segmentRows.filter((segment) => text(segment, "course_id") === id && text(segment, "material_id") === materialId).map((segment) => ({
          id: text(segment, "id"), order: number(segment, "display_order"), page: segment.page == null ? undefined : number(segment, "page"),
          title: optionalText(segment, "title"), section: optionalText(segment, "section"), content: segment.content ?? undefined
        }))
      };
    });
    return {
      course: { id, classScoped: courseRow.class_scoped === true, authorUserId: optionalText(courseRow,"author_user_id"), title: text(courseRow, "title"), subtitle: optionalText(courseRow, "subtitle"), description: text(courseRow, "description"), targetOutcome: optionalText(courseRow, "target_outcome"), accentColor: optionalText(courseRow, "accent_color"), generationStatus: text(courseRow, "generation_status"), lifecycle: text(courseRow, "lifecycle"), courseType: (optionalText(courseRow, "course_type") ?? "standard"), ownerUserId: optionalText(courseRow, "owner_user_id"), sourceCourseId: optionalText(courseRow, "source_course_id"), creationBriefMessageId: optionalText(courseRow, "creation_brief_message_id"), creatorMetadata: courseRow.creator_metadata ?? undefined, createdAt: optionalText(courseRow, "created_at"), updatedAt: optionalText(courseRow, "updated_at") },
      curriculum: { id: text(curriculumRow, "id"), courseId: id, generationMode: text(curriculumRow, "generation_mode"), requestedChapterCount: curriculumRow.requested_chapter_count == null ? undefined : number(curriculumRow, "requested_chapter_count"), sourceStructureId: optionalText(curriculumRow, "source_structure_id") },
      chapters: chapterRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, title: text(row, "title"), description: text(row, "description"), order: number(row, "display_order"), color: text(row, "color"), outcome: text(row, "outcome") })),
      lessons: lessonRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, chapterId: text(row, "chapter_id"), title: text(row, "title"), order: number(row, "display_order") })),
      curriculumCoverages: coverageRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, lessonId: text(row, "lesson_id"), nodeId: text(row, "node_id"), role: text(row, "role"), order: number(row, "display_order") })),
      curriculumSequences: sequenceRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, sourceLessonId: text(row, "source_lesson_id"), targetLessonId: text(row, "target_lesson_id") })),
      assignments: assignmentRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, order: number(row, "display_order"), title: text(row, "title"), description: text(row, "description"), requirements: row.requirements, expectedOutput: text(row, "expected_output"), acceptanceCriteria: row.acceptance_criteria, mode: text(row, "mode"),
        ...(planCPreview() ? {completionCriterion:row.completion_criterion ?? undefined,pointPlacement:row.point_placement ?? undefined,
          outputContract:row.output_contract ?? undefined,classPractice:row.practice_settings ?? undefined} : {}),
        workflowTemplateId: optionalText(row, "workflow_template_id"), workflowInput: row.workflow_input ?? undefined, estimatedMinutes: row.estimated_minutes == null ? undefined : number(row, "estimated_minutes"), projectContribution: optionalText(row, "project_contribution"), experience: row.experience ?? undefined, routePresentation: row.route_presentation ?? undefined, inheritedOutputs: row.inherited_outputs ?? [], dependencyRationale: optionalText(row, "dependency_rationale") })),
      assignmentCoverages: assignmentCoverageRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), assignmentId: text(row, "assignment_id"), nodeId: text(row, "node_id"), role: text(row, "role"), required: Boolean(row.required) })),
      assignmentDependencies: assignmentDependencyRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, sourceAssignmentId: text(row, "source_assignment_id"), targetAssignmentId: text(row, "target_assignment_id"), strength: text(row, "strength") })),
      chapterOutcomes: chapterOutcomeRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, chapterId: text(row, "chapter_id"), title: text(row, "title") })),
      assignmentOutcomeCompositions: assignmentOutcomeRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), assignmentId: text(row, "assignment_id"), outcomeId: text(row, "outcome_id") })),
      finalProjects: finalProjectRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, title: text(row, "title"), description: text(row, "description") })),
      finalProjectOutcomeCompositions: finalProjectOutcomeRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), finalProjectId: text(row, "final_project_id"), outcomeId: text(row, "outcome_id") })),
      materials,
      materialKnowledgeCoverages: materialCoverageRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), materialId: text(row, "material_id"), segmentId: text(row, "segment_id"), nodeId: text(row, "node_id"), role: text(row, "role") })),
      targetKnowledge: targetKnowledgeRows.filter((row) => text(row, "course_id") === id).map((row) => ({ courseId: id, nodeId: text(row, "knowledge_id"), required: Boolean(row.required) })),
      revision: text(courseRow, "revision")
    };
  }).filter(runtime => runtime !== null);
  if (courseId) {
    const runtime = runtimes.find((item) => item.course.id === courseId);
    if (!runtime) throw new ApiError(404, "course_not_found", "Course not found");
    json(response, 200, { course: runtime });
    return;
  }
  if (creationBriefMessageId) {
    const ownedRow = readableCourseRows.find((row) => optionalText(row, "creation_brief_message_id") === creationBriefMessageId && optionalText(row, "owner_user_id") === user!.id);
    const runtime = ownedRow ? runtimes.find((item) => item.course.id === text(ownedRow, "id")) : undefined;
    if (!runtime) {
      json(response, 200, { course: null, courseId: null, lifecycle: null });
      return;
    }
    json(response, 200, { course: runtime, courseId: runtime.course.id, lifecycle: runtime.course.lifecycle });
    return;
  }
  json(response, 200, { courses: runtimes });
});
