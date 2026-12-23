import { classRounds } from "./classRounds.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClassReceiptSummary, ClassReceiptWorkflow } from "../../src/features/course/classroom/receiptLinks.js";
import { maxClassSubmissionRuns } from "./classPractice.js";
import { ApiError } from "./http.js";
import { allRows } from "./query.js";

type ReceiptDbRow = Record<string, unknown> & {
  id: string;
  created_at: string;
  status: ClassReceiptSummary["status"];
  feedback?:string|null;reviewed_at?:string|null;
  withdrawn_at?: string | null;
  withdrawal_source?: ClassReceiptSummary["withdrawalSource"];
  delivery: {
    id: string;
    round_id?:string;
    release: {
      class_id: string;
      course_id: string;
      task_id: string;
      draft_revision: number;
      mode?: string;
      title: string;
      course: string;
      teaching_classes: {name: string};
    };
  };
};

const receiptSelect = "source:artifact->>workflowId,workName:artifact->pack->root->definition->>name,workVersion:artifact->>revision,id,created_at,status,delivery:class_task_deliveries!inner(id,student_id,round_id,release:class_task_releases!inner(class_id,course_id,task_id,draft_revision,mode:requirements->>mode,title:requirements->>title,course:requirements->>courseTitle,teaching_classes(name)))";
// Select just the scalars needed by history, including every run available in one submission.
const receiptRunFields = Array.from({ length: maxClassSubmissionRuns }, (_, index) => {
  const definition = `runs->${index}->document->definition`;
  return [
    `w${index}id:${definition}->>workflowId`,
    `w${index}name:${definition}->>name`,
    `w${index}revision:${definition}->>revision`,
    `w${index}run:runs->${index}->>runId`,
    `w${index}case:runs->${index}->>caseId`,
  ];
});
function receiptWorkflows(row: ReceiptDbRow): ClassReceiptWorkflow[] {
  if(typeof row.source==="string"&&row.source)
    return [{workflowId:row.source,name:String(row.workName),revision:Number(row.workVersion)}];
  const workflows: ClassReceiptWorkflow[] = [];
  for (let index = 0; index < maxClassSubmissionRuns; index += 1) {
    const workflowId = row[`w${index}id`];
    const runId = row[`w${index}run`];
    if (typeof workflowId !== "string" || !workflowId) continue;
    if (typeof runId !== "string" || !runId) continue;
    const revision = Number(row[`w${index}revision`]);
    const name = row[`w${index}name`];
    const caseId = row[`w${index}case`];
    workflows.push({
      workflowId,
      name: typeof name === "string" ? name : "",
      revision: Number.isFinite(revision) ? revision : 0,
      runId,
      caseId: typeof caseId === "string" ? caseId : "",
    });
  }
  return workflows;
}

function readReceiptRows(db: SupabaseClient, actor: string, withWithdrawal: boolean) {
  const select = [receiptSelect, ...receiptRunFields.flat()];
  if (withWithdrawal) select.push("withdrawn_at", "withdrawal_source","feedback","reviewed_at");
  return allRows(db.from("class_task_submissions")
    .select(select.join(","))
    .eq("delivery.student_id", actor)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true }), "Read learner class receipts") as Promise<ReceiptDbRow[]>;
}

export async function listOwnClassReceipts(db: SupabaseClient, actor: string): Promise<ClassReceiptSummary[]> {
  let rows: ReceiptDbRow[];
  try {
    rows = await readReceiptRows(db, actor, true);
  } catch (error) {
    // Older published schemas predate withdrawals. All other failures must remain visible.
    if (!(error instanceof ApiError) || !["42703", "PGRST204"].includes(error.code)) throw error;
    rows = await readReceiptRows(db, actor, false);
  }
  const receipts: ClassReceiptSummary[] = [];
  const seen = new Set<string>();
  const attempts = new Map<string, number>();
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const { id: delivery, release } = row.delivery;
    const attempt = (attempts.get(delivery) ?? 0) + 1;
    attempts.set(delivery, attempt);
    receipts.push({
      ...(row.delivery.round_id?{roundId:row.delivery.round_id}:{}),
      id: row.id,
      delivery,
      classId: release.class_id,
      courseId: release.course_id,
      taskId: release.task_id,
      course: release.course,
      ...(release.mode === "instruction" ? {mode:"instruction" as const} : {}),
      title: release.title,
      className: release.teaching_classes.name,
      revision: release.draft_revision,
      attempt,
      status: row.status,
      ...(row.reviewed_at?{reviewedAt:row.reviewed_at,feedback:row.feedback??undefined}:{}),
      withdrawnAt: row.withdrawn_at ?? null,
      withdrawalSource: row.withdrawal_source ?? null,
      time: row.created_at,
      workflows: receiptWorkflows(row)
    });
  }
  return receipts.reverse();
}

export async function receiptRounds(db:SupabaseClient,receipts:ClassReceiptSummary[]){
  const round=await classRounds(db,receipts.flatMap(r=>r.roundId?[r.roundId]:[]));
  return receipts.map(r=>r.roundId?{...r,...round(r.roundId)}:r);
}
