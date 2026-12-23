import {activityScope} from "../../src/shared/learning/courseGroups.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "../_lib/http.js";
import { allRows } from "../_lib/query.js";
import { planCPreview } from "../_lib/planCPreview.js";
import { listOwnClassReceipts, receiptRounds } from "../_lib/classReceipts.js";
import { receiptUrl, submittedWorkUrl, type ClassReceiptSummary } from "../../src/features/course/classroom/receiptLinks.js";
import {
  classSubmissionRecordStatus,
  compareRecordEventsDesc,
  type RecordEvent,
  type RecordLink
} from "../../src/shared/learning/records.js";

export function mapClassSubmissionEvents(receipts: readonly ClassReceiptSummary[]): RecordEvent[] {
  const seen = new Set<string>();
  const events: RecordEvent[] = [];

  for (const receipt of receipts) {
    if (!receipt.id || seen.has(receipt.id)) continue;
    if (!receipt.time || Number.isNaN(new Date(receipt.time).getTime())) continue;
    seen.add(receipt.id);
    const workflow = receipt.workflows?.[0];
    const withdrawnAt = receipt.withdrawnAt ?? undefined;
    const primary: RecordLink = workflow
      ? {
          kind: "workflow",
          label: "查看冻结提交",
          to: submittedWorkUrl(workflow.workflowId, receipt.id, workflow.runId),
          state: { receiptOrigin: "records" }
        }
      : {
          kind: "classwork",
          label: "查看班级提交",
          to: receiptUrl(receipt.delivery, receipt.id),
          state: { receiptOrigin: "records" }
        };
    events.push({
      id: `classwork:${receipt.id}`,
      type: "practice",
      occurredAt: receipt.time,
      title: receipt.title || "班级作业提交",
      ...(receipt.courseId ? { courseId: receipt.courseId } : {}),
      ...(receipt.course ? { courseTitle: receipt.course } : {}),
      status: classSubmissionRecordStatus(receipt.status, Boolean(withdrawnAt)),
      meta: {
        activity:activityScope(receipt.courseId,receipt.taskId,receipt.classId),
        attemptNumber: receipt.attempt,
        ...(receipt.roundNumber ? {roundNumber:receipt.roundNumber} : {}),
        ...(receipt.className ? { className: receipt.className } : {}),
        ...(receipt.revision === undefined ? {} : { taskRevision: receipt.revision }),
        ...(withdrawnAt ? { withdrawnAt } : {})
      },
      links: [primary]
    });
    if(receipt.reviewedAt && Number.isFinite(Date.parse(receipt.reviewedAt))) {
      events.push({...events[events.length-1],id:"class-review:"+receipt.id,type:"evaluation",occurredAt:receipt.reviewedAt,
        ...(receipt.feedback?{feedback:{summary:receipt.feedback,items:[]}}:{}),
        links:[{kind:"classwork",label:"查看班级提交",to:receiptUrl(receipt.delivery,receipt.id),state:{receiptOrigin:"records"}}]});
    }
  }

  return events.sort(compareRecordEventsDesc);
}

/** Reads only the token owner's receipts; only legacy deployments support missing classroom tables. */
export async function readClassSubmissionEvents(
  client: SupabaseClient,
  userId: string
): Promise<RecordEvent[]> {
  let receipts: ClassReceiptSummary[];
  try {
    receipts = await listOwnClassReceipts(client, userId);
  } catch (error) {
    // Some installations predate classroom tables. Never turn an outage or permission error into a zero count.
    if (!planCPreview() && error instanceof ApiError && ["42P01", "PGRST205"].includes(error.code)) return [];
    throw error;
  }
  return mapClassSubmissionEvents(planCPreview()?await receiptRounds(client,receipts):receipts);
}

export async function readClassReadingEvents(client:SupabaseClient,userId:string):Promise<RecordEvent[]> {
  if(!planCPreview())return [];
  const rows=await allRows(client.from("visible_class_readings")
    .select("event_key,completed_at,node_id,course_id,course_title,revision,access_id,class_name,title")
    .eq("student_id",userId).order("event_key"),"Read issued reading records");
  return rows.map(row=>({
    id:"reading:"+row.event_key,type:"reading",status:"read",occurredAt:String(row.completed_at),
    title:String(row.title),courseId:String(row.course_id),courseTitle:String(row.course_title),
    meta:{className:String(row.class_name),courseRevision:Number(row.revision)},
    links:[{kind:"classwork",label:"返回学习点",to:"/classwork/access-"+row.access_id+"/course?"+new URLSearchParams({point:String(row.node_id)})}],
  }));
}
