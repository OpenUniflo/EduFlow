import {executePractice} from "./practiceCommand.js";
import { requireSafeSubmission } from "./submissionPrivacy.js";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { ApiError } from "./http.js";
import { parseAssignmentResponse } from "./assignmentEvaluator.js";
import type { AssignmentResponse, HistoricalPracticeReceipt } from "../../src/shared/learning/assignmentAttempt.js";

type Row = Record<string, unknown>;

export type AssistantSubmissionInput = {
  client: SupabaseClient;
  practice?:import("./assistantPracticeTurn.js").AssistantPracticeTurn;
  server: SupabaseClient;
  user: User;
  courseId: string;
  assignmentId: string;
  note?: string;
  link?: string;
  attachmentSourceIds?: string[];
  evaluator?: "ai" | "teacher";
  idempotencyKey: string;
};

export type AssistantSubmissionResult = HistoricalPracticeReceipt | {
  historyOnly?:false;
  status: "accepted" | "needs_revision" | "submitted";
  attemptId: string;
  resultId: string;
  outcome: "passed" | "failed" | "pending";
  accepted: boolean;
  evaluatorKind?: string;
  duplicate: boolean;
  feedback?: Row;
};

function buildResponse(assignment: Row, input: AssistantSubmissionInput): AssignmentResponse {
  const note = input.note?.trim().slice(0, 8_000) ?? "";
  const link = input.link?.trim().slice(0, 2_000) ?? "";
  if (link && !/^https?:\/\/[^\s]+$/i.test(link)) throw new ApiError(400, "invalid_assignment_link", "链接必须以 http:// 或 https:// 开头");
  const body = [note, ...(link ? [`链接：${link}`] : [])].filter(Boolean).join("\n");
  requireSafeSubmission({ body, attachmentSourceIds: input.attachmentSourceIds });
  if (!body) throw new ApiError(400, "invalid_assignment_response", "请提供备注或链接");
  const experience = (assignment.experience ?? null) as Row | null;
  const kind = experience?.type === "code" || experience?.type === "trace" ? "code" : "answer";
  const response = kind === "code"
    ? { kind: "code" as const, ...(body ? { code: body } : {}), fileName: "对话提交" }
    : { kind: "answer" as const, text: body };
  const parsed = parseAssignmentResponse(response);
  if (!parsed) throw new ApiError(400, "invalid_assignment_response", "提交内容无法保存");
  return parsed;
}

/**
 * The model-called submission path. It reuses the ordinary server submission
 * rules (published Course, eligibility, attachment ownership, evaluator) and
 * the same immutable Attempt + pending Result transaction as the panel.
 */
export async function submitAssignmentFromAssistant(input: AssistantSubmissionInput): Promise<AssistantSubmissionResult> {
  const { client, server, user, courseId, assignmentId } = input;
  const receipt=await executePractice(client,user.id,{
    action:"submit-assignment",courseId,assignmentId,idempotencyKey:input.idempotencyKey,evaluator:input.evaluator,
    courseRevision:input.practice?.expected(courseId,assignmentId) || undefined,
  },server,(task,revision)=>{
    if(revision)input.practice?.observe(courseId,revision,assignmentId);
    return buildResponse(task,input);
  });
  if(!receipt.attemptId)throw new ApiError(500,"assignment_submission_failed","提交没有保存，请重试。");
  return receipt as AssistantSubmissionResult;
}
