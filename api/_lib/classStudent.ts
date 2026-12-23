import type { createServerSupabase } from "./supabase.js";
import { ApiError } from "./http.js";
import { planCPreview } from "./planCPreview.js";
import { classRounds } from "./classRounds.js";
import { allRows } from "./query.js";
import { courseAccessForStudent } from "./classCourseAccess.js";
import { issuedReviewOnly,readClassCourseCounts } from "./classCourseGraph.js";
import { issuedOutputSources, prerequisiteDeliveries } from "../../src/shared/learning/deliveryVersion.js";
import { assignmentEligibility } from "../../src/shared/learning/assignmentEligibility.js";
import type { PracticeReceipt,PracticeTask } from "../../src/features/course/classroom/model.js";

export type DB = ReturnType<typeof createServerSupabase>;
type DbError = { code?: string; message?: string };
export function data<T>(result: { data: T; error: DbError | null }): T {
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
export const missing = () =>
  new ApiError(404, "class_not_found", "没有找到你可以访问的班级作业。");
const firstRunFields = "source:artifact->>workflowId,artifactVersion:artifact->>revision,runId:runs->0->>runId,workflowId:runs->0->document->definition->>workflowId";
export async function latestReceipts(db: DB, deliveries: string[], withWorkflow = false) {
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
export async function releaseFor(db: DB, id: string) {
  const r = data(
    await db.from("class_task_releases").select("*").eq("id", id).maybeSingle(),
  );
  if (!r) throw missing();
  return r;
}
export function currentDeliveries() {
  return planCPreview() ? "visible_class_deliveries" : "class_task_deliveries";
}

export async function issuedTasks(db: DB, actor: string, r: { class_id: string; course_id: string }) {
  // All issued tasks determine the current course edition, even when a
  // prerequisite was retained from an earlier edition for this student.
  const issued = await allRows(db.from(currentDeliveries())
    .select("id,round_id,started_at,class_task_releases!inner(task_id,draft_revision,published_at,title:requirements->>title)")
    .eq("student_id", actor)
    .eq("class_task_releases.class_id", r.class_id)
    .eq("class_task_releases.course_id", r.course_id)
    .order("id"), "Read prerequisite editions") as {
      id: string; round_id: string; started_at:string|null;
      class_task_releases: { task_id: string; draft_revision: number; published_at: string; title: string };
    }[];
  const round = await classRounds(db, issued.map(row => row.round_id));
  return issued.map(row => ({
    id: row.id,started:!!row.started_at,
    title: row.class_task_releases.title,
    taskId: row.class_task_releases.task_id,
    revision: row.class_task_releases.draft_revision,
    publishedAt: row.class_task_releases.published_at,
    ...round(row.round_id),
  }));
}

export async function authorizedDelivery(db: DB, actor: string, id: string) {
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

type IssuedRelease={class_id:string;course_id:string;draft_revision:number};

// Use a request-local snapshot for both the point gate and task prerequisites.
// No state survives a request or crosses an actor, class or edition boundary.
async function issuedContext(db:DB,actor:string,release:IssuedRelease){
  const rows=await issuedTasks(db,actor,release);
  const receipts=await latestReceipts(db,rows.map(row=>row.id));
  return {rows,receipts};
}
async function issuedGate(db:DB,actor:string,release:IssuedRelease,pointIds:string[],
  context:Promise<Awaited<ReturnType<typeof issuedContext>>>,operation:"reading"|"practice",practiceTaskId?:string) {
  const [all,{rows,receipts}]=await Promise.all([courseAccessForStudent(db,actor),context]);
  const grants=all.filter(g=>g.classId===release.class_id && g.courseId===release.course_id);
  const grant=grants.find(g=>g.revision===release.draft_revision);
  // Only the membership-filtered delivery view can supply legacy tasks.
  if(!grant)return undefined;
  if(operation==="practice" && grant.micro?.some(path=>pointIds.includes(path.pointId) && path.required && path.completedAt===undefined))
    return {ready:false,pendingMicro:true};
  const ready=await issuedReviewOnly(db,actor,grant.courseId,grant.revision,pointIds,{
    grant,operation,practiceTaskId,rows:rows.map(row=>({...row,latest:receipts.get(row.id)})),
    currentRevision:Math.max(...grants.map(g=>g.revision)),
  });
  return {ready,pendingMicro:false};
}
export async function canStartIssuedPoints(db: DB,actor:string,release:IssuedRelease,pointIds:string[]) {
  return (await issuedGate(db,actor,release,pointIds,issuedContext(db,actor,release),"reading"))?.ready;
}

export async function deliveryFor(db: DB, actor: string, id: string, withHistory = false) {
  const { d, r } = await authorizedDelivery(db, actor, id);
  const task = r.requirements as PracticeTask;
  const ids=task.knowledge.map(n=>n.id);
  const target=task.practicePointId?[task.practicePointId]:ids;
  const validPlacement=task.practicePointId ? !ids.length : ids.length>0;
  const preview=planCPreview();
  const context=(preview && validPlacement) || task.prerequisites.length ? issuedContext(db,actor,r) : undefined;
  const [previous,historyRows,classRow,knowledgeRows,round,gate,issued]=await Promise.all([
    latestReceipts(db,[id],true),
    withHistory ? db.from("class_task_submissions")
      .select("id,created_at,status,withdrawn_at,withdrawal_source,metrics,source:artifact->>workflowId,workflowId:runs->0->document->definition->>workflowId")
      .eq("delivery_id",id).order("created_at",{ascending:false}).order("id",{ascending:false}) : null,
    db.from("teaching_classes").select("name").eq("id",r.class_id).single(),
    ids.length ? db.from("user_knowledge_states").select("node_id,status").eq("user_id",actor).in("node_id",ids) : null,
    classRounds(db,[r.round_id]),
    preview && validPlacement && context ? issuedGate(db,actor,r,target,context,"practice",task.practicePointId ? r.task_id : undefined) : undefined,
    context
  ]);
  const history=historyRows ? data(historyRows)??[] : [];
  const classroom=data(classRow);
  const knowledge=knowledgeRows ? data(knowledgeRows)??[] : [];
  const keys = issued ? prerequisiteDeliveries(issued.rows,r.draft_revision,task.prerequisites) : [];
  const dependencies=keys.map(key=>{
    const latest=key && issued?.receipts.get(key);
    return latest && !latest.withdrawn_at && latest.status==="accepted" ? "accepted":"not_started";
  });
  const scoped=preview && (gate!==undefined || !!task.practicePointId);
  const ready=gate?.ready===true;
  const eligibility = assignmentEligibility({
    published: true,
    positionIssue:preview&&!validPlacement?(task.practicePointId?"damaged":"missing"):undefined,
    status:previous.get(id)?.status??(d.started_at?"started":"not_started"),
    pendingMicro:gate?.pendingMicro,
    coverageValid: !scoped || ready,
    verifiedPracticePoint: !!task.practicePointId && ready,
    knowledgeStatuses: task.knowledge.map(
      (n) => knowledge.find((k) => k.node_id === n.id)?.status,
    ),
    hardDependencyStatuses: dependencies,
    browserReview: scoped ? ready : process.env.EDUFLOW_BROWSER_RUNTIME === "1" ||
      (process.env.VITE_EDUFLOW_BROWSER_RUNTIME === "true" && task.knowledge.length > 0 &&
       await issuedReviewOnly(db, actor, r.course_id, r.draft_revision, task.knowledge.map(n => n.id))),
  });
  const currentRound = round(r.round_id);
  const pending = new Set(keys.filter((_, index) => dependencies[index] !== "accepted"));
  const titles = scoped && eligibility.knowledgeReady && !gate?.pendingMicro && pending.size
    ? issued?.rows.filter(row => pending.has(row.id)).map(row => row.title) : undefined;
  const references = task.outputContract?.references;
  const outputSources = scoped && issued && references?.length
    ? issuedOutputSources(issued.rows, r.draft_revision, currentRound.roundNumber, references) : undefined;
  return {
    id,
    ...currentRound,
    ...(outputSources ? {outputSources} : {}),
    releaseId: r.id,
    revision: r.draft_revision,
    className: classroom?.name ?? "",
    started: !!d.started_at,
    task,
    latest: previous.get(id) ?? null,
    history,
    blocked: titles?.length ? eligibility.reason + "待通过：" + titles.join("、") : eligibility.reason,
  };
}
export async function studentCatalog(db:DB,actor:string,catalog:boolean) {
    const preview=planCPreview();
    const memberships =
      data(
        await db
          .from("teaching_class_members")
          .select("class_id")
          .eq("student_id", actor),
      ) ?? [];
    if (!memberships.length) {
      return { deliveries: [], counts:[], access:[] };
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
    const counts = catalog ? await readClassCourseCounts(db, actor, deliveries, access) : undefined;
    return {deliveries, counts, access};
  }
