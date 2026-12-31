import {taskSummary} from "../../src/features/course/classroom/labels.js";
import {readClassRules,releaseFields,type IssuedRow} from "./classPracticeTerms.js";
import {issuedDependencyStatus} from "../../src/features/course/classroom/classPracticeFacts.js";
import {issuedEligibility} from "../../src/features/course/classroom/issuedPractice.js";
import type { createServerSupabase } from "./supabase.js";
import { ApiError } from "./http.js";
import { planCPreview } from "./planCPreview.js";
import { classRounds } from "./classRounds.js";
import { allRows } from "./query.js";
import { courseAccessForStudent } from "./classCourseAccess.js";
import { issuedReviewOnly, resolveIssuedGate,readClassCourseCounts } from "./classCourseGraph.js";
import { deliveriesForTask, issuedOutputSources } from "../../src/shared/learning/deliveryVersion.js";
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
    if (code === "PT409" && result.error.message==="practice_input_changed")
      throw new ApiError(409,"practice_input_changed","所选成果已失效，请重新选择。");
    if (code === "PT409" && result.error.message==="class_issue_changed")
      throw new ApiError(409,"class_issue_changed","作业授权、前置要求或回执已变化。请刷新核对，本次操作没有保存。");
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
export async function latestReceipts(db: DB, deliveries: string[], withWorkflow:boolean|string = false) {
  if (!deliveries.length) return new Map<string, PracticeReceipt>();
  const rows = data(
    await db.rpc("classwork_latest_receipts", { p_deliveries: deliveries }),
  ) as (PracticeReceipt & { delivery_id: string })[];
  if (withWorkflow) {
    // Resolve just the two link fields for the latest authorized receipts. Large classes
    // must not send an unbounded IN clause, or transfer full workflow documents.
    const linked=typeof withWorkflow==="string" ? rows.filter(row=>row.delivery_id===withWorkflow) : rows;
    for (let start = 0; start < linked.length; start += 80) {
      const batch = linked.slice(start, start + 80);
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

export async function issuedTasks(db: DB, actor: string, r: { class_id: string; course_id: string }) {
  // Include history, but pair teaching facts only within the selected issue.
  const issued = await allRows(db.from("visible_class_deliveries")
    .select("issue_peers,id,release_id,round_id,started_at,class_task_releases!inner("+releaseFields+")")
    .eq("student_id", actor)
    .eq("class_task_releases.class_id", r.class_id)
    .eq("class_task_releases.course_id", r.course_id)
    .order("id"), "Read prerequisite editions") as IssuedRow[];
  const [round,rules]=await Promise.all([classRounds(db,issued.map(row=>row.round_id)),readClassRules(db,issued)]);
  return issued.map(row => ({
    id: row.id,releaseId:row.release_id,issuePeers:row.issue_peers,started:!!row.started_at,completion:rules.get(row.id),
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
      .from("visible_class_deliveries")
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
async function issuedContext(db:DB,actor:string,release:IssuedRelease,focus?:string){
  const rows=await issuedTasks(db,actor,release);
  const receipts=await latestReceipts(db,rows.map(row=>row.id),focus);
  const target=focus && rows.find(row=>row.id===focus);
  const scoped=target ? deliveriesForTask(rows,target) : undefined;
  return {rows,receipts,scoped};
}
async function issuedGate(db:DB,actor:string,release:IssuedRelease,pointIds:string[],
  context:Promise<Awaited<ReturnType<typeof issuedContext>>>,operation:"reading"|"practice",practiceTaskId?:string) {
  const [all,{rows,receipts,scoped}]=await Promise.all([courseAccessForStudent(db,actor),context]);
  const grants=all.filter(g=>g.classId===release.class_id && g.courseId===release.course_id);
  const grant=grants.find(g=>g.revision===release.draft_revision);
  // Only the membership-filtered delivery view can supply legacy tasks.
  if(!grant)return undefined;
  const gate=await resolveIssuedGate(db,actor,grant.courseId,grant.revision,pointIds,{
    grant,operation,practiceTaskId,rows:(scoped?[...scoped.values()]:rows).map(row=>({...row,latest:receipts.get(row.id)})),
    currentRevision:Math.max(...grants.map(g=>g.revision)),
  });
  return {...gate,accessId:grant.id.slice("access-".length)};
}
export async function canStartIssuedPoints(db: DB,actor:string,release:IssuedRelease,pointIds:string[]) {
  return (await issuedGate(db,actor,release,pointIds,issuedContext(db,actor,release),"reading"))?.ready;
}

// Older SQL upgrades can preserve a receipt and its placement even when
// there is no complete runnable task. Do not manufacture the missing prompt,
// inputs or standards, or let this delivery enter a new run.
export function issuedTaskComplete(release:{task_id:string;course_id:string;requirements:unknown}) {
  const task=release.requirements as PracticeTask;
  if(!task || task.id!==release.task_id || task.courseId!==release.course_id ||
     typeof task.title!=="string" || typeof task.description!=="string" || typeof task.expectedOutput!=="string" ||
     !Array.isArray(task.knowledge) || !task.knowledge.every(item=>typeof item?.id==="string") ||
     !Array.isArray(task.prerequisites) || !Array.isArray(task.materials) || !Array.isArray(task.requirements) ||
     !Array.isArray(task.acceptanceCriteria) || !Number.isInteger(task.minimumRuns) || !Array.isArray(task.cases) ||
     task.minimumRuns>0 && !task.cases.length ||
     !task.cases.every(item=>typeof item?.id==="string" && typeof item.name==="string" && "input" in item))
    return false;
  return true;
}

function readableIssuedTask(release:{task_id:string;course_id:string;requirements:unknown}) {
  if(!issuedTaskComplete(release))
    throw new ApiError(409,"issued_task_incomplete","原发放的任务内容不完整，请联系教师核对题面。");
  return release.requirements as PracticeTask;
}

export function browserReviewPolicy(){
  return process.env.EDUFLOW_BROWSER_RUNTIME==="1" ? "enabled" :
    process.env.VITE_EDUFLOW_BROWSER_RUNTIME==="true" ? "point" : "none";
}

export async function deliveryFor(db: DB, actor: string, id: string, withHistory = false) {
  const { d, r } = await authorizedDelivery(db, actor, id);
  const task=readableIssuedTask(r);
  const ids=task.knowledge.map(n=>n.id);
  const target=task.practicePointId?[task.practicePointId]:ids;
  const validPlacement=task.practicePointId ? !ids.length : ids.length>0;
  const preview=planCPreview();
  const context=issuedContext(db,actor,r,id);
  const [historyRows,classRow,knowledgeRows,round,gate,issued]=await Promise.all([
    withHistory ? db.from("class_task_submissions")
      .select("id,created_at,status,withdrawn_at,withdrawal_source,metrics,source:artifact->>workflowId,workflowId:runs->0->document->definition->>workflowId")
      .eq("delivery_id",id).order("created_at",{ascending:false}).order("id",{ascending:false}) : null,
    db.from("teaching_classes").select("name").eq("id",r.class_id).single(),
    ids.length ? db.from("user_knowledge_states").select("node_id,status").eq("user_id",actor).in("node_id",ids) : null,
    classRounds(db,[r.round_id]),
    preview && validPlacement ? issuedGate(db,actor,r,target,context,"practice",task.practicePointId ? r.task_id : undefined) : undefined,
    context
  ]);
  const history=historyRows ? data(historyRows)??[] : [];
  const classroom=data(classRow);
  const knowledge=knowledgeRows ? data(knowledgeRows)??[] : [];
  const previous=issued.receipts;
  const byId=new Map(issued.rows.map(row=>[row.id,row]));
  const actual=byId.get(id);
  const sources=issued.scoped;
  if(!actual || actual.releaseId!==r.id || !sources)throw missing();
  const keys=task.prerequisites.map(taskId=>sources.get(taskId)?.id);
  const dependencies=keys.map((key,index)=>{
    const row=key?byId.get(key):undefined;
    return issuedDependencyStatus(row && {...row,latest:issued.receipts.get(row.id)},
      task.prerequisites[index],actual,issued.rows,r.draft_revision);
  });
  const scoped=preview && (gate!==undefined || !!task.practicePointId);
  const request={published:true,status:previous.get(id)?.status??(d.started_at?"started":"not_started"),
    hardDependencyStatuses:dependencies};
  const eligibility = scoped && validPlacement
    ? issuedEligibility(gate??{ready:false},request)
    : assignmentEligibility({
      ...request,positionIssue:preview&&!validPlacement?(task.practicePointId?"damaged":"missing"):undefined,
      coverageValid:validPlacement,
      knowledgeStatuses: task.knowledge.map(n=>knowledge.find(k=>k.node_id===n.id)?.status),
      browserReview:browserReviewPolicy()==="enabled" ||
        (browserReviewPolicy()==="point" && task.knowledge.length>0 &&
          await issuedReviewOnly(db,actor,r.course_id,r.draft_revision,ids)),
    });
  const currentRound = round(r.round_id);
  const pending = new Set(keys.filter((_, index) => dependencies[index] !== "accepted"));
  const titles = scoped && eligibility.knowledgeReady && !gate?.pendingMicro && pending.size
    ? issued.rows.filter(row => pending.has(row.id)).map(row => row.title) : undefined;
  const references = task.outputContract?.references;
  const outputSources = scoped && references?.length
    ? issuedOutputSources(issued.rows, r.draft_revision, currentRound.roundNumber, references) : undefined;
  // Only a compare-and-check input for the existing server commands.
  // Neither the browser nor the assistant chooses these receipt identities.
  const issueBasis={access:gate?.accessId,tasks:Object.fromEntries([...sources].map(([taskId,row])=>{
    const event=previous.get(row.id);
    return [taskId,[row.id,row.releaseId,event?.id??null,event?.status??null,event?.reviewed_at??null]];
  }))};
  return {
    id,issueBasis,
    ...currentRound,
    ...(gate?.missingPoints?.length && !eligibility.viewOnly ? {missingPoints:gate.missingPoints} : {}),
    ...(outputSources ? {outputSources} : {}),
    releaseId: r.id,
    revision: r.draft_revision,
    className: classroom?.name ?? "",
    started: !!d.started_at,
    task:{...task,completionCriterion:actual.completion?.criterion},
    completion:actual.completion,
    latest: previous.get(id) ?? null,
    history,
    blocked: titles?.length ? eligibility.reason + "待通过：" + titles.join("、") : eligibility.reason,
  };
}
export async function studentCatalog(db:DB,actor:string,catalog:boolean, withTaskSummaries = false) {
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
          .from("visible_class_deliveries")
          .select(
            "issue_peers,id,release_id,round_id,started_at,class_task_releases!inner("+releaseFields+(withTaskSummaries?",description:requirements->>description":"")+",mode:requirements->>mode,guidanceSource:requirements->guidance->>source,reviewVersion:requirements->rubric->>version,teaching_classes!inner(name))",
          )
          .eq("student_id", actor)
          .in(
            "class_task_releases.class_id",
            memberships.map((m) => m.class_id),
          )
          .order("id"),"Read student tasks") as IssuedRow[];
    const [round,receipts,rules]=await Promise.all([
      classRounds(db,ds.map(d=>d.round_id)),latestReceipts(db,ds.map(d=>d.id)),readClassRules(db,ds),
    ]);
    const deliveries = ds
        .map((d) => {
          const r = d.class_task_releases as unknown as {
            course_id: string;
            task_id: string;
            class_id: string;
            title: string;
            description?: string;
            courseTitle: string;
            published_at: string;
            mode?:string; reviewVersion?:string; guidanceSource?:string;
            draft_revision: number;
            teaching_classes: { name: string };
          };
          return {
            ...round(d.round_id),
            id: d.id,
            releaseId:d.release_id,
            issuePeers:d.issue_peers,
            completion:rules.get(d.id),
            courseId: r.course_id,
            taskId: r.task_id,
            classId: r.class_id,
            title: r.title,
            ...(withTaskSummaries && r.description ? {taskSummary: taskSummary(r.description)} : {}),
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
