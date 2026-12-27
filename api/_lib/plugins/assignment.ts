import {planCPreview} from "../planCPreview.js";
import {withdrawPractice} from "../practiceCommand.js";
import { tool } from "ai";
import { z } from "zod";
import { getAssignmentContext } from "../assistantData.js";
import { practiceReceiptSummary, readPracticeReview } from "../practiceContext.js";
import { submitAssignmentFromAssistant } from "../assistantSubmission.js";
import { createServerSupabase } from "../supabase.js";
import { dataOrThrow } from "../query.js";
import { assistantToolId, safeTool, type AssistantPlugin } from "./types.js";

type Row = Record<string, unknown>;
const text = (row: Row, key: string) => String(row[key]);
const historyOnly = { error: { code: "history_only", message: "历史提交仅供查看。请重新打开需要操作的任务。" } };
const actionOnly = { error: { code: "action_required", message: "请在本次行动中查看或提交任务。" } };

export const assignmentPlugin: AssistantPlugin = {
  id: "assignment",
  title: "实践任务与提交",
  cards: [
    { cardType: "practice", panel: "assignment" },
    { cardType: "submission", panel: "assignment" },
    { cardType: "evaluation", panel: "assignment" }
  ],
  progress: {
    getAssignmentContext: "读取任务要求",
    getPracticeReviewContext: "读取这次提交",
    submitAssignment: "提交实践任务",
    withdrawAssignmentSubmission: "撤回提交",
  },
  writes: {
    submitAssignment: {
      label: "提交实践任务",
      result: (value) => {
        const output = value && typeof value === "object" ? value as Row : {};
        const error = output.error && typeof output.error === "object" ? output.error as Row : null;
        if (error) return { ok: false, title: "提交没有成功", detail: String(error.message ?? error.code ?? "请重试") };
        const status = String(output.status ?? "");
        if (output.historyOnly) return {ok:false,title:"已找到历史提交",detail:"请在学习记录中查看原件，当前任务没有新提交。"};
        const ok = ["submitted", "accepted", "needs_revision"].includes(status);
        const title = status === "accepted" ? "提交已通过" : status === "needs_revision" ? "提交已保存，需要修改" : status === "submitted" ? "提交已保存，待评价" : "提交没有成功";
        const card = typeof output.courseId === "string" && typeof output.assignmentId === "string"
          ? { cardType: "practice" as const, courseId: output.courseId, assignmentId: output.assignmentId, ...(typeof output.revision==="string"?{revision:output.revision}:{}), compact: true }
          : undefined;
        return {
          ok,
          title,
          ...(typeof output.attemptNumber === "number" ? { detail: `第 ${output.attemptNumber} 次提交` } : typeof output.attemptId === "string" ? { detail: `提交编号 ${output.attemptId.slice(0, 8)}` } : {}),
          ...(typeof output.attemptId === "string" ? { attemptId: output.attemptId } : {}),
          ...(status === "submitted" && output.evaluatorKind === "ai" && output.duplicate === false ? { evaluationPending: true } : {}),
          ...(card ? { card } : {})
        };
      }
    },
    withdrawAssignmentSubmission: {
      label: "撤回提交",
      result: (value) => {
        const output = value && typeof value === "object" ? value as Row : {};
        const error = output.error && typeof output.error === "object" ? output.error as Row : null;
        if (error) return { ok: false, title: "撤回没有成功", detail: String(error.message ?? error.code ?? "请重试") };
        const status = String(output.status ?? "");
        const ok = status === "withdrawn" || status === "already_withdrawn";
        const card = !output.actionRunId && typeof output.courseId === "string" && typeof output.assignmentId === "string"
          ? { cardType: "practice" as const, courseId: output.courseId, assignmentId: output.assignmentId, ...(typeof output.revision==="string"?{revision:output.revision}:{}), compact: true }
          : undefined;
        return {
          ok,
          title: ok ? "已撤回" : "撤回没有成功",
          detail: ok && output.attemptNumber != null ? `第 ${Number(output.attemptNumber)} 次提交` : status === "attempt_not_found" ? "没有可撤回的提交" : undefined,
          ...(typeof output.attemptId === "string" ? { attemptId: output.attemptId } : {}),
          ...(card ? { card } : {})
        };
      }
    }
  },
  tools: ({ client, user, context, dependencies }) => ({
    getAssignmentContext: tool({
      description: "Read one Course-owned Assignment, its Knowledge coverage, direct Assignment dependencies, the learner's Assignment state, and the learner's full owned Attempt history (including withdrawn Attempts). submissionSummary contains authoritative totalSubmissions, withdrawnSubmissions, countingSubmissions and latestCountingSubmission; transcribe those numbers, never count mySubmissions yourself. Call this tool before answering any question about submission counts, history or which Attempt currently counts.",
      inputSchema: z.object({ courseId: assistantToolId, assignmentId: assistantToolId }),
      execute: ({ courseId, assignmentId }: { courseId: string; assignmentId: string }) => safeTool(async () => {
        // An archived receipt has its own title and result. A live task with
        // the same ID cannot describe it, or be used to count today's work.
        if(context.attemptId){
          if(courseId!==context.courseId || assignmentId!==context.assignmentId)return historyOnly;
          return {historyOnly:true,practiceReview:await practiceReceiptSummary(client,user.id,context)};
        }
        if(context.actionRunId)return actionOnly;
        return getAssignmentContext(client,user,courseId,assignmentId,dependencies.practice);
      })
    }),
    getPracticeReviewContext: tool({
      description: "Read the authenticated learner's formal Practice submission, original file contents, Assignment scenario/criteria, Action/Edge and latest Result/feedback. Teaching feedback only; no grading or business writes.",
      inputSchema: z.object({ attemptId: z.string().uuid() }),
      execute: ({ attemptId }: { attemptId: string }) => safeTool(() => readPracticeReview(client, user.id, attemptId, context.attemptId || context.actionRunId ? context : undefined))
    }),
    withdrawAssignmentSubmission: tool({
      description: "Withdraw one of the authenticated learner's own Assignment Attempts. Learner-owned and reversible, so do not ask for a confirmation card. Every call revalidates ownership, Course, Assignment and Attempt server-side. Call getAssignmentContext first and identify the exact Attempt from submissionSummary/mySubmissions; pass that attemptId. Never infer the receipt from recency.",
      inputSchema:z.object({courseId:assistantToolId.optional(),assignmentId:assistantToolId.optional(),attemptId:z.string().uuid()}),
      execute:({courseId,assignmentId,attemptId}:{courseId?:string;assignmentId?:string;attemptId:string})=>safeTool(async()=>{
        if(context.classEntryId)return {status:"classwork_required"};
        if(context.attemptId)return historyOnly;
        const receipt=await withdrawPractice(client,user.id,{courseId,assignmentId,attemptId,source:"assistant",actionRunId:context.actionRunId});
        return {...receipt,actionRunId:context.actionRunId,status:receipt.alreadyWithdrawn?"already_withdrawn":"withdrawn",countedAsEvidence:false};
      })
    }),
    submitAssignment: tool({
      description: "Submit the authenticated learner's own Assignment only when the conversation clearly means to submit it (for example 帮我交 / 提交吧 / 这是结果). Do not call for 帮我看看 or a request for feedback. If it is genuinely unclear, ask one short question instead. The server revalidates the published Course, Assignment eligibility, text-only submission and evaluator; the Attempt is immutable and AI evaluation uses the ordinary flow. Use the attachmentSourceIds from the current learner turn; omit them only when the learner attached no file. Never invent content or an attempt result.",
      inputSchema: z.object({ courseId: assistantToolId.optional(), assignmentId: assistantToolId.optional(), note: z.string().trim().max(8000).optional(), link: z.string().trim().max(2000).optional(), evaluator: z.enum(["ai", "teacher"]).optional() }),
      execute: ({ courseId, assignmentId, note, link, evaluator }: { courseId?: string; assignmentId?: string; note?: string; link?: string; evaluator?: "ai" | "teacher" }) => safeTool(async () => {
        if(context.classEntryId)return {status:"classwork_required"};
        if(context.attemptId)return historyOnly;
        if(context.actionRunId)return actionOnly;
        if(planCPreview() && courseId && courseId!==context.courseId && !assignmentId)return {status:"assignment_required"};
        const resolvedCourseId = courseId ?? context.courseId;
        let resolvedAssignmentId = assignmentId ?? context.assignmentId;
        if (!resolvedCourseId) return { status: "assignment_required" };
        if (!resolvedAssignmentId && !planCPreview()) {
          const latest = await client.from("learning_attempts").select("assignment_id").eq("user_id", user.id).eq("course_id", resolvedCourseId).order("submitted_at", { ascending: false }).limit(1).maybeSingle();
          const row = dataOrThrow(latest.data as Row | null, latest.error, "Assistant latest Assignment for submit");
          if (row) resolvedAssignmentId = text(row, "assignment_id");
        }
        if (!resolvedAssignmentId) return { status: "assignment_required" };
        const turnId = dependencies.turnId ?? `${Date.now()}`;
        const idempotencyKey = `assistant:${turnId}:${resolvedAssignmentId}`.slice(0, 160);
        const resolvedLink = link ?? dependencies.links?.[0];
        const submitted = await submitAssignmentFromAssistant({
          client, server: createServerSupabase(), user, practice:dependencies.practice, courseId: resolvedCourseId, assignmentId: resolvedAssignmentId,
          ...(note ? { note } : {}), ...(resolvedLink ? { link: resolvedLink } : {}),
          ...(evaluator ? { evaluator } : {}), idempotencyKey
        });
        if(submitted.historyOnly)return {...submitted,courseId:resolvedCourseId,assignmentId:resolvedAssignmentId};
        console.info(`assistant_submit attempt=${submitted.attemptId} status=${submitted.status} outcome=${submitted.outcome}`);
        return { ...submitted, revision:dependencies.practice?.expected(resolvedCourseId,resolvedAssignmentId), courseId: resolvedCourseId, assignmentId: resolvedAssignmentId, attachmentCount: 0 };
      })
    })
  })
};
