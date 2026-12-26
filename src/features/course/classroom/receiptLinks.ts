import { practiceDestination } from "../../../shared/learning/practiceLink.js";
import { issuedTaskKey } from "../../../shared/learning/deliveryVersion.js";
import type { PracticeReceipt } from "./model";
import type { WorkflowSummaryV2 } from "@/features/workflow/domain/v2/types";

export type ClassReceiptWorkflow = { workflowId: string; name: string; revision: number; runId?: string; caseId?: string };

export type ClassReceiptSummary = {
  reviewedAt?:string;feedback?:string;
  positions?:import("../../../shared/learning/courseLocations").PracticeLocation[];
  mode?:"instruction"|"workflow";
  roundId?:string; roundNumber?:number; roundOpenedAt?:string;
  id: string; delivery: string; classId: string; courseId: string; taskId: string;
  course: string; title: string; className: string; revision: number; attempt: number;
  status: PracticeReceipt["status"]; withdrawnAt?: string | null; withdrawalSource?: PracticeReceipt["withdrawal_source"]; time: string; workflows?: ClassReceiptWorkflow[];
};

export function receiptWorkflowSummaries(receipts: ClassReceiptSummary[]): WorkflowSummaryV2[] {
  return receipts.flatMap(receipt => (receipt.workflows ?? []).map(work => ({
    workflowId: work.workflowId,
    name: work.name,
    revision: work.revision,
    description: "",
    sourceName: [receipt.className, "题面 v" + receipt.revision, receipt.course].join(" · "),
    updatedAt: receipt.time,
  })));
}

export function receiptTaskKey(receipt: ClassReceiptSummary) {
  if (!receipt.classId || !receipt.courseId || !receipt.taskId) return receipt.delivery;
  return issuedTaskKey(receipt);
}

export function receiptUrl(delivery: string, id: string) {
  return practiceDestination({ kind: "class", deliveryId: delivery, receiptId: id });
}

/** A submission selects a frozen revision of a real workflow in the standard work route. */
export function submittedWorkUrl(workflowId: string, submissionId: string, runId?: string, context?: URLSearchParams) {
  const query = new URLSearchParams(context);
  query.set("submission", submissionId);
  if (runId) query.set("run", runId);
  else query.delete("run");
  return "/works/" + encodeURIComponent(workflowId) + "?" + query;
}

export function teacherSubmissionUrl(submissionId: string, work: {workflowId:string;runId?:string} | undefined, filters: URLSearchParams) {
  const query = new URLSearchParams(filters);
  query.set("review", "1");
  return work ? submittedWorkUrl(work.workflowId, submissionId, work.runId, query)
    : "/teaching/submissions/" + encodeURIComponent(submissionId) + "?" + query;
}
