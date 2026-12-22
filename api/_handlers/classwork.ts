import { outputConnections,type OutputUse } from "../../src/features/course/learningPoints/outputConnections.js";
import { readOutputSnapshot } from "../../src/features/course/learningPoints/outputSnapshot.js";
import { readClassMapPoints } from "../_lib/classMapPoints.js";
import { classPointProgress } from "../_lib/classPointProgress.js";
import { assertSharedEdgesIntact, resolveReferences } from "../_lib/courseReferences.js";
import { planCPreview } from "../_lib/planCPreview.js";
import { courseAccessForStudent, readCourseAccess } from "../_lib/classCourseAccess.js";
import { hasReading, releaseIssues } from "../../src/features/course/classroom/courseRelease.js";
import { prerequisiteDeliveries } from "../../src/shared/learning/deliveryVersion.js";
import {remapDocuments} from "../../src/features/workflow/domain/v2/workflowPackage.js";
import { deploymentFeatures } from "../_lib/runtime.js";
import { readWorkArtifact, type WorkArtifact } from "../../src/features/course/classroom/workArtifact.js";
import {classRounds} from "../_lib/classRounds.js";
import {allRows} from "../_lib/query.js";
import {createHash} from 'node:crypto';
import {teachingPack,type TeachingPack} from '../../src/features/workflow/domain/v2/teachingPack.js';
import {workflowSecretProjection} from '../_lib/workflowV2Protocol.js';
import {checkFiles} from "./workflowFiles.js";
import {caseSchema,refs} from "../../src/features/workflow/domain/v2/files.js";
import {publicTask} from "../../src/features/course/classroom/assessment.js";
import { listOwnClassReceipts } from "../_lib/classReceipts.js";
import { loadTemplatePackage } from "../_lib/workflowTemplatePackage.js";
import { createEditorV2 } from "../../src/features/workflow/domain/v2/factory.js";
import { schemaDiagnostics,validateSchemaValue } from "../../src/features/workflow/domain/v2/validation.js";
import type {
  WorkflowDefinitionV2,
  WorkflowDocumentV2,
} from "../../src/features/workflow/domain/v2/types.js";
import { issuedCourseMap, issuedReviewOnly, acquiredClassKnowledge, readClassCourseCounts, readClassCourseGraph, readClassKnowledgeStatuses } from "../_lib/classCourseGraph.js";
import { courseMap, teachingOrder, filterTeachingOrder } from "../../src/features/course/classroom/courseMap.js";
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
  PracticeReceipt,
  PracticeClass,
  PracticeGroup,
  PracticeRun,
} from "../../src/features/course/classroom/model.js";
import { assignmentEligibility } from "../../src/shared/learning/assignmentEligibility.js";

type DB = ReturnType<typeof createServerSupabase>;
type DbError = { code?: string; message?: string };
function data<T>(result: { data: T; error: DbError | null }): T {
  if (result.error) {
    const code = result.error.code;
    if (code === "42501")
      throw new ApiError(
        403,
        "class_forbidden",
        "你没有此班级或任务的操作权限。",
      );
    if (code === "40001" || code === "23505")
      throw new ApiError(
        409,
        "class_conflict",
        "记录已更新或名称重复，请刷新核对后重试。",
      );
    throw new Error("Classwork database operation failed: " + code);
  }
  return result.data;
}
const missing = () =>
  new ApiError(404, "class_not_found", "没有找到你可以访问的班级作业。");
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
const firstRunFields = "source:artifact->>workflowId,artifactVersion:artifact->>revision,runId:runs->0->>runId,workflowId:runs->0->document->definition->>workflowId";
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
async function latestReceipts(db: DB, deliveries: string[], withWorkflow = false) {
  if (!deliveries.length) return new Map<string, PracticeReceipt>();
  const rows = data(
    await db.rpc("classwork_latest_receipts", { p_deliveries: deliveries }),
  ) as (PracticeReceipt & { delivery_id: string })[];
  if (withWorkflow) {
    // Resolve just the two link fields for the latest authorized receipts. Large classes
    // must not send an unbounded IN clause, or transfer full workflow documents.
    for (let start = 0; start < rows.length; start += 80) {
      const batch = rows.slice(start, start + 80);
      const refs = data(await db.from("class_task_submissions")
        .select("id," + firstRunFields).in("id", batch.map(row => row.id))) as unknown as
        {id:string;workflowId:string|null;runId:string|null;source?:string;artifactVersion?:string}[];
      const byId = new Map(refs.map(ref => [ref.id, ref]));
      for (const row of batch) {
        const ref = byId.get(row.id);
        if (ref?.source) row.work = {workflowId:ref.source, revision:Number(ref.artifactVersion)};
        else if (ref?.workflowId && ref.runId) row.work = {workflowId:ref.workflowId,runId:ref.runId};
      }
    }
  }
  return new Map(rows.map((row) => [row.delivery_id, row]));
}
async function ownedClasses(db: DB, actor: string): Promise<PracticeClass[]> {
  return data(await db.rpc("classwork_teacher_classes", { p_actor: actor }));
}
function templateIssue(task: PracticeTask, definition?: {schemaVersion:string;inputSchema:NonNullable<PracticeTask["inputSchema"]>}) {
  if (task.mode === "instruction") return;
  if((task.guidance??task.rubric)?.source==="choose" && task.inputSchema)definition={schemaVersion:"2.0",inputSchema:task.inputSchema}
  if (definition?.schemaVersion !== "2.0") return {field:"template" as const,reason:"所选工作流不可用，请重新选择"};
  if((task.guidance??task.rubric) && (schemaDiagnostics(definition.inputSchema).length||task.outputSchema&&schemaDiagnostics(task.outputSchema).length))return {field:"template" as const,reason:"请检查任务输入及输出结构"}
  const invalid = task.cases.find(c => !validateSchemaValue(caseSchema(definition.inputSchema,c.input),c.input).valid);
  return invalid ? {field:"cases" as const,reason:"请补全「"+invalid.name+"」的案例输入"} : undefined;
}
function safePack(input:unknown){
  try {
    const raw=input as TeachingPack;
    if(!Array.isArray(raw.children)||raw.children.length>32)throw Error();
    const doc=teachingPack(raw);
    const serialized=JSON.stringify(doc);
    if(Buffer.byteLength(serialized)>524288||JSON.stringify(workflowSecretProjection(doc))!==serialized||
      /"(?:password|authorization|headers|cookie|credentials|connections|runs|secrets|environmentVariables|apiKey)"\s*:/i.test(serialized))throw Error();
    return doc;
  } catch {throw new ApiError(422,"invalid_teaching_version","请检查工作流结构、子流程及私密配置，教学版本不能超过 512 KB。")}
}
async function ownPack(db:DB,actor:string,id:string){
  const row=data(await db.from("teaching_workflow_versions").select("document").eq("owner_user_id",actor).eq("id",parse(uuid,id.slice(6))).maybeSingle());
  if(!row)throw missing();
  return safePack(row.document);
}

async function draft(db: DB, actor: string, courseId: string) {
  const course = data(
    await db
      .from("courses")
      .select("author_user_id")
      .eq("id", courseId)
      .maybeSingle(),
  );
  if (course?.author_user_id !== actor) throw missing();
  const row = data(
    await db
      .from("course_authoring_drafts")
      .select("author_user_id,revision,payload")
      .eq("course_id", courseId)
      .maybeSingle(),
  );
  if (!row || row.author_user_id !== actor)
    throw new ApiError(422, "save_course_first", "请先保存自己的课程草稿。");
  const { previewRuntime: runtime, state } = row.payload as SavedCourseDraft;
  const covered = [
    ...new Set(runtime.curriculumCoverages.map((c) => c.nodeId)),
  ];
  const nodes =
    data(
      await db
        .from("knowledge_nodes")
        .select("id,title,description,current_revision_id")
        .eq("status", "active")
        .eq("scope", "global")
        .in("id", covered),
    ) ?? [];
  const candidates = state.addedKnowledgeCandidates.filter(
    (n) => covered.includes(n.id) && n.id.startsWith("draft-"),
  );
  const preview = planCPreview();
  if(preview && nodes.some(n=>!state.pointReferences?.[n.id]))
    throw new ApiError(409,"reference_review_required","请先在课程中核对旧版学习点来源，再发布。");
  const notes = preview ? await resolveReferences(db,state,nodes) : state.learningNotes;
  if (preview && covered.some(id=>!nodes.some(n=>n.id===id) && !candidates.some(n=>n.id===id)))
    throw new ApiError(409,"point_unavailable","课程包含已不可用的学习点，请先核对。");
  const facts = new Map(
    [...candidates, ...nodes].map((n) => [
      n.id,
      { title: n.title, description: n.description },
    ]),
  );
  const source = buildClassTasks(
    runtime,
    new Map([...facts].map(([id, n]) => [id, n.title])),state.materialVersions,
    preview ? new Set(candidates.map(n => n.id)) : undefined, preview,
  );
  const candidatesForRelease = source.tasks;
  source.tasks = [];
  for (const task of candidatesForRelease) {
    if (task.mode === "instruction") { source.tasks.push(task); continue; }
    if((task.guidance??task.rubric)?.source==="choose"){
      const issue=templateIssue(task)
      if(issue)source.excluded.push({id:task.id,title:task.title,node:task.practicePointId ?? task.knowledge[0].id,...issue})
      else source.tasks.push(task)
      continue
    }
    if(task.workflowTemplateId.startsWith("teach:")){
      const starter=await ownPack(db,actor,task.workflowTemplateId);
      const def=starter.root.definition;
      const issue=templateIssue({...task,outputSchema:def.outputSchema},def);
      const mismatch=task.cases.find(c=>c.expected!==undefined&&!validateSchemaValue({...def.outputSchema,required:[]},c.expected).valid);
      if(issue||mismatch)source.excluded.push({id:task.id,title:task.title,node:task.practicePointId ?? task.knowledge[0].id,...(issue??{field:"cases" as const,reason:"请核对「"+mismatch?.name+"」的预期输出"})});
      else source.tasks.push({...task,starter,inputSchema:def.inputSchema,outputSchema:def.outputSchema});
      continue;
    }
    const tpl = data(await db.from("workflow_templates")
      .select("id,definition,editor_document,dependency_manifest").eq("id",task.workflowTemplateId).maybeSingle());
    const issue = templateIssue(task,tpl?.definition);
    if (issue) {
      source.excluded.push({id:task.id,title:task.title,node:task.practicePointId ?? task.knowledge[0].id,...issue});
      continue;
    }
    if (!tpl) continue;
    task.inputSchema = tpl.definition.inputSchema;
    if((task.guidance??task.rubric))task.outputSchema=tpl.definition.outputSchema;
    source.tasks.push(task);
    const pack = await loadTemplatePackage(db, tpl);
    function doc(
      definition: WorkflowDefinitionV2,
      editor: WorkflowDocumentV2["editor"] | undefined,
    ) {
      return {
        definition,
        editor: editor?.nodes ? editor : createEditorV2(definition),
      };
    }
    task.starter = {
      root: doc(tpl.definition, tpl.editor_document),
      children:
        pack?.children.map((c) =>
          doc(
            {
              ...c.definition,
              workflowId: c.id,
              revision: c.revision,
            } as WorkflowDefinitionV2,
            c.editor as WorkflowDocumentV2["editor"],
          ),
        ) ?? [],
    };
  }
  const sharedEdges=covered.length ? data(await db.from("knowledge_edges").select("id,source_node_id,target_node_id,prerequisite_strength,reason").eq("relation","prerequisite").eq("lifecycle_status","active").in("source_node_id",covered).in("target_node_id",covered))??[] : [];
  if(preview) assertSharedEdgesIntact(state,sharedEdges);
  const map = courseMap(
    runtime,
    facts,
    notes,
    state.knowledgeOrder,
    [...sharedEdges.map(e=>({id:e.id,source:e.source_node_id,target:e.target_node_id,strength:e.prerequisite_strength,reason:e.reason})),...state.addedDependencies.filter(e=>e.relation==="prerequisite")].filter(e=>!state.removedDependencyIds.includes(e.id)),state.materialVersions,
  );
  const included = new Set(source.tasks.map((t) => t.id));
  if(preview) map.teaching=filterTeachingOrder(teachingOrder(runtime),included);
  for (const ch of map.chapters)
    for (const n of ch.nodes) {
      n.tasks = n.tasks.filter((t) => included.has(t.id));
      if (preview && state.requiredReadings?.includes(n.id)) {
        if (!candidates.some(c=>c.id===n.id) || !n.content.trim())
          throw new ApiError(422,"invalid_reading","必读正文必须是当前课程自建学习点的非空内容。");
        n.readingRequired=true;
      }
      const shared = nodes.find(row=>row.id===n.id);
      if (preview && shared) n.revisionId = state.pointReferences?.[n.id]?.revisionId ?? shared.current_revision_id;
    }
  return { ...source, drafts:source.excluded.map(item=>item.title), map, revision: row.revision };
}
function brief(requirements: PracticeTask) {
  const { starter, ...task } = publicTask(requirements);
  void starter;
  return {...task,inputSchema:task.inputSchema ?? starter?.root.definition.inputSchema};
}
async function releaseFor(db: DB, id: string) {
  const r = data(
    await db.from("class_task_releases").select("*").eq("id", id).maybeSingle(),
  );
  if (!r) throw missing();
  return r;
}
function currentDeliveries() {
  return planCPreview() ? "visible_class_deliveries" : "class_task_deliveries";
}

async function issuedTasks(db: DB, actor: string, r: { class_id: string; course_id: string }) {
  // All issued tasks determine the current course edition, even when a
  // prerequisite was retained from an earlier edition for this student.
  const issued = await allRows(db.from(currentDeliveries())
    .select("id,round_id,class_task_releases!inner(task_id,draft_revision,published_at,title:requirements->>title)")
    .eq("student_id", actor)
    .eq("class_task_releases.class_id", r.class_id)
    .eq("class_task_releases.course_id", r.course_id)
    .order("id"), "Read prerequisite editions") as {
      id: string; round_id: string;
      class_task_releases: { task_id: string; draft_revision: number; published_at: string; title: string };
    }[];
  const round = await classRounds(db, issued.map(row => row.round_id));
  return issued.map(row => ({
    id: row.id,
    title: row.class_task_releases.title,
    taskId: row.class_task_releases.task_id,
    revision: row.class_task_releases.draft_revision,
    publishedAt: row.class_task_releases.published_at,
    ...round(row.round_id),
  }));
}

async function authorizedDelivery(db: DB, actor: string, id: string) {
  const d = data(
    await db
      .from(currentDeliveries())
      .select("*")
      .eq("id", id)
      .eq("student_id", actor)
      .maybeSingle(),
  );
  if (!d) throw missing();
  const r = await releaseFor(db, d.release_id);
  const member = data(
    await db
      .from("teaching_class_members")
      .select("class_id")
      .eq("class_id", r.class_id)
      .eq("student_id", actor)
      .maybeSingle(),
  );
  if (!member) throw missing();
  return { d, r };
}

async function canStartIssuedPoints(db: DB, actor:string,
  release:{class_id:string;course_id:string;draft_revision:number}, pointIds:string[]) {
  const grants=(await courseAccessForStudent(db,actor)).filter(g=>
    g.classId===release.class_id && g.courseId===release.course_id);
  const grant=grants.find(g=>g.revision===release.draft_revision);
  // Only the membership-filtered delivery view can supply legacy tasks.
  // A missing grant never qualifies a new placement or a reading.
  if(!grant) return undefined;
  const issued=await issuedTasks(db,actor,release);
  const receipts=await latestReceipts(db,issued.map(row=>row.id));
  return issuedReviewOnly(db,actor,grant.courseId,grant.revision,pointIds,{
    grant,rows:issued.map(row=>({...row,latest:receipts.get(row.id)})),
    currentRevision:Math.max(...grants.map(g=>g.revision)),
  });
}

async function deliveryFor(db: DB, actor: string, id: string, withHistory = false) {
  const { d, r } = await authorizedDelivery(db, actor, id);
  const task = r.requirements as PracticeTask;
  const previous = await latestReceipts(db, [id], true);
  const history = withHistory
    ? (data(
        await db
          .from("class_task_submissions")
          .select(
            "id,created_at,status,withdrawn_at,withdrawal_source,metrics,source:artifact->>workflowId,workflowId:runs->0->document->definition->>workflowId",
          )
          .eq("delivery_id", id)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false }),
      ) ?? [])
    : [];
  const classroom = data(
    await db
      .from("teaching_classes")
      .select("name")
      .eq("id", r.class_id)
      .single(),
  );
  const knowledge = !task.knowledge.length ? [] :
    data(
      await db
        .from("user_knowledge_states")
        .select("node_id,status")
        .eq("user_id", actor)
        .in(
          "node_id",
          task.knowledge.map((n) => n.id),
        ),
    ) ?? [];
  let dependencies: string[] = [];
  if (task.prerequisites.length) {
    const selected = prerequisiteDeliveries(await issuedTasks(db, actor, r), r.draft_revision, task.prerequisites);
    const receipts = await latestReceipts(db, selected.filter((key): key is string => key !== undefined));
    dependencies = selected.map(key => key && !receipts.get(key)?.withdrawn_at && receipts.get(key)?.status === "accepted" ? "accepted" : "not_started");
  }
  const preview=planCPreview();
  const ids=task.knowledge.map(n=>n.id);
  const validPlacement=task.practicePointId ? !ids.length : ids.length>0;
  const gate=preview && validPlacement ? await canStartIssuedPoints(db,actor,r,
    task.practicePointId ? [task.practicePointId] : ids) : undefined;
  const scoped=preview && (gate!==undefined || !!task.practicePointId);
  const ready=gate===true;
  const reason = assignmentEligibility({
    published: true,
    coverageValid: !scoped || ready,
    verifiedPracticePoint: !!task.practicePointId && ready,
    knowledgeStatuses: task.knowledge.map(
      (n) => knowledge.find((k) => k.node_id === n.id)?.status,
    ),
    hardDependencyStatuses: dependencies,
    browserReview: scoped ? ready : process.env.EDUFLOW_BROWSER_RUNTIME === "1" ||
      (process.env.VITE_EDUFLOW_BROWSER_RUNTIME === "true" && task.knowledge.length > 0 &&
       await issuedReviewOnly(db, actor, r.course_id, r.draft_revision, task.knowledge.map(n => n.id))),
  }).reason;
  return {
    id,
    ...(await classRounds(db,[r.round_id]))(r.round_id),
    releaseId: r.id,
    revision: r.draft_revision,
    className: classroom?.name ?? "",
    started: !!d.started_at,
    task,
    latest: previous.get(id) ?? null,
    history,
    blocked: reason,
  };
}
async function ownedRelease(db: DB, actor: string, id: string) {
  const r = await releaseFor(db, id);
  if (
    !data(
      await db
        .from("teaching_classes")
        .select("id")
        .eq("id", r.class_id)
        .eq("teacher_id", actor)
        .maybeSingle(),
    )
  )
    throw missing();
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
      .from(currentDeliveries())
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
async function rowsFor(db: DB, round: string, withWorkflow = false) {
  const ds =
    data(
      await db
        .from("class_task_deliveries")
        .select(
          "id,release_id,started_at,profiles!inner(display_name),class_task_releases!inner(draft_revision)",
        )
        .eq("round_id", round),
    ) ?? [];
  const receipts = await latestReceipts(
    db,
    ds.map((d) => d.id), withWorkflow,
  );
  return ds.map((d) => ({
    id: d.id,
    student: (d.profiles as unknown as { display_name: string }).display_name,
    version: (d.class_task_releases as unknown as { draft_revision: number })
      .draft_revision,
    started: !!d.started_at,
    latest: receipts.get(d.id) ?? null,
  }));
}
export default handleApi(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const preview = planCPreview();
  const { user } = await createUserSupabase(req),
    db = createServerSupabase(),
    actor = user.id;
  const op = req.query.action,
    b = req.body ?? {};
  const writes = ["save-output","revoke-output","complete-reading","pin-workflow","check-case","save-class", "publish", "start", "submit", "review", "withdraw"];
  if (req.method !== (writes.includes(String(op)) ? "POST" : "GET"))
    return methodNotAllowed(
      res,
      writes.includes(String(op)) ? ["POST"] : ["GET"],
    );
  if (
    ![
      "counts",
      "mine",
      "my-receipts",
      "own-workflow",
      "course-map",
      "map-points",
      "complete-reading",
      "delivery",
      "start",
      "submit",
      "withdraw",
      "own-submission",
      "outputs","save-output","revoke-output",
    "check-case",
    ].includes(String(op))
  ) {
    const role = data(
      await db.from("profiles").select("role").eq("id", actor).maybeSingle(),
    )?.role;
    if (role !== "teacher" && role !== "admin") throw missing();
  }
  if (op==="map-points") {
    json(res,200,{learningPoints:preview,points:preview ? await readClassMapPoints(db,actor) : []});
    return;
  }
  if (op==="complete-reading") {
    if (!preview) throw missing();
    const input=parse(z.object({accessId:z.string().startsWith("access-"),pointId:text}).strict(),b);
    const accessId=parse(uuid,input.accessId.slice(7));
    const grant=await readCourseAccess(db,actor,accessId);
    if (!grant) throw missing();
    if (!await canStartIssuedPoints(db,actor,grant,[input.pointId]))
      throw new ApiError(409,"reading_locked","请先满足学习点的前置要求。");
    const completedAt=data(await db.rpc("complete_class_point_reading",{
      p_actor:actor,p_access:accessId,p_point:input.pointId,
    }));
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
  if (op === "reusable-knowledge") {
    const id=parse(z.string().min(1).max(256),req.query.id);
    const node=data(await db.from("knowledge_nodes").select("id,title,description,current_revision_id").eq("id",id)
      .eq("status","active").eq("scope","global").maybeSingle());
    json(res,200,{title:node?.title??null,...(preview && node ? {reference:{
      revisionId:node.current_revision_id,title:node.title,description:node.description,supplement:"",
    }} : {})});
    return;
  }
  if (op === "classes") {
    json(res, 200, { classes: await ownedClasses(db, actor) });
    return;
  }
  if (op === "directory") {
    const q = parse(z.string().trim().min(1).max(80), req.query.q);
    const result = data(
      await db.rpc("search_teaching_directory", {
        p_actor: actor,
        p_search: q,
      }),
    );
    json(res, 200, { students: result });
    return;
  }
  if (op === "resolve") {
    const keys = parse(z.string().max(5000), req.query.numbers)
      .split(/[\s,，;；]+/)
      .filter(Boolean);
    if (keys.length > 200)
      throw new ApiError(422, "too_many_students", "每次可添加 200 个学号。");
    const rows =
      data(
        await db
          .from("teaching_student_directory")
          .select(
            "student_id,student_number,profiles!teaching_student_directory_student_id_fkey(display_name)",
          )
          .eq("teacher_id", actor)
          .in("student_number", keys),
      ) ?? [];
    json(res, 200, {
      students: rows.map((r) => ({
        id: r.student_id,
        name: (r.profiles as unknown as { display_name: string }).display_name,
        number: r.student_number,
      })),
      missing: keys.filter((k) => !rows.some((r) => r.student_number === k)),
    });
    return;
  }
  if (op === "save-class") {
    const p = parse(
      z.object({
        id: uuid.nullable(),
        name: text.max(100),
        students: ids,
        previous: ids,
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
        }),
      ),
    });
    return;
  }
  if (op === "preview") {
    const courseId=parse(text,req.query.course);
    const source = await draft(db, actor, courseId);
    const points=preview ? source.map.chapters.flatMap(ch=>ch.nodes.filter(n=>!n.revisionId)
      .map(({id,title})=>({id,title}))) : [];
    const counts=points.length ? await allRows(db.from("class_point_audience")
      .select("class_id,node_id,visible_count").eq("teacher_id",actor).eq("course_id",courseId)
      .order("class_id").order("node_id"),"Read current point audience") : [];
    json(res, 200, { ...source, canPublishReading: preview && hasReading(source.map),
      ...(preview ? {audience:{points,counts:counts.map(row=>({
        classId:row.class_id,pointId:row.node_id,visible:Number(row.visible_count),
      }))}} : {}) });
    return;
  }
  if (op === "publish") {
    const p = parse(
      z.object({
        course: text,
        revision: z.number().int().positive(),
        classId: uuid,
        students: ids.min(1),
        mode: z.enum(["update", "new-round", "reissue"]),
        taskId: text.optional(),
        taskIds: z.array(text).optional(),
        // Legacy rounds use md5(...)::uuid, with no RFC version or variant bits.
        expectedRounds: z.record(z.string(), z.guid().nullable()).optional(),
        requestId: uuid,
      }),
      b,
    );
    const source = await draft(db, actor, p.course);
    if (p.revision !== source.revision)
      throw new ApiError(409, "draft_changed", "草稿已更新，请重新预览。");
    const selected = p.taskIds ?? (p.taskId ? [p.taskId] : undefined);
    const tasks = selected ? source.tasks.filter(task => selected.includes(task.id)) : source.tasks;
    if (selected && (tasks.length !== selected.length || (p.taskId && (selected.length !== 1 || selected[0] !== p.taskId))))
      throw new ApiError(409,"selection_changed","任务范围已变更，请重新核对。");
    if((p.taskIds || preview) && !p.expectedRounds)throw new ApiError(409,"missing_preview","请重新核对任务轮次。");
    if (preview && releaseIssues(source.map,source.tasks).length)
      throw new ApiError(422,"invalid_learning_route","请检查空章节、未安排的任务和无法满足的前置条件。");
    for (const task of tasks) for(const sample of task.cases) {
      if (deploymentFeatures().workflowFileMode === "local" && refs(sample.input).length)
        throw new ApiError(422, "local_files_only", "案例文件须由学生在本机选择。");
      await checkFiles(db,actor,sample.input,task.inputSchema,true);
    }
    if (!tasks.length && preview && (!p.taskIds || p.mode !== "update" || !hasReading(source.map))) {
      throw new ApiError(422, "empty_course", "请先添加可阅读的学习点或选择可发布的任务。");
    }
    if (!tasks.length && !preview) throw new ApiError(422,"no_workflow_tasks","请先补全一个可发布的工作流实训。");
    data(
      await db.rpc(preview && p.expectedRounds ? "publish_class_course" : p.expectedRounds?"publish_selected_class_tasks":"publish_class_tasks", {
        ...(p.expectedRounds?{p_expected:p.expectedRounds}:{}),
        p_actor: actor,
        p_class: p.classId,
        p_course: p.course,
        p_revision: p.revision,
        p_map: source.map,
        p_tasks: tasks,
        p_mode: p.mode,
        p_expected_members: p.students,
        p_request: p.requestId,
      }),
    );
    json(res, 200, { published: tasks.length });
    return;
  }
  if (op === "my-receipts") {
    const receipts=await listOwnClassReceipts(db, actor);
    const round=await classRounds(db,receipts.flatMap(r=>r.roundId?[r.roundId]:[]));
    json(res,200,{receipts:receipts.map(r=>r.roundId?{...r,...round(r.roundId)}:r)});
    return;
  }
  if (op === "own-workflow") {
    const workflowId = parse(text, req.query.id);
    const frozen = data(await db.from("class_task_submissions")
      .select("id,created_at,artifact,delivery:class_task_deliveries!inner(student_id)")
      .eq("delivery.student_id",actor).eq("artifact->>workflowId",workflowId)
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
  if (op === "mine") {
    const memberships =
      data(
        await db
          .from("teaching_class_members")
          .select("class_id")
          .eq("student_id", actor),
      ) ?? [];
    if (!memberships.length) {
      json(res, 200, { deliveries: [] });
      return;
    }
    const ds = await allRows(db
          .from(currentDeliveries())
          .select(
            "id,round_id,started_at,class_task_releases!inner(class_id,course_id,task_id,draft_revision,published_at,title:requirements->>title,courseTitle:requirements->>courseTitle,mode:requirements->>mode,guidanceSource:requirements->guidance->>source,reviewVersion:requirements->rubric->>version,teaching_classes!inner(name))",
          )
          .eq("student_id", actor)
          .in(
            "class_task_releases.class_id",
            memberships.map((m) => m.class_id),
          )
          .order("id"),"Read student tasks") as {id:string;round_id:string;started_at:string|null;class_task_releases:unknown}[];
    const round=await classRounds(db,ds.map(d=>d.round_id));
    const receipts = await latestReceipts(
      db,
      ds.map((d) => d.id),
    );
    const deliveries = ds
        .map((d) => {
          const r = d.class_task_releases as unknown as {
            course_id: string;
            task_id: string;
            class_id: string;
            title: string;
            courseTitle: string;
            published_at: string;
            mode?:string; reviewVersion?:string; guidanceSource?:string;
            draft_revision: number;
            teaching_classes: { name: string };
          };
          return {
            ...round(d.round_id),
            id: d.id,
            courseId: r.course_id,
            taskId: r.task_id,
            classId: r.class_id,
            title: r.title,
            courseTitle: r.courseTitle,
            className: r.teaching_classes.name,
            publishedAt: r.published_at,
            revision: r.draft_revision,
            ...(r.mode==="instruction"?{mode:"instruction" as const}:{}),
            assessed:!!r.guidanceSource || r.reviewVersion==="1",
            started: !!d.started_at,
            latest: receipts.get(d.id) ?? null,
          };
        })
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    const access = preview ? await courseAccessForStudent(db, actor) : undefined;
    const counts = req.query.catalog === "1" ? await readClassCourseCounts(db, actor, deliveries, access) : undefined;
    json(res, 200, {deliveries, counts, access});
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
    const snapshot=edition?.course_map as ReturnType<typeof courseMap>|undefined;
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
    const acquired=acquiredClassKnowledge(statuses);
    const receipts=grant ? await latestReceipts(db,issued.map(row=>row.id)) : undefined;
    const progress=grant ? classPointProgress(actor,grant,snapshot,issued.map(row=>({...row,latest:receipts?.get(row.id)})),
      grantedRevision,new Set(acquired)) : {learned:acquired};
    const uses=grant ? await allRows(db.rpc("class_output_connections",{p_actor:actor,p_access:grant.id.slice(7)})
      .order("source_delivery").order("target_delivery").order("basis"),"Read course output connections") as OutputUse[] : [];
    json(res, 200, {map, revision: r.draft_revision, ...progress, statuses, graph,
      ...(grant ? {connections:outputConnections(map,r.draft_revision,issued,uses)} : {})});
    return;
  }
  if (op === "owned-courses") {
    const courses = data(
      await db
        .from("courses")
        .select("id,title,lifecycle,target_outcome,class_scoped")
        .eq("author_user_id", actor)
        .order("created_at", { ascending: false }),
    ) ?? [];
    const ids = courses.map(c => c.id);
    if (!ids.length) { json(res, 200, { courses: [] }); return; }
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
    const templateIds = [...new Set([...byCourse.values()].flatMap(d=>(d.runtime as SavedCourseDraft["previewRuntime"])?.assignments?.flatMap(a=>a.workflowTemplateId?[a.workflowTemplateId]:[]) ?? []))];
    const templates = templateIds.length ? data(await db.from("workflow_templates").select("id,definition").in("id",templateIds)) ?? [] : [];
    const definitions = new Map(templates.map(t=>[t.id,t.definition]));
    const pinned=templateIds.filter(id=>id.startsWith("teach:")).map(id=>id.slice(6)).filter(id=>uuid.safeParse(id).success);
    if(pinned.length) for(const row of data(await db.from("teaching_workflow_versions").select("id,definition:document->root->definition").eq("owner_user_id",actor).in("id",pinned))??[])definitions.set("teach:"+row.id,row.definition);
    const published = new Map<string,number>();
    for (const e of data(editions) ?? []) published.set(e.course_id, Math.max(e.revision, published.get(e.course_id) ?? 0));
    json(res, 200, { learningPoints:preview, courses: courses.map(c => {
      const d = byCourse.get(c.id);
      const rt = d?.runtime as SavedCourseDraft["previewRuntime"] | undefined;
      const edition = published.get(c.id);
      const ready = c.class_scoped && rt ? buildClassTasks(rt,new Map(rt.curriculumCoverages.map(c=>[c.nodeId,c.nodeId])),{},preview ? new Set(rt.curriculumCoverages.map(c=>c.nodeId).filter(id=>id.startsWith("draft-"))) : undefined,preview).tasks.filter(t=>!templateIssue(t,definitions.get(t.workflowTemplateId))).length : undefined;
      return { ...c, title: rt?.course.title ?? c.title, goal: rt?.course.targetOutcome ?? c.target_outcome,
        lifecycle: c.lifecycle === "archived" ? "archived" : edition ? "published" : c.lifecycle,
        chapters: rt?.chapters.length ?? chapters.filter(row=>row.course_id===c.id).length,
        knowledge: new Set(rt?.curriculumCoverages.map(k => k.nodeId) ?? coverages.filter(row=>row.course_id===c.id).map(row=>row.node_id)).size,
        ready, tasks: rt?.assignments.length ?? assignments.filter(row=>row.course_id===c.id).length, edition, updatedAt:d?.updated_at, revision: d?.revision };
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
  if (op==="outputs" || op==="save-output" || op==="revoke-output") {
    if (!preview) throw missing();
    const d=await deliveryFor(db,actor,parse(uuid,req.query.id));
    if (parse(uuid,op==="outputs" ? req.query.releaseId : b.releaseId)!==d.releaseId)
      throw new ApiError(409,"task_updated","题面已更新，请刷新后核对成果。");
    const scope={p_actor:actor,p_delivery:d.id,p_release:d.releaseId};
    if (op==="revoke-output") {
      data(await db.rpc("revoke_practice_output",{...scope,p_snapshot:parse(uuid,b.snapshot)}));
      json(res,200,{revoked:true});
      return;
    }
    if (d.blocked) throw new ApiError(409,"class_task_locked",d.blocked);
    if (op==="outputs") {
      const snapshot=req.query.snapshot ? parse(uuid,req.query.snapshot) : null;
      const rows=data(await db.rpc("practice_outputs_for",{...scope,p_snapshot:snapshot}));
      if(snapshot && !rows?.length) throw missing();
      const trace=snapshot ? data(await db.rpc("practice_output_trace",{...scope,p_snapshot:snapshot})) : undefined;
      json(res,200,{outputs:rows,trace});
      return;
    }
    const input=parse(z.strictObject({releaseId:uuid,outputId:text,requestId:uuid,confirmed:z.literal(true),sources:z.record(text,uuid).optional(),body:z.unknown()}),b);
    let body;
    try {body=readOutputSnapshot(d.task,input.outputId,input.body);}
    catch {throw new ApiError(422,"invalid_output","请检查成果字段、案例、版本及隐私信息。");}
    const id=data(await db.rpc("save_linked_practice_output",{...scope,p_sources:input.sources??{},p_request:input.requestId,p_output:input.outputId,p_body:body}));
    json(res,200,{id});
    return;
  }
  if (op === "check-case" || op === "delivery" || op === "start" || op === "submit") {
    const d = await deliveryFor(db, actor, parse(uuid, req.query.id), op === "delivery");
    if (op === "delivery") {
      json(res, 200, {...d,task:publicTask(d.task)});
      return;
    }
    if (d.blocked) throw new ApiError(409, "class_task_locked", d.blocked);
    if (d.releaseId !== parse(uuid, b.releaseId))
      throw new ApiError(409, "task_updated", "题面已更新，请刷新再开始。");
    if (op === "start") {
      data(
        await db.rpc("start_class_delivery", {
          p_actor: actor,
          p_delivery: d.id,
          p_release: d.releaseId,
        }),
      );
      json(res, 200, { started: true });
      return;
    }
    if(op==="check-case") throw new ApiError(410,"local_only","运行结果仅保留在本机，请刷新页面。");
    const body = parse(z.object({releaseId:uuid,requestId:uuid,artifact:z.unknown(),
      inputs:z.record(text,uuid).optional()}).strict(),b);
    const linked=preview && !!d.task.outputContract?.references.length;
    if(!linked && Object.keys(body.inputs ?? {}).length) throw new ApiError(422,"unexpected_inputs","本任务未配置引用。");
    let artifact: WorkArtifact | ReturnType<typeof readAnswerArtifact>;
    if (d.task.mode === "instruction") {
      artifact = readAnswerArtifact(body.artifact);
    } else try {
      artifact = readWorkArtifact(body.artifact,d.task);
    } catch {
      throw new ApiError(422,"invalid_artifact","请检查作品结构、资源需求、隐私信息和任务输入输出格式。");
    }
    const id = data(await db.rpc(linked ? "submit_with_practice_outputs" : "submit_class_artifact",{
      ...(linked ? {p_inputs:body.inputs ?? {}} : {}),
      p_actor:actor,p_delivery:d.id,p_release:d.releaseId,p_request:body.requestId,p_artifact:artifact
    }));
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
              "id,class_id,course_id,task_id,round_id,draft_revision,published_at,requirements->>courseTitle,requirements->>title",
            )
            .in(
              "class_id",
              classes.map((c) => c.id),
            )
            .order("published_at", { ascending: false }).order("id"), "Read teaching rounds") as {id:string;class_id:string;course_id:string;task_id:string;round_id:string;draft_revision:number;published_at:string;courseTitle:string;title:string}[])
      : [];
    // One batched lookup per page for the whole teacher workspace, not per course/round.
    const rounds=Array.from(new Set(releases.map(r=>r.round_id)));
    const round=await classRounds(db,rounds);
    const summaries=new Map<string,{version:number;pending:boolean;status?:string}[]>();
    for(let start=0;start<rounds.length;start+=60){
      for(let offset=0;;offset+=500){
        const page=data(await db.from("class_task_deliveries").select("id,round_id,class_task_releases!inner(draft_revision)").in("round_id",rounds.slice(start,start+60)).order("id").range(offset,offset+499))??[];
        const receipts=await latestReceipts(db,page.map(d=>d.id));
        for(const d of page){
          const list=summaries.get(d.round_id)??[];
          list.push({version:(d.class_task_releases as unknown as {draft_revision:number}).draft_revision,status:receipts.get(d.id)?.status,pending:receipts.get(d.id)?.status==="submitted"});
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
        submitted: rows.filter(row=>row.status).length,
        accepted: rows.filter(row=>row.status==="accepted").length,
        id: r.id,
        classId: r.class_id,
        className: classes.find((c) => c.id === r.class_id)!.name,
        courseId: r.course_id,
        courseTitle: r.courseTitle,
        taskId: r.task_id,
        taskTitle: r.title,
        publishedAt: r.published_at,
        revision: r.draft_revision,
        deliveredVersions: [...new Set(rows.map(row => row.version))].sort((a, b) => a - b),
        pending: rows.filter((s) => s.pending).length,
      });
    }
    json(res, 200, { groups });
    return;
  }
  if(op==="teaching-edition"){
    const course=parse(text,req.query.course);
    const revision=parse(z.coerce.number().int().positive(),req.query.revision);
    const owner=data(await db.from("courses").select("id").eq("id",course).eq("author_user_id",actor).maybeSingle());
    if(!owner)throw missing();
    const edition=data(await db.from("class_course_editions").select("course_map").eq("course_id",course).eq("revision",revision).maybeSingle());
    if(!edition)throw missing();
    if (req.query.scope === "class") {
      // Derive the available classes from the authenticated teacher's actual
      // releases. A course edition may be delivered to classes in subsets.
      const rows = data(await db.from("class_task_releases")
        .select("class_id,draft_revision,teaching_classes!inner(name,teacher_id)")
        .eq("course_id", course).eq("teaching_classes.teacher_id", actor)
        .order("published_at", {ascending:false})) ?? [];
      if (preview) {
        const published = data(await db.from("class_course_publications")
          .select("class_id,draft_revision:revision,teaching_classes!inner(name,teacher_id)")
          .eq("course_id",course).eq("teaching_classes.teacher_id",actor).order("revision",{ascending:false})) ?? [];
        rows.push(...published);
      }
      const classes = [...new Map(rows.filter(row => row.draft_revision === revision)
        .map(row => [row.class_id, {id:row.class_id, name:(row.teaching_classes as unknown as {name:string}).name}])).values()];
      const classId = req.query.classId ? parse(uuid, req.query.classId) : classes[0]?.id;
      if (!classId || !classes.some(item => item.id === classId)) throw missing();
      const releases = data(await db.from("class_task_releases")
        .select("id,task_id,requirements,teaching_classes!inner(teacher_id)")
        .eq("course_id",course).eq("draft_revision",revision).eq("class_id",classId)
        .eq("teaching_classes.teacher_id",actor).order("published_at",{ascending:false})) ?? [];
      const latest = new Map<string, typeof releases[number]>();
      for (const release of releases) if (!latest.has(release.task_id)) latest.set(release.task_id,release);
      const snapshot = edition.course_map as ReturnType<typeof courseMap>;
      const map = preview ? issuedCourseMap(snapshot, [...latest.values()].map(row=>({
        id:row.id,taskId:row.task_id,title:row.requirements.title,revision,publishedAt:""
      })),revision) : snapshot;
      const graph = await readClassCourseGraph(db, course, map, preview ? revision : undefined);
      json(res,200,{map, graph, classes, classId, revision,
        versions:[...new Set(rows.map(row=>row.draft_revision))].sort((a,b)=>b-a),
        tasks:[...latest.values()].map(row=>({...brief(row.requirements),releaseId:row.id}))});
      return;
    }
    const releases=data(await db.from("class_task_releases").select("task_id,requirements,teaching_classes!inner(teacher_id)").eq("course_id",course).eq("draft_revision",revision).eq("teaching_classes.teacher_id",actor))??[];
    json(res,200,{map:edition.course_map,tasks:[...new Map(releases.map(x=>[x.task_id,brief(x.requirements)])).values()]});return;
  }
  if (op === "task-editions") {
    const course = parse(text, req.query.course), task = parse(text, req.query.task);
    const rows = data(await db.from("class_task_releases")
      .select("id,class_id,draft_revision,requirements,teaching_classes!inner(name,teacher_id)")
      .eq("teaching_classes.teacher_id", actor).eq("course_id",course).eq("task_id",task)
      .order("published_at",{ascending:false})) ?? [];
    const seen = new Set<string>();
    const editions = rows.flatMap(row => {
      const className = (row.teaching_classes as unknown as {name:string}).name;
      const key = row.class_id + ":" + row.draft_revision;
      if (seen.has(key)) return [];
      seen.add(key);
      return [{id:row.id, revision:row.draft_revision, classId:row.class_id, className, task:brief(row.requirements)}];
    });
    json(res,200,{editions}); return;
  }
  if (op === "roster") {
    const r = await ownedRelease(db, actor, parse(uuid, req.query.id));
    const releases = data(await db.from("class_task_releases").select("draft_revision,requirements")
      .eq("round_id", r.round_id).eq("class_id", r.class_id).eq("course_id", r.course_id).eq("task_id", r.task_id));
    json(res, 200, {
      requirements: Object.fromEntries((releases ?? []).map(v => [v.draft_revision, brief(v.requirements)])),
      rows: await rowsFor(db, r.round_id, true),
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
    if (!s) throw missing();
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
    if (op === "review") {
      const p = parse(
        z.object({
          status: z.enum(["accepted", "needs_revision"]),
          feedback: z.string().trim().min(1).max(5000),
          criteria:z.array(z.object({index:z.number().int().nonnegative(),result:z.enum(["达到","需修改"]),note:z.string().trim().max(500)})).max(100).optional(),
        }),
        b,
      );
      const criteria=(r.requirements as PracticeTask).acceptanceCriteria;
      const lines=(p.criteria??[]).map(j=>{
        if(!criteria[j.index])throw new ApiError(422,"invalid_criterion","请选择本次题面的任务要求。");
        return criteria[j.index]+" · "+j.result+(j.note?" · "+j.note:"");
      });
      const reviewed = await db.rpc("review_class_submission", {
        p_actor: actor,
        p_submission: id,
        p_status: p.status,
        p_feedback: [p.feedback, ...lines].join("\n"),
      });
      if (reviewed.error) {
        if (reviewed.error.code === "42501") throw missing();
        if (reviewed.error.message?.includes("class_submission_withdrawn"))
          throw new ApiError(
            409,
            "submission_withdrawn",
            "本次提交已撤回，不能再评价。",
          );
        if (reviewed.error.code === "23505" || reviewed.error.message?.includes("class_submission_already_reviewed"))
          throw new ApiError(409, "already_reviewed", "本次提交已评价。");
        throw new Error("Classwork review failed: " + reviewed.error.code);
      }
      const receipt = (Array.isArray(reviewed.data) ? reviewed.data[0] : null) as
        | {
            submission_id: string;
            submission_status: string;
            submission_feedback: string;
          }
        | undefined;
      json(res, 200, {
        saved: true,
        receipt: receipt
          ? {
              id: receipt.submission_id,
              status: receipt.submission_status,
              feedback: receipt.submission_feedback,
            }
          : null,
      });
      return;
    }
    // The owner retains the receipt after leaving a class, not the course materials.
    const historyOnly = preview && op === "own-submission" && !data(await db
      .from("visible_class_deliveries").select("id").eq("id",s.delivery_id)
      .eq("student_id",actor).maybeSingle());
    const versions = data(
      await db
        .from("class_task_submissions")
        .select("id,created_at,status,withdrawn_at,withdrawal_source")
        .eq("delivery_id", s.delivery_id)
        .order("created_at", { ascending: false }),
    );
    const receipt = data(
        await db
          .from("class_task_submissions")
          .select(receiptFields + ",runs,artifact,artifact_digest")
          .eq("id", id)
          .single(),
      ) as unknown as {artifact?:{version:number;response?:unknown}};
    const inputs=preview && r.requirements.outputContract?.references?.length
      ? data(await db.rpc("submitted_practice_outputs",{p_actor:actor,p_submission:id})) : undefined;
    json(res, 200, {
      versions,inputs,
      submission: receipt.artifact?.version === 2
        ? {...receipt, response:receipt.artifact.response, artifact:undefined}
        : receipt,
      ...(historyOnly ? {historyOnly:true, task:{
        title:r.requirements.title, id:r.task_id, courseId:r.course_id, courseTitle:r.requirements.courseTitle,
        description:"",requirements:[],acceptanceCriteria:[],materials:[],knowledge:[],prerequisites:[],
        expectedOutput:"",workflowTemplateId:"",minimumRuns:0,cases:[],
      }}
        : {task:op==="submission" ? {...brief(r.requirements),cases:r.requirements.cases} : brief(r.requirements)}),
      revision: r.draft_revision,
      ...(await classRounds(db,[r.round_id]))(r.round_id),
      studentId: d.student_id,
      student: (d.profiles as unknown as { display_name: string }).display_name,
    });
    return;
  }
  throw missing();
});
