import { recordFeedbackComment } from "./recordsFeedback.js";

/**
 * One learner-facing vocabulary for a Course Assignment (实践任务). Every card,
 * panel, task row and course view reads these labels instead of keeping its own
 * copy. The evaluator kind only changes whether the learner is waiting for AI
 * or a teacher; it never changes the object identity.
 */
export type AssignmentLifecycleStatus =
  | "unverified"
  | "not_started"
  | "not-started"
  | "started"
  | "in-progress"
  | "submitted"
  | "needs_revision"
  | "accepted"
  | "completed";

export type AssignmentPresentationTone = "ok" | "warn" | "brand" | "quiet";

export type AssignmentPresentation = {
  label: string;
  tone: AssignmentPresentationTone;
  detail: string;
};

export const historicalPendingResult = {
  tone: "pending",
  label: "历史结果",
  detail: "这是当时的提交记录。本次提交已有后续评价。"
} as const;

/** A pending Result records the requested evaluator, not an evaluation run.
 * Only a successful status lookup with no run establishes not_started. */
export function pendingAiEvaluation(status?: string) {
  switch (status) {
    case "not_started":
      return { tone: "pending", label: "待开始 AI 评价", detail: "提交已保存，AI 评价尚未开始。" } as const;
    case "running":
      return { tone: "evaluating", label: "评价中", detail: "AI 评估者正在逐条核对验收标准。" } as const;
    case "failed":
      return { tone: "unavailable", label: "评价暂时不可用", detail: "AI 评价未能完成，本次提交已保留。" } as const;
    case "handed_off":
      return { tone: "handed_off", label: "已改交老师", detail: "这次提交已转给老师验收。" } as const;
    case "succeeded":
      return { tone: "pending", label: "AI 评价已完成", detail: "这里显示的是评价前的提交记录。" } as const;
    default:
      return { tone: "pending", label: "待评价", detail: "提交已保存，等待评价。" } as const;
  }
}

/** Learner-facing copy is owned by feedback code, never by evaluator prose. */
const PRACTICE_FEEDBACK_TEXT: Record<string, string> = {
  manual_review_required: "提交内容已记录，等待老师验收。",
  ai_evaluation_pending: pendingAiEvaluation().detail,
  ai_evaluation_passed: "所有验收标准均已通过，正式结果已保存。",
  ai_evaluation_needs_revision: "有验收标准尚未满足，请根据逐条反馈补充后再次提交。",
  ai_evaluation_handed_off: "这次提交已改交老师验收，结果会保存在同一条提交里。",
  ai_evaluation_unavailable: "AI 评估者暂时无法完成评价，本次提交仍然保留。可以重试或改交老师。",
  teacher_accepted: "老师已通过这次提交，正式结果已保存。",
  trace_response_invalid: "这次回答与任务要求不一致，请重新查看执行记录后再提交。",
  trace_root_cause_found: "你找到了最早出错的步骤。",
  trace_root_cause_missed: "还没有找到最早出错的步骤，请重新查看执行记录。",
  response_kind_mismatch: "提交内容与任务要求不一致，请按任务要求重新提交。"
};

export function practiceFeedbackText(code?: string, outcome?: string) {
  const mapped = code ? PRACTICE_FEEDBACK_TEXT[code] : undefined;
  if (mapped) return mapped;
  if (outcome === "passed") return "已通过验收，正式结果已保存。";
  if (outcome === "failed" || outcome === "needs_revision") return "这次提交未通过，请根据反馈调整后再次提交。";
  return "提交已记录，等待评估者验收。";
}

export function savedPracticeFeedback(message: unknown, code: unknown, outcome: unknown, trustedComment = true) {
  if (typeof message !== "string" || !message.trim()) return undefined;
  const feedbackCode = typeof code === "string" ? code : undefined;
  // Preserve authored comments in any language. Known system defaults use
  // the same description on the submission, its history and review cards.
  return recordFeedbackComment(message, feedbackCode, trustedComment)
    ?? practiceFeedbackText(feedbackCode, typeof outcome === "string" ? outcome : undefined);
}

export function hasStartedAssignment(status?: string): boolean {
  return Boolean(status && status !== "not_started" && status !== "not-started");
}

export function assignmentStatusPresentation(
  status?: string,
  evaluation?: { status?: string; evaluator?: string; outcome?: string } | null
): AssignmentPresentation {
  if(status==="unverified")return {label:"完成依据待核对",tone:"warn",detail:"原发放或评价依据不完整，请联系教师核对。"};
  if(status==="completed")return {label:"已完成",tone:"ok",detail:"保留原有完成记录。"};
  if (status === "accepted" || evaluation?.outcome === "passed") {
    return { label: "已通过", tone: "ok", detail: "结果已保存。" };
  }
  if (status === "needs_revision" || evaluation?.outcome === "failed") {
    return { label: "需要修改", tone: "warn", detail: "根据上次反馈补充后再交。" };
  }
  if (status === "submitted") {
    if (evaluation?.status === "handed_off" || (evaluation?.evaluator && evaluation.evaluator !== "ai")) {
      return { label: "待老师评价", tone: "quiet", detail: "提交已保存，等待老师验收。" };
    }
    return { label: "待评价", tone: "warn", detail: "提交已保存，评价结果会写回这里。" };
  }
  if (status === "started" || status === "in-progress") {
    return { label: "进行中", tone: "brand", detail: "在右侧工作区继续；提交后内容会被保存。" };
  }
  return { label: "未开始", tone: "quiet", detail: "打开实践任务开始。" };
}

/** The action label follows the real lifecycle state; it never promises a page jump. */
export function assignmentActionLabel(status?: string, evaluation?: { outcome?: string } | null): string {
  const label = assignmentStatusPresentation(status, evaluation).label;
  if (label === "已通过") return "查看结果";
  if (label === "需要修改") return "补充后再交";
  if (label === "进行中") return "继续实践任务";
  return "打开实践任务";
}
