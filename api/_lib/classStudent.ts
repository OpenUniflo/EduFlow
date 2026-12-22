import type { createServerSupabase } from "./supabase.js";
import { ApiError } from "./http.js";
import { planCPreview } from "./planCPreview.js";
import { classRounds } from "./classRounds.js";
import { allRows } from "./query.js";
import { courseAccessForStudent } from "./classCourseAccess.js";
import { issuedReviewOnly,readClassCourseCounts } from "./classCourseGraph.js";
import { prerequisiteDeliveries } from "../../src/shared/learning/deliveryVersion.js";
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

export async function canStartIssuedPoints(db: DB, actor:string,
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

export async function deliveryFor(db: DB, actor: string, id: string, withHistory = false) {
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
