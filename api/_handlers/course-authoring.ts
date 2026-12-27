import {checkedPracticeLinks} from "../_lib/practiceLinks.js";
import type {SavedCourseDraft} from "../_lib/classPractice.js";
import {authorPracticeSource} from "../_lib/editionPractice.js";
import {courseAuthor,unavailableDraft} from "../_lib/courseAuthoringScope.js";
import {maintainedText,textEdit,unavailableMaintenance} from "../_lib/classTextMaintenance.js";
import { previewDraft,requireDraftFormat,writeCourseDraft } from "../_lib/courseDraftWrite.js";
import { checkPinnedCourseMicro,readCourseMicroPaths } from "../_lib/issuedPlatformMicro.js";
import {buildCourseRelease} from "../_lib/courseRelease.js";
import { hasUnmarkedPractice, pinDraftCriteria, platformTasks, readDraftCriteria } from "../_lib/platformTasks.js";
import { planCPreview } from "../_lib/planCPreview.js";
import { publishedBase, validateReferenceEdits } from "../_lib/courseReferences.js";
import type { CourseAuthoringDraftState } from "../../src/features/course/authoring/courseAuthoringDraft.js";
import { schedulePublishedCatalogRefresh } from "../_lib/refreshPublishedCatalog.js";
import { checkPracticeActionConflict } from "../_lib/practiceActionConflict.js";
import { courseEditConflict, courseReadiness, requireReviewedReadiness } from "../_lib/courseReadiness.js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createServerSupabase, createUserSupabase } from "../_lib/supabase.js";
import { ApiError, handleApi, json, methodNotAllowed } from "../_lib/http.js";
import { readCourseActivityGaps, suggestCourseActivities } from "../_lib/courseActivityProposals.js";
import { allRows, dataOrThrow } from "../_lib/query.js";

type Row = Record<string, unknown>;
const text = (row: Row, key: string) => String(row[key]);

function rpcRows(result: { data: unknown; error: any }, operation: string) {
  checkPracticeActionConflict(result.error);
  if (result.error?.code === "42501") throw unavailableDraft();
  if (result.error?.code === "PT409" && result.error.message==="preview_draft") throw previewDraft();
  if (result.error?.code === "PT409") throw courseEditConflict(result.error.message);
  if (result.error?.code === "40001") throw new ApiError(409, "authoring_draft_conflict", "The draft changed in another session. Reload before saving again.");
  if (result.error?.code === "P0002") throw new ApiError(404, "authoring_draft_not_found", "The requested Course draft does not exist");
  return dataOrThrow(result.data as Row[] | null, result.error, operation);
}

async function requireTeacher(request: VercelRequest) {
  const { user } = await createUserSupabase(request);
  const server = createServerSupabase();
  const result = await server.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const profile = dataOrThrow(result.data as Row | null, result.error, "Authoring role lookup");
  if (!profile || !["teacher", "admin"].includes(text(profile, "role"))) throw new ApiError(403, "authoring_forbidden", "你已没有课程管理权限，请返回首页。");
  return { user, server };
}

function assertDraftShape(courseId: string, state: unknown, previewRuntime: unknown) {
  if (!state || typeof state !== "object" || Array.isArray(state) || !previewRuntime || typeof previewRuntime !== "object" || Array.isArray(previewRuntime)) throw new ApiError(400, "invalid_authoring_draft", "A draft state and preview runtime are required");
  const draft = state as Record<string, unknown>;
  const preview = previewRuntime as { course?: { id?: unknown }; chapters?: unknown; lessons?: unknown };
  if (draft.courseId !== courseId || draft.schemaVersion !== 2 || preview.course?.id !== courseId) throw new ApiError(400, "invalid_authoring_draft", "Draft identity does not match the Course");
  if (!Array.isArray(preview.chapters) || !Array.isArray(preview.lessons)) throw new ApiError(400, "invalid_authoring_preview", "Preview runtime is incomplete");
}

async function readAuthoringDraftPayload(server:ReturnType<typeof createServerSupabase>,courseId:string,expectedRevision:number,actor:string) {
  const result=await server.from("course_authoring_drafts").select("revision,payload").eq("course_id",courseId).eq("author_user_id",actor).maybeSingle();
  const row=dataOrThrow(result.data as Row|null,result.error,"Authoring draft publish lookup");
  if(!row)throw new ApiError(404,"authoring_draft_not_found","The requested Course draft does not exist");
  if(row.revision!==expectedRevision) throw new ApiError(409,"authoring_draft_conflict","草稿已变化，请刷新后重新检查。");
  return row.payload as Record<string,unknown>;
}

function assertPublishablePreview(payload:Record<string,unknown>) {
  const runtime=payload.previewRuntime as Record<string,unknown>|undefined;
  const chapters=runtime?.chapters; const lessons=runtime?.lessons; const coverages=runtime?.curriculumCoverages;
  if(!Array.isArray(chapters)||!chapters.length||!Array.isArray(lessons)||!lessons.length||!Array.isArray(coverages)||!coverages.length) {
    throw new ApiError(422,"course_learning_route_required","A Published Course requires a Chapter, Lesson, and Knowledge route");
  }
}

async function assertPublishedH5PReferences(server:ReturnType<typeof createServerSupabase>,payload:Record<string,unknown>) {
  const state=payload.state as Record<string,unknown>|undefined;
  if(state?.microPathsEdited!==true)return;
  const refs=new Set<string>();
  for(const path of Array.isArray(state.microPaths)?state.microPaths:[])for(const unit of Array.isArray((path as Row).units)?(path as Row).units as unknown[]:[])for(const step of Array.isArray((unit as Row).steps)?(unit as Row).steps as unknown[]:[]) {
    const interaction=(step as Row).interaction as Row|undefined;if(interaction?.type==="h5p"&&typeof interaction.contentRef==="string")refs.add(interaction.contentRef);
  }
  if(!refs.size)return;
  const contents=await server.from("h5p_contents").select("id").in("id",[...refs]).eq("status","published");
  const rows=dataOrThrow(contents.data as Row[]|null,contents.error,"Authoring H5P references lookup"); const found=new Set(rows.map((item)=>text(item,"id")));
  const missing=[...refs].filter((id)=>!found.has(id));if(missing.length)throw new ApiError(422,"h5p_content_unavailable",`Published H5P content is unavailable: ${missing.join(", ")}`);
}

export default handleApi(async (request: VercelRequest, response: VercelResponse) => {
  const courseId = typeof request.query.courseId === "string" ? request.query.courseId : undefined;
  if (!courseId) throw new ApiError(400, "course_id_required", "courseId is required");
  response.setHeader("Cache-Control","private, no-store");
  const { user, server } = await requireTeacher(request);
  const author=await courseAuthor(server,user.id,courseId);
  if(planCPreview() && !author){
    if(request.method==="PUT"){
      const input=textEdit.safeParse(request.body);
      if(!input.success)throw unavailableMaintenance();
      const {maintenance,expectedRevision}=input.data;
      json(response,200,await writeCourseDraft(server,courseId,user.id,{maintenance},expectedRevision));
      return;
    }
    if(request.method!=="GET")throw unavailableMaintenance();
    const check=request.query.view==="access";
    const [current]=await maintainedText(server,user.id,courseId,!check);
    if(!current)throw unavailableMaintenance();
    json(response,200,check ? current.authority : {
      authority:current.authority,draft:null,baseMicroPaths:[],localText:{title:current.title,points:current.points},
    });
    return;
  }
  if(!author)throw unavailableDraft();
  const archived=author.lifecycle==="archived";
  const authority={actor:user.id,courseId,courseRevision:author.revision,canEdit:!(archived && author.class_scoped),canPublish:!archived};
  if (request.method==="GET" && request.query.view==="access"){
    json(response,200,{...authority,draftRevision:author.draft_revision});
    return;
  }
  if ((!authority.canEdit || (request.method==="POST" && !authority.canPublish)) && request.method!=="GET")
    throw new ApiError(409,"course_archived","课程已归档，请先恢复为草稿后再编辑。");

  if (request.method === "POST" && ["bound-rubric","reword-rubric"].includes(request.body?.action)) {
    const {assignmentId,action,id,version,previous,next}=request.body;
    if(typeof assignmentId!=="string")throw new ApiError(400,"assignment_required","请选择作业。");
    if(action==="bound-rubric"){
      const rows=await server.from("personal_learning_goal_criteria").select("criterion_id,criterion_version,rubric_text")
        .eq("course_id",courseId).eq("assignment_id",assignmentId).order("position");
      json(response,200,{items:dataOrThrow(rows.data,rows.error,"读取已确认量规")});return;
    }
    if (typeof previous!=="string" || typeof next!=="string" || typeof id!=="string" || !Number.isInteger(version))
      throw new ApiError(400,"invalid_rubric","请选择标准并填写新表述。");
    const result=await server.rpc("reword_bound_rubric",{p_actor:user.id,p_course:courseId,p_assignment:assignmentId,p_id:id,p_version:version,p_previous:previous,p_next:next});
    if(result.error)throw new ApiError(409,"rubric_changed","量规已变化或文字重复，请重新读取。");
    json(response,200,{updated:true});return;
  }
  if (request.method === "POST" && ["activity-gaps","suggest-activities","publish-activities"].includes(request.body?.action)) {
    const course = await server.from("courses").select("id").eq("id",courseId).eq("course_type","standard").eq("lifecycle","published").maybeSingle();
    if (!dataOrThrow(course.data,course.error,"Teaching course")) throw new ApiError(404,"course_not_available","课程当前不可用");
    if (request.body.action === "activity-gaps") {
      json(response,200,{standards:await readCourseActivityGaps(server,courseId)}); return;
    }
    if (request.body.action === "suggest-activities") {
      const {id,version}=request.body;
      if (typeof id !== "string" || !Number.isSafeInteger(version)) throw new ApiError(400,"invalid_standard","请选择有效标准");
      json(response,200,await suggestCourseActivities(server,user.id,courseId,id,version)); return;
    }
    const result=await server.rpc("apply_course_activity_proposal",{p_actor:user.id,p_id:request.body.proposalId,p_course:courseId});
    if (result.error) throw new ApiError(409,"proposal_unavailable","建议或标准已改变，请重新检查");
    json(response,200,{added:result.data});return;
  }
  if (request.method === "GET") {
    const [result, baseMicroPaths] = await Promise.all([
      server.from("course_authoring_drafts").select("payload,revision,updated_at").eq("course_id", courseId).eq("author_user_id",user.id).maybeSingle(),
      readCourseMicroPaths(server, courseId).then(paths=>planCPreview() ? paths.filter(path=>path.status!=="archived") : paths)
    ]);
    const row = dataOrThrow(result.data as Row | null, result.error, "Authoring draft read");
    if (!row) {
      const practiceSource=planCPreview() && author.author_user_id===user.id && author.course_type==="standard" &&
        !author.class_scoped && !archived && author.revision
        ? await authorPracticeSource(server,user.id,courseId,author.revision) : undefined;
      json(response,200,{draft:null,baseMicroPaths,authority,practiceSource});
      return;
    }
    const stored=row.payload as Record<string,unknown>;
    requireDraftFormat(stored);
    const payload=author.class_scoped || planCPreview()?readDraftCriteria(stored):stored;
    json(response, 200, { draft: { state: payload.state, previewRuntime: payload.previewRuntime, revision: Number(row.revision), updatedAt: text(row, "updated_at") }, baseMicroPaths, authority });
    return;
  }

  if (request.method === "PUT") {
    const body = request.body as { state?: unknown; previewRuntime?: unknown; expectedRevision?: unknown };
    const expectedRevision = Number(body.expectedRevision);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw new ApiError(400, "invalid_authoring_revision", "expectedRevision is required");
    assertDraftShape(courseId, body.state, body.previewRuntime);
    const checkRefs = author.class_scoped && planCPreview();
    const platformPreview = !author.class_scoped && planCPreview();
    if (platformPreview && (body.state as CourseAuthoringDraftState).openChapterIds !== undefined)
      throw new ApiError(422,"class_chapter_scope","仅班级课程可以设置开放章节，请在平台课程中移除该配置后再保存。");
    const raw = { state: body.state, previewRuntime: body.previewRuntime, ...(checkRefs ? {classPointVersion:1} : platformPreview && author.course_type==="standard" && author.author_user_id===user.id ? {platformPointVersion:1} : {}) };
    const currentResult = await server.from("course_authoring_drafts").select("revision,payload").eq("course_id", courseId).eq("author_user_id",user.id).maybeSingle();
    const current = dataOrThrow(currentResult.data as Row | null, currentResult.error, "Authoring draft revision lookup");
    requireDraftFormat(current?.payload);
    if (author.class_scoped && !checkRefs &&
      ((current?.payload as {classPointVersion?:number}|undefined)?.classPointVersion===1 ||
        (body.state as CourseAuthoringDraftState).openChapterIds!==undefined))
      throw new ApiError(409,"preview_draft","预览版草稿只能在预览版中保存。");
    const requested=body.state as CourseAuthoringDraftState;
    const prior=(current?.payload as {state?:CourseAuthoringDraftState}|undefined)?.state;
    const revision=requested.baseRevision??prior?.baseRevision;
    const base=platformPreview && author.course_type==="standard" && !archived
      ? await publishedBase(server,courseId,revision,author.lifecycle==="draft"?user.id:undefined) : undefined;
    const firstDraft=!current && author.lifecycle==="draft" && !revision && !base;
    // A catalog import or reactivation may already have course tasks even
    // though the author has never created an overlay for this course.
    const existing=(platformPreview || author.class_scoped) && firstDraft && hasUnmarkedPractice(raw.previewRuntime)
      ? (await allRows(server.from("course_assignments").select("id,completion_criterion").eq("course_id",courseId)
        .order("id"),"Existing practice terms")).map(a=>({id:String(a.id),completionCriterion:a.completion_criterion}))
      : [];
    const payload=author.class_scoped || platformPreview
      ? pinDraftCriteria(raw,current?.payload,revision?base?.map:undefined,firstDraft,existing) : raw;
    const previous=prior??base?.state;
    if(previous?.baseRevision && requested.baseRevision && requested.baseRevision!==previous.baseRevision)
      throw new ApiError(409,"authoring_draft_conflict","草稿基版已变化，请重新核对。");
    if (Number(current?.revision ?? 0) !== expectedRevision)
      throw new ApiError(409,"authoring_draft_conflict","草稿已变化，请重新打开后再保存。");
    if (checkRefs || platformPreview) {
      const hasSources = Object.keys(requested.pointReferences ?? {}).length > 0 ||
        Object.keys(previous?.pointReferences ?? {}).length > 0 ||
        requested.addedKnowledgeCandidates?.some(candidate => candidate.copiedFrom);
      if (platformPreview && hasSources && author.author_user_id !== user.id)
        throw new ApiError(403,"reference_owner","仅课程作者可确认学习点引用。");
      if (checkRefs || requested.pointReferences !== undefined || hasSources || requested.addedKnowledgeNodeIds?.length) {
        const positions = (body.previewRuntime as {curriculumCoverages?:{nodeId:string}[]}).curriculumCoverages;
        if (!Array.isArray(positions)) throw new ApiError(400,"invalid_positions","课程位置不完整。");
        await validateReferenceEdits(server,user.id,requested,previous,
          platformPreview ? new Set(positions.map(c=>c.nodeId)) : undefined,
          checkRefs ? "class" : "draft");
        if(platformPreview && author.course_type==="standard")
          await checkPinnedCourseMicro(server,requested,previous);
      }
    }
    const move=checkedPracticeLinks(payload as SavedCourseDraft,current?.payload as SavedCourseDraft|undefined,
      base?.state,request.body.practiceMove,checkRefs || platformPreview && author.course_type==="standard" &&
      author.author_user_id===user.id && !archived);
    const saved=move ? {...payload,practiceMove:move} : payload;
    json(response, 200, await writeCourseDraft(server,courseId,user.id,saved,expectedRevision));
    return;
  }

  if (request.method === "POST") {
    if(author.class_scoped)throw new ApiError(422,"class_publication_only","请在课程画布中发布到班级。");
    const expectedRevision = Number((request.body as { expectedRevision?: unknown }).expectedRevision);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) throw new ApiError(400, "invalid_authoring_revision", "A saved draft revision is required");
    const payload=await readAuthoringDraftPayload(server,courseId,expectedRevision,user.id);
    requireDraftFormat(payload);
    if((payload.state as CourseAuthoringDraftState)?.addedKnowledgeCandidates?.some(c=>c.replacedCoverageIds?.length || c.copiedFrom)
        && !(planCPreview() && author.course_type==="standard" && author.author_user_id===user.id && request.body.confirmPublicCopies===true))
      throw new ApiError(409,"private_class_copy","本课含私有副本，请核对并确认是否将当前内容作为新的公开学习点发布。");
    assertPublishablePreview(payload);
    const prepared = planCPreview() && author.course_type==="standard"
      ? await buildCourseRelease(server,user.id,courseId,"public",expectedRevision) : undefined;
    const tasks = planCPreview() ? prepared?.projectionTasks ?? platformTasks(payload.previewRuntime) : undefined;
    await assertPublishedH5PReferences(server,payload);
    requireReviewedReadiness(await courseReadiness(server,courseId,true,expectedRevision,prepared,user.id),request.body.readinessDigest);
    const args={p_course_id:courseId,p_expected_revision:expectedRevision};
    const result = planCPreview()
      ? await server.rpc(prepared?.publicCopy?"publish_public_copies":"publish_platform_tasks",{...args,...(prepared?.publicCopy?{p_copy:prepared.publicCopy}:{}),p_actor:user.id,p_tasks:tasks,...(prepared?{p_map:prepared.map,p_review_tasks:prepared.tasks}:{})})
      : await server.rpc("publish_owned_course_draft",{...args,p_actor:user.id});
    const rows = rpcRows(result, "Course publish");
    if (!rows[0]) throw new ApiError(500, "course_publish_failed", "Course was not published");
    schedulePublishedCatalogRefresh();
    json(response, 200, { revision: text(rows[0], "revision"), published: true });
    return;
  }
  return methodNotAllowed(response, ["GET", "PUT", "POST"]);
});
