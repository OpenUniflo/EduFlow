import {deliveryNames,namesakeLabels,taskChoiceLabel} from "../../src/features/course/classroom/labels.js";
import {authoringCatalog,namedCourseAuthor} from "../_lib/courseAuthoringScope.js";
import {reviewText,validClassCriteria} from "../../src/shared/learning/reviewDecision.js";
import {saveClassReview} from "../_lib/reviewDecision.js";
import {allowedPracticePoints} from "../_lib/practicePlacement.js";
import {learnerEdition} from "../_lib/platformEdition.js";
import {checkOutputUse,requireInputs,submittedBindings,UnavailableInputVersion} from "../_lib/outputOperation.js";
import {fetchNavigationRowsByChunks} from "../_lib/rowChunks.js";
import {receiptReview,practiceConflict,deliveryActions} from "../../src/shared/learning/practiceLifecycle.js";
import { buildCourseRelease as draft, templateIssue, safePack, ownPack } from "../_lib/courseRelease.js";
import {orderedCourseMap,teachingTaskOrder,type ClassCourseMap} from "../../src/features/course/classroom/courseMap.js";
import {requirePublishedCourse} from "../_lib/courseMembership.js";
import {teachingPreview} from "../_lib/teachingPreview.js";
import {releaseFields,releaseRule,frozenPracticeEdition,type FrozenRelease} from "../_lib/classPracticeTerms.js";
import { readGlobalCopyPaths,readTeachingPaths } from "../_lib/issuedPlatformMicro.js";
import { practiceReceiptSummary } from "../_lib/practiceContext.js";
import {missingOutput,platformOutputTask,readPlatformPractice} from "../_lib/platformOutputs.js";
import { courseDirectory,classMentions } from "../_lib/courseDirectory.js";
import { replayLimit,replayObject } from "../../src/features/assistant/replayObjects.js";
import { assistantReferences } from "../_lib/assistantReferences.js";
import { directoryContext } from "../_lib/directoryContext.js";
import { classSelection, readAssistantClasswork } from "../_lib/assistantClassroom.js";
import { type DB, data, missing, browserReviewPolicy, issuedTaskComplete, latestReceipts, releaseFor, issuedTasks, authorizedDelivery, canStartIssuedPoints, deliveryFor, studentCatalog } from "../_lib/classStudent.js";
import { outputDeliveries,outputProjection,platformUses,type OutputSummary } from "../../src/features/course/learningPoints/outputConnections.js";
import { matchesSource,selfPort } from "../../src/features/course/learningPoints/outputContract.js";
import { readOutputSnapshot,selfInputSnapshot } from "../../src/features/course/learningPoints/outputSnapshot.js";
import { readClassMapPage } from "../_lib/classMapPoints.js";
import {activePointScope} from "../../src/features/course/classroom/issuedPractice.js";
import { classPointProgress } from "../_lib/classPointProgress.js";
import { reusablePoints } from "../_lib/courseReferences.js";
import {maintainedText} from "../_lib/classTextMaintenance.js";
import { planCPreview } from "../_lib/planCPreview.js";
import { issuedMicroVersion, originalKnowledgeRequirements, courseAccessForStudent, readCourseAccess } from "../_lib/classCourseAccess.js";
import { releaseIssueMessage } from "../../src/features/course/learningPoints/dependencies.js";
import {remapDocuments} from "../../src/features/workflow/domain/v2/workflowPackage.js";
import { deploymentFeatures } from "../_lib/runtime.js";
import { requireAnswerWork } from "../_lib/linkedAnswer.js";
import { readWorkArtifact, type WorkArtifact } from "../../src/features/course/classroom/workArtifact.js";
import {projectedDelivery} from "../../src/features/course/practice/resultContract.js";
import {checkSelectedSubmission,selectedReceipt} from "../../src/features/course/practice/resultDelivery.js";
import { definitionConfirmation } from "../../src/features/course/practice/definitionDelivery.js";
import { satisfiesReceipt } from "../../src/shared/learning/assignmentCompletion.js";
import {classRounds} from "../_lib/classRounds.js";
import {teachingIssues} from "../../src/features/course/classroom/simulationIssues.js";
import {allRows} from "../_lib/query.js";
import {createHash} from 'node:crypto';
import {checkFiles} from "./workflowFiles.js";
import {refs} from "../../src/features/workflow/domain/v2/files.js";
import {publicTask} from "../../src/features/course/classroom/assessment.js";
import { listOwnClassReceipts, receiptRounds } from "../_lib/classReceipts.js";
import { issuedCourseMap, masteredClassKnowledge, acquiredClassKnowledge, readClassCourseGraph, legacyRequiredPoints, readClassKnowledgeStatuses } from "../_lib/classCourseGraph.js";
import { z } from "zod";
import { handleApi, ApiError, json, methodNotAllowed } from "../_lib/http.js";
import { createServerSupabase, createUserSupabase } from "../_lib/supabase.js";
import {
  buildClassTasks,
  readAnswerArtifact,

  type SavedCourseDraft,
} from "../_lib/classPractice.js";
import type {
  PracticeTask,
  PracticeClass,
  PracticeGroup,
  PracticeRun,
} from "../../src/features/course/classroom/model.js";

function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new ApiError(
      422,
      "invalid_class_input",
      "请检查必填信息、人数与测试案例。",
    );
  return result.data;
}
const uuid = z.uuid(),
  ids = z.array(uuid).max(1000),
  text = z.string().trim().min(1).max(180);
const receiptFields = "id,delivery_id,created_at,status,metrics,feedback,withdrawn_at,withdrawal_source";
type ReceiptRow = Record<string, unknown>;
function selectedRun(runs: PracticeRun[], workflowId: string) {
  const matching = runs.filter(
    (run) => run?.document?.definition?.workflowId === workflowId,
  );
  matching.sort((left, right) => {
    const revision =
      right.document.definition.revision - left.document.definition.revision;
    if (revision) return revision;
    return Date.parse(right.finishedAt) - Date.parse(left.finishedAt);
  });
  return matching[0];
}
async function readOutputSummary(db:DB,actor:string,course:string,revision:string,
  issued?:{access:string;deliveries:string[]}) {
  // The server selects the permitted deliveries. SQL rechecks ownership,
  // course edition and both ends of each use in one statement.
  const summary=data(await db.rpc("course_output_summary",{
    p_actor:actor,p_course:course,p_revision:revision,
    p_access:issued?.access??null,p_deliveries:issued?.deliveries??null,
  })) as OutputSummary|null;
  return summary??undefined;
}
async function ownedClasses(db: DB, actor: string): Promise<PracticeClass[]> {
  return data(await db.rpc("classwork_teacher_classes", { p_actor: actor }));
}
function brief(requirements: PracticeTask) {
  const { starter, ...task } = publicTask({...requirements,cases:requirements.cases??[]});
  // Missing fields on old releases stay absent from the evaluation basis.
  // A safe display shape must not fill them in from the current draft.
  return {...task,title:reviewText(task.title)?task.title:"未记录原题面",inputSchema:task.inputSchema ?? starter?.root.definition.inputSchema,
    materials:task.materials??[],requirements:task.requirements??[],
    acceptanceCriteria:validClassCriteria(task.acceptanceCriteria)?task.acceptanceCriteria:[]};
}
async function requireTeacher(db:DB,actor:string){
  const role=data(await db.from("profiles").select("role").eq("id",actor).maybeSingle())?.role;
  if(role!=="teacher" && role!=="admin")throw missing();
}
async function requireClassOwner(db:DB,actor:string,classId:string){
  if (
    !data(
      await db
        .from("teaching_classes")
        .select("id")
        .eq("id", classId)
        .eq("teacher_id", actor)
        .maybeSingle(),
    )
  )
    throw missing();
}
// Only resolve collisions from releases already authorized for this picker.
// Distinguish historical versions with the frozen brief, never today's draft.
async function issuedTaskLabels<T>(db:DB,actor:string,tags:Map<T,string>,releaseId:(task:T)=>string) {
  const rows=await fetchNavigationRowsByChunks([...tags.keys()].map(releaseId),batch=>
    db.from("class_task_releases")
      .select("id,description:requirements->>description,mode:requirements->>mode,workflowTemplateId:requirements->>workflowTemplateId,teaching_classes!inner(teacher_id)")
      .eq("teaching_classes.teacher_id",actor).in("id",batch).order("id"),"Read issued task labels");
  const byRelease=new Map(rows.map(row=>[String(row.id),row]));
  return (task:T,title:string)=>{
    const tag=tags.get(task);
    if(!tag)return title;
    const brief=byRelease.get(releaseId(task));
    if(!brief)throw missing();
    return taskChoiceLabel(title,tag,brief);
  };
}
async function ownedRelease(db: DB, actor: string, id: string) {
  const r = await releaseFor(db, id);
  await requireClassOwner(db,actor,r.class_id);
  return r;
}
async function ownedClassSubmission(db: DB, actor: string, id: string) {
  const submission = data(
    await db
      .from("class_task_submissions")
      .select("id,delivery_id")
      .eq("id", id)
      .maybeSingle(),
  ) as { id: string; delivery_id: string } | null;
  if (!submission) throw missing();
  const delivery = data(
    await db
      .from("visible_class_deliveries")
      .select("student_id,release_id")
      .eq("id", submission.delivery_id)
      .maybeSingle(),
  ) as { student_id: string; release_id: string } | null;
  if (!delivery || delivery.student_id !== actor) throw missing();
  const release = data(
    await db
      .from("class_task_releases")
      .select("class_id")
      .eq("id", delivery.release_id)
      .maybeSingle(),
  ) as { class_id: string } | null;
  if (!release) throw missing();
  const member = data(
    await db
      .from("teaching_class_members")
      .select("class_id")
      .eq("class_id", release.class_id)
      .eq("student_id", actor)
      .maybeSingle(),
  );
  if (!member) throw missing();
  return { submissionId: submission.id, deliveryId: submission.delivery_id };
}
function classReview(task:{title:unknown;acceptanceCriteria:unknown}|undefined,current:boolean,submission:{withdrawn_at?:unknown;status:unknown}){
  return receiptReview({scope:"class",current,withdrawnAt:submission.withdrawn_at,status:String(submission.status),
    hasQuestion:reviewText(task?.title),
    criteria:task?.acceptanceCriteria,resultAvailable:["submitted","needs_revision","accepted"].includes(String(submission.status))});
}

function receiptHistory(db:DB,delivery:string){
  return allRows(db.from("class_task_submissions")
    .select("id,created_at,status,withdrawn_at,withdrawal_source")
    .eq("delivery_id",delivery).order("created_at",{ascending:false}).order("id",{ascending:false}),
    "Receipt history");
}
async function rowsFor(db: DB, round: string, releases: Map<string,PracticeTask>) {
  const ds=await allRows(db.from("class_task_deliveries")
    .select("id,release_id,started_at,profiles!inner(display_name),class_task_releases!inner(draft_revision)")
    .eq("round_id",round).order("id"),"Class roster");
  const ids=ds.map(d=>String(d.id));
  const [receipts,versions]=await Promise.all([
    latestReceipts(db,ids,true),
    fetchNavigationRowsByChunks(ids,part=>db.from("class_task_submissions")
      .select("id,delivery_id,created_at,status").in("delivery_id",part).is("withdrawn_at",null)
      .order("created_at",{ascending:false}).order("id",{ascending:false}),"Class receipt history"),
  ]);
  const byDelivery=new Map<string,ReceiptRow[]>();
  for(const row of versions){
    const delivery=String(row.delivery_id);
    if(!byDelivery.has(delivery))byDelivery.set(delivery,[]);
    byDelivery.get(delivery)!.push(row);
  }
  return ds.map(d=>{
    const task=releases.get(String(d.release_id));
    const [current,...history]=byDelivery.get(String(d.id))??[];
    const latest=receipts.get(String(d.id));
    if(latest?.id!==current?.id)throw new ApiError(409,"class_roster_changed","提交已更新，请重新读取名单。");
    return {
      id:d.id,student:(d.profiles as {display_name:string}).display_name,
      version:(d.class_task_releases as {draft_revision:number}).draft_revision,started:!!d.started_at,
      latest:latest?{...latest,review:classReview(task,true,latest)}:null,
      versions:history.map(row=>({...row,review:classReview(task,false,{status:row.status})})),
    };
  });
}
export default handleApi(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const preview = planCPreview();
  const { user,client } = await createUserSupabase(req),
    db = createServerSupabase(),
    actor = user.id;
  const op = req.query.action,
    b = req.body ?? {};
  const posts = ["assistant-references","open-platform-outputs","save-output","save-input","revoke-output","reading-tick","complete-reading","pin-workflow","check-case","resolve","save-class", "publish", "reissue", "start", "submit", "review", "withdraw"];
  if (req.method !== (posts.includes(String(op)) ? "POST" : "GET"))
    return methodNotAllowed(
      res,
      posts.includes(String(op)) ? ["POST"] : ["GET"],
    );
  if (
    ![
      "counts",
      "mine","course-directory","assistant-references","directory-context","platform-connections","class-mentions","assistant-context","platform-context",
      "my-receipts",
      "own-workflow",
      "course-map",
      "map-points",
      "reading-tick","complete-reading",
      "delivery",
      "start",
      "submit",
      "withdraw",
      "own-submission",
      "open-platform-outputs","outputs","save-output","save-input","revoke-output",
    "check-case",
    ].includes(String(op))
  ) {
    await requireTeacher(db,actor);
  }
  if (op==="map-points") {
    const offset=parse(z.coerce.number().int().min(0).max(2147483500),req.query.offset??0);
    json(res,200,preview ? {learningPoints:true,...await readClassMapPage(db,actor,offset)} : {learningPoints:false,points:[]});
    return;
  }
  if (op==="complete-reading" || op==="reading-tick") {
    if (!preview) throw missing();
    if("courseId" in Object(b)) {
      const input=parse(z.object({courseId:text,revision:text,pointId:text,
        token:op==="reading-tick"?uuid.optional():z.never().optional()}).strict(),b);
      const edition=await learnerEdition(client,actor,input.courseId);
      if(!edition || edition.revision!==input.revision ||
        !edition.course_map?.chapters.some(ch=>ch.nodes.some(n=>n.id===input.pointId && n.readingRequired)))throw missing();
      if(!(await allowedPracticePoints(client,actor,input.courseId)).has(input.pointId))
        throw new ApiError(409,"reading_locked","请先满足学习点的前置要求。");
      const result=await db.rpc("platform_reading",{p_actor:actor,p_course:input.courseId,p_revision:edition.revision,
        p_point:input.pointId,p_token:input.token??null,p_confirm:op==="complete-reading"});
      if(result.error?.code==="PT409") throw new ApiError(409,"reading_time","请达到最低阅读时长后再确认。");
      json(res,200,data(result));return;
    }
    const input=parse(z.object({accessId:z.string().startsWith("access-"),pointId:text,token:op==="reading-tick"?uuid.optional():z.never().optional()}).strict(),b);
    const accessId=parse(uuid,input.accessId.slice(7));
    const grant=await readCourseAccess(db,actor,accessId);
    if (!grant) throw missing();
    if (!await canStartIssuedPoints(db,actor,grant,[input.pointId]))
      throw new ApiError(409,"reading_locked","请先满足学习点的前置要求。");
    const params={p_actor:actor,p_access:accessId,p_point:input.pointId};
    if (op==="reading-tick") {
      json(res,200,data(await db.rpc("observe_class_reading",{...params,p_token:input.token??null})));
      return;
    }
    const result=await db.rpc("complete_class_point_reading",params);
    if(result.error?.code==="PT409") throw new ApiError(409,"reading_time","请达到最低阅读时长后再确认。");
    const completedAt=data(result);
    json(res,200,{completedAt});
    return;
  }
  if(op==="pin-workflow"){
    const document=safePack(b.document);
    const digest=createHash("sha256").update(JSON.stringify(document)).digest("hex");
    const table="teaching_workflow_versions";
    const saved=await db.from(table).insert({document,digest,owner_user_id:actor}).select("id").single();
    const row=saved.error?.code==="23505"?data(await db.from(table).select("id").eq("owner_user_id",actor).eq("digest",digest).single()):data(saved);
    if(!row)throw missing();
    json(res,200,{id:"teach:"+row.id});return;
  }
  if(op==="pinned-workflow"){
    json(res,200,await ownPack(db,actor,parse(text,req.query.id)));return;
  }
  if (op === "counts") {
    const counts = data(
      await db.rpc("classwork_navigation", { p_actor: actor }).single(),
    );
    json(res, 200, counts);
    return;
  }
  if (op==="recover-point") {
    if(!preview) throw missing();
    const point=data(await db.rpc("recover_author_point",{p_actor:actor,p_course:parse(text,req.query.course),
      p_node:parse(text,req.query.id)}));
    if(!point) throw missing();
    json(res,200,point);return;
  }
  if(op==="reusable-points") {
    if(!preview)throw missing();
    const offset=parse(z.coerce.number().int().min(0).max(2147483500),req.query.offset??0);
    const points=data(await db.rpc("search_reusable_points",{p_actor:actor,p_query:parse(z.string().max(256),req.query.q??""),p_offset:offset}));
    json(res,200,{points:points.slice(0,30).map((p:{id:string;title:string;current_revision_id:string})=>({id:p.id,title:p.title,revisionId:p.current_revision_id})),
      ...(points.length>30?{next:offset+30}:{})});return;
  }
  if (op === "reusable-knowledge") {
    const id=parse(z.string().min(1).max(256),req.query.id);
    const node=preview ? (await reusablePoints(db, actor, "draft", [id]))[0] : data(await db.from("knowledge_nodes").select("id,title,description,current_revision_id").eq("id",id)
      .eq("status","active").eq("scope","global").maybeSingle());
    if (req.query.copyRevision !== undefined) {
      if (!preview || !node || !node.current_revision_id || node.current_revision_id !== req.query.copyRevision)
        throw new ApiError(409,"copy_revision_changed","原点修订已变化或不可见，请先核对来源。");
      json(res,200,{paths:await readGlobalCopyPaths(db,id)});
      return;
    }
    json(res,200,{title:node?.title??null,...(preview && node ? {reference:{
      revisionId:node.current_revision_id,title:node.title,description:node.description,supplement:"",
    }} : {})});
    return;
  }
  if (op === "classes") {
    json(res, 200, { classes: await ownedClasses(db, actor) });
    return;
  }
  if (op === "resolve") {
    // Keep registered addresses out of URLs and access logs. Only echo the
    // index into the teacher's own input, never a profile's stored address.
    const {keys}=parse(z.object({keys:z.array(z.string().trim().min(1).max(254)).min(1).max(200)}).strict(),b);
    const result=await db.rpc("resolve_class_accounts",{p_actor:actor,p_search:keys});
    if(result.error?.code==="PT429")throw new ApiError(429,"class_lookup_limited","查询次数较多，请稍后再试。");
    json(res,200,{students:data(result)});
    return;
  }
  if (op === "reissue-options") {
    const classId=parse(uuid,req.query.classId);
    await requireClassOwner(db,actor,classId);
    const editions=data(await db.rpc("class_reissue_options",{p_actor:actor,p_class:classId})) as
      {tasks:{id:string;releaseId:string;title:string}[]}[];
    const tags=new Map(editions.flatMap(({tasks})=>[...namesakeLabels(tasks,t=>t.id,t=>t.title)]));
    const label=await issuedTaskLabels(db,actor,tags,t=>t.releaseId);
    for(const {tasks} of editions)for(const task of tasks)task.title=label(task,task.title);
    json(res,200,{editions});
    return;
  }
  if (op === "save-class") {
    const p = parse(
      z.object({
        id: uuid.nullable(),
        name: text.max(100),
        students: ids,
        previous: ids,
        previousName:z.string().max(100).optional(),
        keys:z.array(z.string().trim().min(1).max(254)).max(1000).optional(),
        requestId:uuid.optional(),
      }),
      b,
    );
    json(res, 200, {
      id: data(
        await db.rpc("save_teaching_class", {
          p_actor: actor,
          p_id: p.id,
          p_name: p.name,
          p_students: p.students,
          p_previous: p.previous,
          p_previous_name:p.previousName??null,
          p_keys:p.keys??[],
          p_request:p.requestId??null,
        }),
      ),
    });
    return;
  }
  if (op === "preview") {
    const courseId=parse(text,req.query.course);
    const {issuedMap:_sealed,...source} = await draft(db, actor, courseId);
    const points=preview ? source.map.chapters.flatMap(ch=>ch.nodes.filter(n=>!n.revisionId)
      .map(({id,title})=>({id,title}))) : [];
    const counts=points.length ? await allRows(db.from("class_point_audience")
      .select("class_id,node_id,visible_count").eq("teacher_id",actor).eq("course_id",courseId)
      .order("class_id").order("node_id"),"Read current point audience") : [];
    const current=await namedCourseAuthor(db,actor,courseId);
    if(!current)throw missing();
    if(current.draft_revision!==source.revision)
      throw new ApiError(409,"draft_changed","草稿已更新，请重新预览。");
    json(res, 200, { ...source,
      ...(preview ? {audience:{points,counts:counts.map(row=>({
        classId:row.class_id,pointId:row.node_id,visible:Number(row.visible_count),
      }))}} : {}) });
    return;
  }
  if (op === "publish" || op === "reissue") {
    const p = parse(
      z.object({
        course: text,
        revision: z.number().int().positive(),
        classId: uuid,
        students: ids.min(1),
        recipients: ids.min(1).optional(),
        fullCourse:z.boolean().optional(),
        mode: z.enum(["update", "new-round", "reissue"]),
        taskId: text.optional(),
        taskIds: z.array(text).optional(),
        // Legacy rounds use md5(...)::uuid, with no RFC version or variant bits.
        expectedRounds: z.record(z.string(), z.guid().nullable()).optional(),
        digest:z.string().optional(),
        requestId: uuid,
      }),
      b,
    );
    // Older servers must reject a targeted command. Their publish parser
    // strips unknown fields and would otherwise reissue to the whole class.
    if (op === "reissue" || p.recipients !== undefined || p.fullCourse !== undefined) {
      const roster=new Set(p.students);
      if(op!=="reissue" || p.mode!=="reissue" || !p.recipients || p.recipients.some(id=>!roster.has(id)) ||
        p.fullCourse===undefined || !p.expectedRounds || !p.taskIds || p.taskId ||
        (!p.taskIds.length && !p.fullCourse) || !preview && p.fullCourse ||
        new Set(p.taskIds).size!==p.taskIds.length || p.taskIds.length!==Object.keys(p.expectedRounds).length ||
        p.taskIds.some(id=>!p.expectedRounds?.[id]))
        throw new ApiError(422,"invalid_reissue","请重新核对补发学员、课程版本和任务轮次。");
      await requireClassOwner(db,actor,p.classId);
      data(await db.rpc("reissue_class_publication",{
        p_actor:actor,p_class:p.classId,p_course:p.course,p_revision:p.revision,
        p_expected_members:p.students,p_recipients:[...new Set(p.recipients)],
        p_full_course:p.fullCourse,p_expected:p.expectedRounds,p_request:p.requestId,
      }));
      json(res,200,{published:p.taskIds.length});
      return;
    }
    const source = await draft(db, actor, p.course);
    if (p.revision !== source.revision || (preview && p.digest!==source.digest))
      throw new ApiError(409, "draft_changed", "草稿已更新，请重新预览。");
    if (preview) {
      const issues = source.issues ?? [];
      if (issues.length) throw new ApiError(422, "invalid_learning_route",
        releaseIssueMessage(issues, [...source.tasks,...source.excluded]) ?? "请检查空章节、未安排的任务和无法满足的前置条件。",{issues});
    }
    const selected = p.taskIds ?? (p.taskId ? [p.taskId] : undefined);
    const tasks = selected ? source.tasks.filter(task => selected.includes(task.id)) : source.tasks;
    if (selected && (tasks.length !== selected.length || (p.taskId && (selected.length !== 1 || selected[0] !== p.taskId))))
      throw new ApiError(409,"selection_changed","任务范围已变更，请重新核对。");
    if((p.taskIds || preview) && !p.expectedRounds)throw new ApiError(409,"missing_preview","请重新核对任务轮次。");
    if (source.emptyPoints.length)
      throw new ApiError(422,"empty_learning_point","请为缺少学习内容的学习点补充正文、小练习或可发布的实践任务。");
    for (const task of tasks) for(const sample of task.cases) {
      if (deploymentFeatures().workflowFileMode === "local" && refs(sample.input).length)
        throw new ApiError(422, "local_files_only", "案例文件须由学生在本机选择。");
      await checkFiles(db,actor,sample.input,task.inputSchema,true);
    }
    if (!tasks.length && preview && (!p.taskIds || p.mode !== "update" || !source.canPublishReading)) {
      throw new ApiError(422, "empty_course", "请先添加可阅读的学习点或选择可发布的任务。");
    }
    if (!tasks.length && !preview) throw new ApiError(422,"no_workflow_tasks","请先补全一个可发布的工作流实践。");
    const publication=await db.rpc(preview && p.expectedRounds ? "publish_class_course" : p.expectedRounds?"publish_selected_class_tasks":"publish_class_tasks", {
        ...(p.expectedRounds?{p_expected:p.expectedRounds}:{}),
        p_actor: actor,
        p_class: p.classId,
        p_course: p.course,
        p_revision: p.revision,
        p_map: source.issuedMap ?? source.map,
        p_tasks: tasks,
        p_mode: p.mode,
        p_expected_members: p.students,
        p_request: p.requestId,
      });
    if(publication.error?.message==="class_micro_revision_changed")
      throw new ApiError(409,"class_micro_revision_changed","本课追加小练习的版本、步骤或必学要求已变化，请核对后再发布新版本。");
    data(publication);
    json(res, 200, { published: tasks.length });
    return;
  }
  if (op === "my-receipts") {
    const receipts=await listOwnClassReceipts(db, actor);
    json(res,200,{receipts:await receiptRounds(db,actor,receipts)});
    return;
  }
  if (op === "own-workflow") {
    const workflowId = parse(text, req.query.id);
    const frozen = data(await db.from("class_task_submissions")
      .select("id,created_at,artifact,delivery:class_task_deliveries!inner(student_id)")
      .eq("delivery.student_id",actor).eq("artifact->>workflowId",workflowId).not("artifact->pack","is",null)
      .order("created_at",{ascending:false}).limit(1).maybeSingle());
    if(frozen?.artifact){
      const {pack,revision} = frozen.artifact as WorkArtifact;
      const document=pack.root;
      // Portable child IDs are relative to a single export. Namespace them
      // before restoring multiple works to the same browser account.
      if(pack.children.length)
        remapDocuments(pack,[workflowId,...pack.children.map((_,i)=>frozen.id+"-child-"+i)]);
      document.definition.workflowId=document.editor.workflowId=workflowId;
      document.definition.revision=document.editor.definitionRevision=revision;
      json(res,200,{ownerId:actor,document,references:pack.children.map(d=>d.definition),updatedAt:frozen.created_at});
      return;
    }
    const rows = (data(
      await db
        .from("class_task_submissions")
        .select("id,created_at,runs,delivery:class_task_deliveries!inner(student_id)")
        .eq("delivery.student_id", actor)
        .filter("runs", "cs", JSON.stringify([{ document: { definition: { workflowId } } }]))
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1),
    ) ?? []) as ReceiptRow[];
    const receipt = rows[0];
    if (!receipt) throw missing();
    const runs = Array.isArray(receipt.runs) ? receipt.runs as PracticeRun[] : [];
    const run = selectedRun(runs, workflowId);
    if (!run) throw missing();
    json(res, 200, {
      ownerId: actor,
      document: run.document,
      references: run.references ?? [],
      updatedAt: run.finishedAt,
    });
    return;
  }
  if(op==="preview-starter"){
    const release=parse(uuid,req.query.id);
    const r=await ownedRelease(db,actor,release);json(res,200,{starter:r.requirements.starter});return;
  }
  if(op==="course-directory"){
    json(res,200,{items:await courseDirectory(client,db,actor,req.query.mentions==="1")});
    return;
  }
  if(op==="assistant-references"){
    if(!preview)throw missing();
    const targets=parse(z.array(replayObject).min(1).max(replayLimit),b);
    json(res,200,{versions:await assistantReferences(client,actor,targets)});
    return;
  }
  if(op==="directory-context"){
    const ids=parse(z.string().max(4096).transform((value,ctx)=>{
      try{return JSON.parse(value);}catch{ctx.addIssue({code:"custom",message:"无效引用"});return z.NEVER;}
    }).pipe(z.array(z.string().min(1).max(512)).min(1).max(6)),req.query.ids);
    json(res,200,{items:await directoryContext(client,db,actor,ids)});
    return;
  }
  if(op==="class-mentions"){
    json(res,200,{items:await classMentions(db,actor)});
    return;
  }
  if(op==="platform-connections"){
    if(!preview)throw missing();
    const course=parse(text,req.query.course);
    const revision=parse(text,req.query.revision);
    await requirePublishedCourse(client,course);
    const outputs=await readOutputSummary(db,actor,course,revision);
    json(res,200,{uses:platformUses(outputs),outputs});
    return;
  }
  if(op==="platform-context"){
    if(!preview)throw missing();
    const courseId=parse(text,req.query.course),assignmentId=parse(text,req.query.task);
    json(res,200,req.query.attemptId!==undefined
      ? await practiceReceiptSummary(client,actor,{courseId,assignmentId,attemptId:parse(uuid,req.query.attemptId),
        ...(req.query.actionRunId!==undefined?{actionRunId:parse(uuid,req.query.actionRunId)}:{}),
        ...(req.query.resultId!==undefined?{resultId:parse(uuid,req.query.resultId)}:{})})
      : await readPlatformPractice(client,db,actor,courseId,assignmentId));
    return;
  }
  if (op === "assistant-context") {
    if (!preview) throw missing();
    json(res,200,await readAssistantClasswork(db,actor,parse(classSelection,req.query)));
    return;
  }
  if (op === "mine") {
    const catalog=await studentCatalog(db,actor,req.query.catalog==="1",true);
    const names=deliveryNames(catalog.deliveries);
    json(res,200,{...catalog,deliveries:catalog.deliveries.map(d=>{
      const {issuePeers:_peers,releaseId:_release,taskSummary,...row}=d;
      const tag=names.get(d);
      return tag ? {...row,choiceLabel:taskChoiceLabel(row.title,tag,{description:taskSummary,mode:row.mode})} : row;
    })});
    return;
  }
  if (op === "course-map") {
    const id = parse(text, req.query.id);
    const r = preview && id.startsWith("access-")
      ? await readCourseAccess(db, actor, parse(uuid, id.slice(7)))
      : (await authorizedDelivery(db, actor, parse(uuid, id))).r;
    if (!r) throw missing();
    const edition = data(
      await db
        .from("class_course_editions")
        .select("course_map")
        .eq("course_id", r.course_id)
        .eq("revision", r.draft_revision)
        .single(),
    );
    const snapshot=edition?.course_map as ClassCourseMap|undefined;
    if (!snapshot) throw missing();
    const grants = preview ? await courseAccessForStudent(db, actor) : [];
    const grantedRevision = grants.reduce((latest, grant) =>
      grant.courseId === r.course_id && grant.classId === r.class_id
        ? Math.max(latest, grant.revision) : latest, 0);
    const issued = await issuedTasks(db, actor, r);
    const map = issuedCourseMap(snapshot, issued, r.draft_revision, grantedRevision);
    const nodeIds = [...new Set(map.chapters.flatMap(ch => ch.nodes.map(n => n.id)))];
    const [graph, statuses] = await Promise.all([
      readClassCourseGraph(db, r.course_id, map, preview ? r.draft_revision : undefined),
      readClassKnowledgeStatuses(db, actor, nodeIds),
    ]);
    const grant=grants.find(g=>g.classId===r.class_id && g.courseId===r.course_id && g.revision===r.draft_revision);
    if(id.startsWith("access-") && grant?.id!==id)throw missing();
    const acquired=acquiredClassKnowledge(statuses);
    const receipts=grant ? await latestReceipts(db,issued.map(row=>row.id)) : undefined;
    const progress=grant ? classPointProgress(actor,grant,snapshot,issued.map(row=>({...row,latest:receipts?.get(row.id)})),
      grantedRevision,new Set(acquired),masteredClassKnowledge(statuses),activePointScope(graph)) : {learned:acquired};
    const outputs=grant ? await readOutputSummary(db,actor,r.course_id,String(r.draft_revision),{
      access:grant.id.slice(7),
      deliveries:outputDeliveries(issued,r.draft_revision,grantedRevision).map(row=>row.id),
    }) : undefined;
    if(grant && !outputs)throw missing();
    json(res, 200, {map, revision: r.draft_revision, ...progress, statuses, graph,
      ...(outputs ? {outputs,connections:outputProjection(map,outputs).links} : {})});
    return;
  }
  if (op === "owned-courses") {
    const owned = data(
      await db
        .from("courses")
        .select("id,title,lifecycle,target_outcome,class_scoped")
        .eq("author_user_id", actor)
        .order("created_at", { ascending: false }),
    ) ?? [];
    // Keep unassigned standard maintenance separate from the owned shelf.
    // The optional management list only narrows an existing reading projection.
    const maintenance=preview && req.query.scope==="management" ? (await maintainedText(db,actor)).map(({title,courseId,authority})=>({
      title,courseId,canEdit:authority.canEdit,expiresAt:authority.maintenance.expiresAt,remaining:authority.maintenance.remaining,
    })) : [];
    const {classIds,catalog}=await authoringCatalog(db,actor,req.query.scope==="management");
    const management=catalog ? {actor,...(maintenance.length?{maintenance}:{}),...catalog} : {};
    const courses=owned.filter(c=>c.class_scoped ? classIds.has(c.id) : !catalog || catalog.standardIds.includes(c.id));
    const ids = courses.map(c => c.id);
    if (!ids.length) { json(res, 200, { ...management,courses: [] }); return; }
    const [drafts, editions] = await Promise.all([
      db.from("course_authoring_drafts")
        .select("course_id,revision,updated_at,runtime:payload->previewRuntime")
        .eq("author_user_id", actor).in("course_id", ids),
      db.from("class_course_editions").select("course_id,revision").in("course_id", ids),
    ]);
    const byCourse = new Map((data(drafts) ?? []).map(d => [d.course_id, d]));
    const withoutDraft = ids.filter(id => !byCourse.has(id));
    const [chapters, coverages, assignments] = withoutDraft.length ? await Promise.all([
      db.from("curriculum_chapters").select("course_id").in("course_id",withoutDraft).then(r=>data(r) ?? []),
      db.from("curriculum_coverages").select("course_id,node_id").in("course_id",withoutDraft).then(r=>data(r) ?? []),
      db.from("course_assignments").select("course_id").in("course_id",withoutDraft).then(r=>data(r) ?? []),
    ]) : [[],[],[]];
    const templateIds = [...new Set([...byCourse.values()].flatMap(d=>(d.runtime as SavedCourseDraft["previewRuntime"])?.assignments?.flatMap(a=>typeof a.workflowTemplateId==="string" && a.workflowTemplateId ? [a.workflowTemplateId] : []) ?? []))];
    const templates = templateIds.length ? data(await db.from("workflow_templates").select("id,definition").in("id",templateIds)) ?? [] : [];
    const definitions = new Map(templates.map(t=>[t.id,t.definition]));
    const pinned=templateIds.filter(id=>id.startsWith("teach:")).map(id=>id.slice(6)).filter(id=>uuid.safeParse(id).success);
    if(pinned.length) for(const row of data(await db.from("teaching_workflow_versions").select("id,definition:document->root->definition").eq("owner_user_id",actor).in("id",pinned))??[])definitions.set("teach:"+row.id,row.definition);
    const activeEditions=preview ? new Map((await allRows(db.from("active_class_editions")
      .select("course_id,revision").in("course_id",ids).order("course_id"),"Active issued courses"))
      .map(row=>[String(row.course_id),Number(row.revision)])) : undefined;
    const published = new Map<string,number>();
    for (const e of data(editions) ?? []) published.set(e.course_id, Math.max(e.revision, published.get(e.course_id) ?? 0));
    json(res, 200, { ...management,learningPoints:preview, courses: courses.map(c => {
      const d = byCourse.get(c.id);
      const rt = d?.runtime as SavedCourseDraft["previewRuntime"] | undefined;
      const historical=published.get(c.id);
      const edition = c.class_scoped && activeEditions ? activeEditions.get(c.id) : historical;
      const ready = c.class_scoped && rt ? buildClassTasks(rt,new Map(rt.curriculumCoverages.map(c=>[c.nodeId,c.nodeId])),{},preview ? new Set(rt.curriculumCoverages.map(c=>c.nodeId)) : undefined,preview).tasks.filter(t=>!templateIssue(t,definitions.get(t.workflowTemplateId))).length : undefined;
      return { ...c, title: rt?.course.title ?? c.title, goal: rt?.course.targetOutcome ?? c.target_outcome,
        lifecycle: c.lifecycle === "archived" ? "archived" : edition ? "published" : c.lifecycle,
        chapters: rt?.chapters.length ?? chapters.filter(row=>row.course_id===c.id).length,
        knowledge: new Set(rt?.curriculumCoverages.map(k => k.nodeId) ?? coverages.filter(row=>row.course_id===c.id).map(row=>row.node_id)).size,
        ready, ...(preview && historical ? {hasHistory:true}:{}), tasks: rt?.assignments.length ?? assignments.filter(row=>row.course_id===c.id).length, edition, updatedAt:d?.updated_at, revision: d?.revision };
    }) });
    return;
  }
  if (op === "withdraw") {
    const p = parse(
      z.object({
        id: uuid,
        source: z.enum(["panel", "assistant"]).optional(),
      }),
      b,
    );
    await ownedClassSubmission(db, actor, p.id);
    const withdrawal = await db.rpc("withdraw_class_submission", {
      p_actor: actor,
      p_submission: p.id,
      p_source: p.source ?? "panel",
    });
    if (withdrawal.error) {
      if (withdrawal.error.code === "42501") throw missing();
      if (withdrawal.error.code === "22023")
        throw new ApiError(422, "invalid_withdrawal_input", "撤回参数不完整。");
      throw new Error(
        "Classwork withdrawal failed: " + withdrawal.error.code,
      );
    }
    const row = (Array.isArray(withdrawal.data) ? withdrawal.data[0] : null) as
      | { already_withdrawn?: boolean; restored_status?: string | null }
      | undefined;
    json(res, 200, {
      withdrawn: true,
      submissionId: p.id,
      alreadyWithdrawn: Boolean(row?.already_withdrawn),
      restoredStatus: row?.restored_status ?? null,
    });
    return;
  }
  if(op==="open-platform-outputs"){
    if(!preview)throw missing();
    const scope=parse(z.strictObject({course:text,task:text}),b);
    json(res,200,await platformOutputTask(client,db,actor,scope));
    return;
  }
  if (op==="outputs" || op==="save-output" || op==="save-input" || op==="revoke-output") {
    if (!preview) throw missing();
    const outputScopeId=parse(uuid,req.query.id);
    const d=req.query.platform==="1"
      ? await platformOutputTask(client,db,actor,{id:outputScopeId})
      : await deliveryFor(db,actor,outputScopeId);
    if (parse(uuid,op==="outputs" ? req.query.releaseId : b.releaseId)!==d.releaseId)
      throw new ApiError(409,"task_updated","题面已更新，请刷新后核对成果。");
    const scope={p_actor:actor,p_delivery:d.id,p_release:d.releaseId};
    if (op==="revoke-output") {
      data(await db.rpc("revoke_practice_output",{...scope,p_snapshot:parse(uuid,b.snapshot)}));
      json(res,200,{revoked:true});
      return;
    }
    const snapshot=op==="outputs" && req.query.snapshot ? parse(uuid,req.query.snapshot) : null;
    // A teaching prerequisite may close again after a learner saved work.
    // Viewing a specific owned version still requires its original live grant.
    const historyOnly=!!snapshot && !!d.blocked;
    if (d.blocked && !historyOnly) throw new ApiError(409,"class_task_locked",d.blocked);
    if (op==="outputs") {
      // This RPC also serves selectable upstream versions and self inputs.
      // A locked task can only replay an explicitly declared output of its own.
      const query=db.rpc("practice_outputs_for",{...scope,p_snapshot:snapshot});
      if(req.query.bindings!==undefined){
        if(req.query.snapshot!==undefined)throw missingOutput();
        // One UUID or "-" per declared reference, never input names or content.
        // The issued order and length also protect against truncated queries.
        const refs=d.task.outputContract?.references??[];
        const raw=parse(z.string().max(32*37-1),req.query.bindings);
        const values=parse(z.array(z.union([uuid,z.literal("-")])).min(1).max(32),raw.split("."));
        if(values.length!==refs.length)throw missingOutput();
        const selected:Record<string,string>=Object.fromEntries(refs.flatMap((ref,i)=>values[i]==="-"?[]:[[ref.input,values[i]] as const]));
        requireInputs(refs,selected);
        const requested=[...new Set(Object.values(selected))];
        if(!requested.length)throw missingOutput();
        // All source deadlines are checked by the same database statement.
        const rows=data(await query.select("id,digest,delivery_id,task_id,output_id").in("id",requested)) as
          {id:string;digest:string;delivery_id:string;task_id:string;output_id:string}[];
        const versions=rows.filter(row=>refs.every(ref=>selected[ref.input]!==row.id || matchesSource(ref,row,d.id)))
          .map(({id,digest})=>({id,digest}));
        const complete=versions.length===requested.length && requested.every(id=>versions.some(v=>v.id===id));
        json(res,200,{verifiedBindings:versions,complete});
        return;
      }
      if(historyOnly){
        const declared=d.task.outputContract?.outputs.map(output=>output.id);
        if(!declared?.length)throw missingOutput();
        query.eq("delivery_id",d.id).eq("task_id",d.task.id).in("output_id",declared);
      }
      const rows=data(await query);
      if(snapshot && !rows?.length) throw missingOutput();
      const trace=snapshot ? data(await db.rpc("practice_output_trace",{...scope,p_snapshot:snapshot})) : undefined;
      if(snapshot && !trace?.some((item:{id:string})=>item.id===snapshot.toLowerCase()))throw missingOutput();
      json(res,200,{outputs:rows,trace});
      return;
    }
    const basis="issueBasis" in d?{p_issue:d.issueBasis}:{};
    if(op==="save-input"){
      const input=parse(z.strictObject({releaseId:uuid,input:text,requestId:uuid,confirmed:z.literal(true),body:z.unknown()}),b);
      let body;
      try{body=selfInputSnapshot(d.task,input.input,input.body);}
      catch{throw new ApiError(422,"invalid_self_input","请核对该输入的自行提供权限、格式和隐私信息。");}
      const id=data(await db.rpc("save_practice_output",{...scope,...basis,p_request:input.requestId,p_output:selfPort(input.input),p_body:body}));
      json(res,200,{id});
      return;
    }
    const input=parse(z.strictObject({releaseId:uuid,outputId:text,requestId:uuid,confirmed:z.literal(true),run:z.unknown().optional(),sources:z.record(text,uuid).optional(),body:z.unknown()}),b);
    let body;
    try {body=readOutputSnapshot(d.task,input.outputId,input.body);}
    catch {throw new ApiError(422,"invalid_output","请检查成果字段、案例、版本及隐私信息。");}
    const request={...scope,p_sources:input.sources??{},p_request:input.requestId,p_output:input.outputId,p_body:body};
    try {
      await checkOutputUse(db,actor,d,request.p_sources,body.runId
        ? {kind:"run",binding:input.run,runId:body.runId,caseId:body.caseId}
        : body.type==="workflow" ? {kind:"copy",workflowId:(body.value as {workflowId:string}).workflowId}
        : {kind:"text",value:String(body.value)});
    } catch (error) {
      if(!(error instanceof UnavailableInputVersion))throw error;
      // A lost reply can predate expiry. Recover only the identical stored
      // output; never run the save command without validating its inputs.
      const previous=await db.rpc("practice_output_receipt",request);
      if(previous.error?.code==="PGRST202")throw error;
      const id=data(previous);
      if(!id)throw error;
      json(res,200,{id});
      return;
    }
    const id=data(await db.rpc("save_linked_practice_output",{...request,...basis}));
    json(res,200,{id});
    return;
  }
  if (op === "check-case" || op === "delivery" || op === "start" || op === "submit") {
    const d = await deliveryFor(db, actor, parse(uuid, req.query.id), op === "delivery");
    if (op === "delivery") {
      const {issueBasis:_basis,...delivery}=d;
      json(res, 200, {...delivery,task:publicTask(d.task)});
      return;
    }
    const lifecycle=deliveryActions(d);
    function requireAction() {
      if (d.blocked) throw new ApiError(403,"assignment_prerequisite_required",d.blocked);
      if(!lifecycle.canStart)throw new ApiError(409,"assignment_state_conflict",practiceConflict.submitted);
    }
    if(op!=="submit")requireAction();
    if (d.releaseId !== parse(uuid, b.releaseId))
      throw new ApiError(409, "task_updated", "题面已更新，请刷新再开始。");
    if (op === "start") {
      data(
        await db.rpc("start_class_delivery", {
          p_actor: actor,
          p_delivery: d.id,
          p_release: d.releaseId,p_issue:d.issueBasis,
        }),
      );
      json(res, 200, { started: true });
      return;
    }
    if(op==="check-case") throw new ApiError(410,"local_only","运行结果仅保留在本机，请刷新页面。");
    const body = parse(z.object({releaseId:uuid,requestId:uuid,artifact:z.unknown(),confirmation:z.string().regex(/^[0-9a-f]{64}$/).optional(),
      inputs:z.record(text,uuid).optional(),run:z.unknown().optional()}).strict(),b);
    // Authorized replays may recover a lost receipt after a later gate change.
    // The same locked RPC still compares the complete frozen work and inputs.
    const replay=data(await db.from("class_task_submissions").select("id,withdrawn_at")
      .eq("delivery_id",d.id).eq("request_id",body.requestId).maybeSingle());
    if(replay?.withdrawn_at)throw new ApiError(409,"attempt_withdrawn",practiceConflict.withdrawn);
    if (!preview && !replay && d.task.outputContract?.references.length)
      throw new ApiError(409,"output_disabled","成果引用暂时关闭，仍可查看原提交。");
    if(!replay){
      requireAction();
      if(!lifecycle.canSubmit)throw new ApiError(409,"assignment_not_started",practiceConflict.start);
    }
    const results=projectedDelivery(d.task.submissionMode);
    const definitionOnly=d.task.submissionMode==="definition";
    if((definitionOnly || results) && !preview && !replay)
      throw new ApiError(409,"definition_disabled","当前入口暂不接收工作流定义，请重新打开课程。");
    if(definitionOnly ? body.run!==undefined : body.confirmation!==undefined)
      throw new ApiError(422,"definition_required","本任务仅接收工作流定义。");
    const linked=(preview||!!replay) && !!d.task.outputContract?.references.length;
    if(!linked && Object.keys(body.inputs ?? {}).length) throw new ApiError(422,"unexpected_inputs","本任务未配置引用。");
    let artifact: WorkArtifact | ReturnType<typeof readAnswerArtifact> | Awaited<ReturnType<typeof checkSelectedSubmission>>;
    if(results){
      try {
        artifact=await checkSelectedSubmission(body.artifact,d.task,{owner:actor,task:d.task,deliveryId:d.id,
          releaseId:d.releaseId,inputs:body.inputs??{},bindings:body.run});
      } catch {
        throw new ApiError(409,"result_changed","提交的结果、任务要求或来源已变化，请核对字段和案例后重新确认。");
      }
    }else if (d.task.mode === "instruction") {
      artifact = readAnswerArtifact(body.artifact);
      if(artifact.response.linkedWork){
        if(body.run!==undefined)throw new ApiError(422,"unexpected_run","关联作品仅提交定义。");
        if(!replay)await requireAnswerWork(db,{owner:actor,task:d.task,releaseId:d.releaseId,
          deliveryId:d.id,inputs:body.inputs??{}},artifact.response.text,artifact.response.linkedWork);
      }
    } else try {
      artifact = readWorkArtifact(body.artifact,d.task);
    } catch {
      throw new ApiError(422,"invalid_artifact","请检查作品结构、资源需求、隐私信息和任务输入输出格式。");
    }
    if(definitionOnly && body.confirmation!==await definitionConfirmation(actor,d.task,body.inputs??{},
      {deliveryId:d.id,releaseId:d.releaseId,artifact}))
      throw new ApiError(409,"definition_changed","作品、账号或引用已改变，请重新核对提交内容。");
    if(linked && !replay)await checkOutputUse(db,actor,d,body.inputs??{},artifact.version===2
      ? {kind:"text",value:artifact.response.text}
      : definitionOnly ? {kind:"copy",workflowId:artifact.workflowId}
      : {kind:"run",binding:artifact.caseResults && Object.keys(body.inputs??{}).length
          ? submittedBindings(body.run,artifact) : body.run,
        workflowId:artifact.workflowId,revision:artifact.revision});
    const result = await db.rpc(linked ? "submit_with_practice_outputs" : "submit_class_artifact",{
      ...(linked ? {p_inputs:body.inputs ?? {}} : {}),
      p_actor:actor,p_delivery:d.id,p_release:d.releaseId,p_request:body.requestId,p_artifact:artifact,p_issue:d.issueBasis
    });
    if(result.error?.code==="23505" || (replay && result.error?.code==="40001"))
      throw new ApiError(409,"assignment_idempotency_conflict",practiceConflict.key);
    if(!linked && result.error?.code==="40001")throw new ApiError(409,"assignment_state_conflict",practiceConflict.submitted);
    const id=data(result);
    json(res, 200, { id });
    return;
  }
  if (op === "groups") {
    const classes =
      data(
        await db
          .from("teaching_classes")
          .select("id,name")
          .eq("teacher_id", actor),
      ) ?? [];
    const releases = classes.length
      ? (await allRows(db
            .from("class_task_releases")
            .select(
              "id,class_id,course_id,task_id,round_id,draft_revision,published_at,requirements->>courseTitle,requirements->title,requirements->acceptanceCriteria",
            )
            .in(
              "class_id",
              classes.map((c) => c.id),
            )
            .order("published_at", { ascending: false }).order("id"), "Read teaching rounds") as {id:string;class_id:string;course_id:string;task_id:string;round_id:string;draft_revision:number;published_at:string;courseTitle:string;title:unknown;acceptanceCriteria:unknown}[])
      : [];
    // One batched lookup per page for the whole teacher workspace, not per course/round.
    const rounds=Array.from(new Set(releases.map(r=>r.round_id)));
    const round=await classRounds(db,rounds);
    const basis=new Map(releases.map(r=>[r.id,r]));
    const summaries=new Map<string,{version:number;status?:string;canGrade:boolean}[]>();
    for(let start=0;start<rounds.length;start+=60){
      for(let offset=0;;offset+=500){
        const page=data(await db.from("class_task_deliveries").select("id,round_id,release_id,class_task_releases!inner(draft_revision)").in("round_id",rounds.slice(start,start+60)).order("id").range(offset,offset+499))??[];
        const receipts=await latestReceipts(db,page.map(d=>d.id));
        for(const d of page){
          const list=summaries.get(d.round_id)??[];
          const receipt=receipts.get(d.id);
          list.push({version:(d.class_task_releases as unknown as {draft_revision:number}).draft_revision,
            status:receipt?.status,canGrade:!!receipt && classReview(basis.get(d.release_id),true,receipt).canGrade});
          summaries.set(d.round_id,list);
        }
        if(page.length<500)break;
      }
    }
    const groups: PracticeGroup[] = [];
    const seen = new Set<string>();
    for (const r of releases) {
      if (seen.has(r.round_id)) continue;
      seen.add(r.round_id);
      const rows = summaries.get(r.round_id)??[];
      groups.push({
        ...round(r.round_id),
        // latestReceipts already resolves the latest non-withdrawn row in this round.
        submitted: rows.filter(row=>satisfiesReceipt(row.status,false,"submitted")).length,
        accepted: rows.filter(row=>satisfiesReceipt(row.status,false,"accepted")).length,
        id: r.id,
        classId: r.class_id,
        className: classes.find((c) => c.id === r.class_id)!.name,
        courseId: r.course_id,
        courseTitle: r.courseTitle,
        taskId: r.task_id,
        taskTitle: reviewText(r.title)?r.title:"未记录原题面",
        publishedAt: r.published_at,
        revision: r.draft_revision,
        deliveredVersions: [...new Set(rows.map(row => row.version))].sort((a, b) => a - b),
        pending: rows.filter(row=>row.canGrade).length,
      });
    }
    const tags=namesakeLabels(groups,g=>g.taskId,g=>JSON.stringify([g.classId,g.courseId,g.taskTitle]));
    const label=await issuedTaskLabels(db,actor,tags,g=>g.id);
    for(const group of groups)group.taskTitle=label(group,group.taskTitle);
    json(res, 200, { groups });
    return;
  }
  if(op==="teaching-edition"){
    const course=parse(text,req.query.course);
    if(req.query.scope==="catalog" || req.query.scope==="draft"){
      if(!preview || req.query.classId!==undefined || req.query.release!==undefined)throw missing();
      const source=req.query.scope==="catalog"
        ? {kind:"catalog" as const,revision:parse(text,req.query.revision)}
        : {kind:"draft" as const,revision:parse(z.coerce.number().int().positive(),req.query.revision),
          audience:parse(z.enum(["public","class"]),req.query.audience)};
      json(res,200,await teachingPreview(db,actor,course,source));
      return;
    }
    if(req.query.scope!==undefined && req.query.scope!=="class")throw missing();
    const revision=parse(z.coerce.number().int().positive(),req.query.revision);
    const author=()=>namedCourseAuthor(db,actor,course);
    const owner=await author();
    if(!owner)throw missing();
    const edition=data(await db.from("class_course_editions").select("course_map,class_course_point_positions(chapter_id,position,node_revision_id,knowledge_node_revisions!inner(node_id))").eq("course_id",course).eq("revision",revision).maybeSingle());
    if(!edition)throw missing();
    const snapshot=edition.course_map as ClassCourseMap;
    const order=teachingTaskOrder(snapshot.teaching?.assignments);
    if (req.query.scope === "class") {
      // Derive the available classes from the authenticated teacher's actual
      // releases. A course edition may be delivered to classes in subsets.
      const rows = data(await db.from("class_task_releases")
        .select("class_id,draft_revision,teaching_classes!inner(name,teacher_id)")
        .eq("course_id", course).eq("teaching_classes.teacher_id", actor)
        .order("published_at", {ascending:false})) ?? [];
      const publicationClasses=new Set<string>();
      if (preview) {
        const published = data(await db.from("class_course_publications")
          .select("class_id,draft_revision:revision,teaching_classes!inner(name,teacher_id)")
          .eq("course_id",course).eq("teaching_classes.teacher_id",actor).order("revision",{ascending:false})) ?? [];
        rows.push(...published);
        for(const row of published)if(row.draft_revision===revision)publicationClasses.add(row.class_id);
      }
      const classes = [...new Map(rows.filter(row => row.draft_revision === revision)
        .map(row => [row.class_id, {id:row.class_id, name:(row.teaching_classes as unknown as {name:string}).name}])).values()];
      const classId = req.query.classId ? parse(uuid, req.query.classId) : classes[0]?.id;
      if (!classId || !classes.some(item => item.id === classId)) throw missing();
      const releases = await allRows(db.from("class_task_releases")
        .select(releaseFields+",requirements,teaching_classes!inner(teacher_id)")
        .eq("course_id",course).eq("draft_revision",revision).eq("class_id",classId)
        .eq("teaching_classes.teacher_id",actor).order("published_at",{ascending:false}).order("id"),
        "Read original preview tasks") as (FrozenRelease & {requirements:PracticeTask})[];
      const latest = new Map<string, typeof releases[number]>();
      for (const release of releases) if (!latest.has(release.task_id)) latest.set(release.task_id,release);
      // A link from the review queue is tied to the original round. Never
      // substitute a newer issue with the same class, task and revision.
      if(req.query.release!==undefined){
        const id=parse(uuid,req.query.release);
        const original=releases.find(row=>row.id===id);
        if(!original)throw missing();
        latest.set(original.task_id,original);
      }
      const published=publicationClasses.has(classId);
      const basis=frozenPracticeEdition(course,revision,snapshot);
      const selected=[...latest.values()];
      const round=await classRounds(db,releases.map(row=>row.round_id));
      const issues=releases.map(row=>{
        const {requirements}=row;
        const task=issuedTaskComplete(row)?{...brief(requirements),
          outputSchema:requirements.outputSchema??requirements.starter?.root.definition.outputSchema}:undefined;
        return {releaseId:row.id,roundNumber:round(row.round_id).roundNumber,taskId:row.task_id,task,
          title:task?.title??"原题面不完整",completion:releaseRule(row,basis,published,requirements),
          canReview:!!task && classReview(requirements,true,{status:"submitted"}).canGrade};
      });
      const tasks=order(issues.flatMap(({task,releaseId,taskId,roundNumber})=>
        task && latest.get(taskId)?.id===releaseId?[{...task,releaseId,roundNumber}]:[]));
      const incomplete=selected.filter(row=>!issuedTaskComplete(row)).map(row=>row.task_id);
      const completion=Object.fromEntries(issues.filter(row=>latest.get(row.taskId)?.id===row.releaseId).map(row=>[row.taskId,row.completion]));
      const map = preview ? issuedCourseMap(snapshot, selected.map(row=>({
        id:row.id,taskId:row.task_id,title:row.title,revision,publishedAt:row.published_at,completion:completion[row.task_id],
      })),revision) : orderedCourseMap(snapshot);
      const graph = await readClassCourseGraph(db, course, map, preview ? revision : undefined);
      const micro=preview ? (await allRows(db.rpc("teacher_issued_micro",{
        p_teacher:actor,p_class:classId,p_course:course,p_revision:revision
      }).order("node_id").order("path_id"),"Read issued lesson versions")).map(issuedMicroVersion) : undefined;
      const externalBlocks=preview ? (await allRows(db.rpc("teacher_issued_external_targets",{
        p_teacher:actor,p_class:classId,p_course:course,p_revision:revision,
      }).order("node_id"),"Read issued external requirements")).map(row=>String(row.node_id)) : undefined;
      const paths=micro?await readTeachingPaths(db,micro):[];
      const policy=browserReviewPolicy();
      const legacy=!published && policy==="point" && owner.class_scoped;
      const required=legacy ? await legacyRequiredPoints(db,course,graph.nodes.map(node=>node.id)) : [];
      // A complete original and the teacher's current access are required
      // to simulate a decision. There is no lookup of student submissions.
      const [current]=await Promise.all([author(),requireTeacher(db,actor),requireClassOwner(db,actor,classId)]);
      if(!current)throw missing();
      const reviewable=issues.filter(row=>row.canReview && latest.get(row.taskId)?.id===row.releaseId).map(row=>row.taskId);
      json(res,200,{map,requirements:orderedCourseMap(snapshot),externalBlocks:externalBlocks??[],knowledgeRequirements:originalKnowledgeRequirements(edition),
        graph,classes,classId,revision,micro:micro??[],paths,reviewable,completion,incomplete,
        ...(!published ? {legacyReview:{policy:policy==="point"&&!legacy?"none":policy,
          required}} : {}),
        versions:[...new Set(rows.map(row=>row.draft_revision))].sort((a,b)=>b-a),
        tasks,issues:teachingIssues(issues,tasks,revision)});
      return;
    }
    const releases=data(await db.from("class_task_releases").select("task_id,requirements,teaching_classes!inner(teacher_id)").eq("course_id",course).eq("draft_revision",revision).eq("teaching_classes.teacher_id",actor))??[];
    if(!await author())throw missing();
    json(res,200,{map:orderedCourseMap(snapshot),tasks:order([...new Map(releases.map(x=>[x.task_id,brief(x.requirements)])).values()])});return;
  }
  if (op === "task-editions") {
    const course = parse(text, req.query.course), task = parse(text, req.query.task);
    const rows = await allRows(db.from("class_task_releases")
      .select("id,round_id,class_id,draft_revision,teaching_classes!inner(name,teacher_id)")
      .eq("teaching_classes.teacher_id", actor).eq("course_id",course).eq("task_id",task)
      .order("published_at",{ascending:false}).order("id"),"Read assigned task rounds");
    const round=await classRounds(db,rows.map(row=>String(row.round_id)));
    const editions = rows.map(row => ({
      id:row.id,revision:row.draft_revision,classId:row.class_id,
      className:(row.teaching_classes as unknown as {name:string}).name,...round(String(row.round_id)),
    }));
    json(res,200,{editions}); return;
  }
  if (op === "roster") {
    const r = await ownedRelease(db, actor, parse(uuid, req.query.id));
    const releases = data(await db.from("class_task_releases").select("id,draft_revision,requirements")
      .eq("round_id", r.round_id).eq("class_id", r.class_id).eq("course_id", r.course_id).eq("task_id", r.task_id));
    const rows=await rowsFor(db,r.round_id,new Map((releases??[]).map(v=>[v.id,v.requirements])));
    await Promise.all([requireTeacher(db,actor),requireClassOwner(db,actor,r.class_id)]);
    json(res, 200, {
      requirements: Object.fromEntries((releases ?? []).map(v => [v.draft_revision, brief(v.requirements)])),
      rows,
      task: brief(r.requirements),
    });
    return;
  }
  if (op === "submission" || op === "own-submission" || op === "review") {
    const id = parse(uuid, req.query.id);
    const s = data(
      await db
        .from("class_task_submissions")
        .select("id,delivery_id")
        .eq("id", id)
        .maybeSingle(),
    );
    if (!s || op==="own-submission" && req.query.delivery!==undefined && req.query.delivery!==s.delivery_id)throw missing();
    const d = data(
      await db
        .from("class_task_deliveries")
        .select("release_id,student_id,profiles!inner(display_name)")
        .eq("id", s.delivery_id)
        .single(),
    );
    if (!d) throw missing();
    if (op === "own-submission" && d.student_id !== actor) throw missing();
    const r =
      op === "own-submission"
        ? await releaseFor(db, d.release_id)
        : await ownedRelease(db, actor, d.release_id);
    const versions=await receiptHistory(db,s.delivery_id);
    const selected=versions.find(v=>v.id===id);
    if(!selected)throw missing();
    const review=classReview(r.requirements,versions.find(v=>!v.withdrawn_at)?.id===id,
      {status:selected.status,withdrawn_at:selected.withdrawn_at});
    if (op === "review") {
      json(res,200,await saveClassReview(db,actor,id,r.id,review,r.requirements.acceptanceCriteria,b));
      return;
    }
    // The owner retains the receipt after leaving a class, not the course materials.
    const historyOnly = op === "own-submission" && !data(await db
      .from("visible_class_deliveries").select("id").eq("id",s.delivery_id)
      .eq("student_id",actor).maybeSingle());
    if(op==="submission" && review.access==="audit"){
      json(res,200,{audit:{id,createdAt:selected.created_at,withdrawnAt:selected.withdrawn_at}});
      return;
    }
    const stored = data(
        await db
          .from("class_task_submissions")
          .select(receiptFields + ",runs,artifact,artifact_digest,reviewed_at")
          .eq("id", id)
          .single(),
      ) as unknown as {withdrawn_at?:string;artifact?:{version:number;response?:unknown}};
    if(op==="submission" && stored.withdrawn_at) throw missing();
    const criterionReview=selected.status==="submitted"?undefined:
      data(await db.rpc("class_review_details",{p_actor:actor,p_submission:id}));
    const receipt=criterionReview?{...stored,criterionReview}:stored;
    const results=receipt.artifact?.version===3?selectedReceipt(receipt.artifact):undefined;
    const inputs=!results && r.requirements.submissionMode!=="definition" && r.requirements.outputContract?.references?.length
      ? data(await db.rpc("submitted_practice_outputs",{p_actor:actor,p_submission:id})) : undefined;
    const round=await classRounds(db,[r.round_id]);
    if(op==="submission"){
      // Long artifact reads may overlap withdrawal, reassignment or grading.
      const [confirmed]=await Promise.all([receiptHistory(db,s.delivery_id),
        requireTeacher(db,actor),requireClassOwner(db,actor,r.class_id)]);
      if(confirmed.length!==versions.length || confirmed.some((row,i)=>row.id!==versions[i].id ||
        row.status!==versions[i].status || row.withdrawn_at!==versions[i].withdrawn_at))
        throw new ApiError(409,"class_receipt_changed","提交已更新，请重新读取原件。");
    }
    json(res, 200, {
      versions,inputs,releaseId:r.id,...(op==="submission"?{review,readOnly:!review.canGrade}:{}),
      submission: results ? {...receipt,artifact:undefined,selectedResults:results} : receipt.artifact?.version === 2
        ? {...receipt, response:receipt.artifact.response, artifact:undefined}
        : receipt,
      ...(historyOnly ? {historyOnly:true, task:{
        title:r.requirements.title, id:r.task_id, courseId:r.course_id, courseTitle:r.requirements.courseTitle,
        description:"",requirements:[],acceptanceCriteria:[],materials:[],knowledge:[],prerequisites:[],
        expectedOutput:"",workflowTemplateId:"",minimumRuns:0,cases:[],
      }}
        : {task:op==="submission" ? {...brief(r.requirements),cases:r.requirements.cases??[]} : brief(r.requirements)}),
      revision: r.draft_revision,
      ...round(r.round_id),
      studentId: d.student_id,
      student: (d.profiles as unknown as { display_name: string }).display_name,
    });
    return;
  }
  throw missing();
});
