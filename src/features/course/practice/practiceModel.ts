import type { WorkSelection } from "./linkedAnswer";
import { ATTACHMENT_LIMIT } from "@/shared/assistant/attachments";
import type { AssignmentFeedback, AssignmentResponse } from "@/shared/learning/assignmentAttempt";
import { pendingAiEvaluation, practiceFeedbackText, savedPracticeFeedback } from "@/shared/learning/assignmentPresentation";
import type { CourseAssignment } from "@/features/course/types";

export { practiceFeedbackText };

/**
 * P2 presents every practice as one task: a description, an approach and one
 * submission. Historical `code` / `trace` records stay readable and submit
 * through the same file/link surface; `answer` is retired and read-only.
 */
export type PracticeCompatibility = "unified" | "legacy-code" | "legacy-trace" | "legacy-answer" | "workflow";

export type PracticeEvaluator = "teacher" | "ai";

export type PracticeResultActions = {
  showViewSubmission: boolean;
  showPracticeAgain: boolean;
};

/** Accepted work is final: only the saved submission remains. A revision can try again. */
export function practiceResultActions(tone: PracticeOutcomeTone): PracticeResultActions {
  return {
    showViewSubmission: true,
    showPracticeAgain: tone === "revision"
  };
}

/** The same withdrawal confirmation is used before every panel withdrawal, evaluated or not. */
export function practiceWithdrawConfirmation(attemptNumber?: number) {
  return {
    kicker: `撤回确认 · 第 ${attemptNumber ?? "?"} 次提交`,
    title: "确认撤回这次提交？",
    description: "这次提交会保留在历史中，不再计入完成和评价。系统会按其余有效提交重新判断进度，可能锁定后续任务。已提交的下游作品保持原样。",
  };
}

/** One practice task, one attempt at a time. The number is the attempt being edited or reviewed. */
export function practiceAttemptKicker(attemptNumber: number) {
  return `实践任务 · 第 ${Math.max(1, Math.round(attemptNumber))} 次尝试`;
}

export type PracticeDraft = {
  note: string;
  link: string;
  linkedWork?: WorkSelection;
  linkedWorkName?: string;
  linkedWorkVersion?: string;
  attachmentIds: string[];
  attachmentNames: string[];
};

export function workFields(work?: WorkSelection){
  return {
    linkedWork:work,
    linkedWorkName:work?.name,
    linkedWorkVersion:work ? `v${work.revision} · 提交时保存` : undefined,
  };
}

export type PracticeViewState = "draft" | "confirm" | "result" | "disabled" | "workflow";

export function practiceCompatibility(assignment: Pick<CourseAssignment, "mode" | "experience"> | null | undefined): PracticeCompatibility {
  if (!assignment) return "unified";
  const type = assignment.experience?.type;
  if (type === "answer") return "legacy-answer";
  if (type === "code") return "legacy-code";
  if (type === "trace") return "legacy-trace";
  if (type === "workflow" || assignment.mode === "workflow") return "workflow";
  return "unified";
}

export function practiceViewState(input: {
  compatibility: PracticeCompatibility;
  hasResult: boolean;
  confirming: boolean;
}): PracticeViewState {
  if (input.compatibility === "legacy-answer") return "disabled";
  if (input.hasResult) return "result";
  if (input.compatibility === "workflow") return "workflow";
  return input.confirming ? "confirm" : "draft";
}

export function canSubmitPractice(compatibility: PracticeCompatibility) {
  return compatibility === "unified" || compatibility === "legacy-code" || compatibility === "legacy-trace";
}

/** Opening the panel does not start; the first real edit does, once. */
export function shouldStartPracticeOnInput(input: {
  status?: string;
  canStart: boolean;
  alreadyRequested: boolean;
}) {
  if (input.alreadyRequested || !input.canStart) return false;
  return !input.status || !["submitted", "accepted", "completed"].includes(input.status);
}

/**
 * AI evaluation is only offered for text-shaped submissions with real
 * acceptance criteria. Workflow submissions and practices without criteria
 * stay with the teacher.
 */
export function aiEvaluationAvailable(
  compatibility: PracticeCompatibility,
  acceptanceCriteria: readonly string[] | null | undefined
) {
  return canSubmitPractice(compatibility) && Boolean(acceptanceCriteria?.some((criterion) => criterion.trim()));
}

/** The submission text carries a note and an optional link; both are learner-authored. */
export function practiceSubmissionText(draft: Pick<PracticeDraft, "note" | "link" | "linkedWorkName" | "linkedWorkVersion">) {
  const lines: string[] = [];
  if (draft.note.trim()) lines.push(draft.note.trim());
  if (draft.link.trim()) lines.push(`链接：${draft.link.trim()}`);
  if (draft.linkedWorkName) lines.push(`关联作品：${draft.linkedWorkName}${draft.linkedWorkVersion ? ` · ${draft.linkedWorkVersion}` : ""}`);
  return lines.join("\n");
}

/**
 * Build the immutable Attempt payload. Older code/trace Records keep their
 * server-recognised response kind so their result is still evaluated by the
 * server rather than fabricated in the browser.
 */
export function buildPracticeResponse(
  compatibility: PracticeCompatibility,
  draft: PracticeDraft
): AssignmentResponse | null {
  if (!canSubmitPractice(compatibility)) return null;
  const text = practiceSubmissionText(draft);
  if (!text.trim()) return null;
  if (compatibility === "legacy-code" || compatibility === "legacy-trace") {
    return {
      kind: "code",
      ...(text.trim() ? { code: text } : {}),
    };
  }
  return {
    kind: "answer",
    text,
  };
}

/** Rebuild the editable draft from the previous immutable Attempt for a revision. */
export function draftFromPracticeResult(
  response: AssignmentResponse,
  attachments: ReadonlyArray<{ id: string; title: string }> = []
): PracticeDraft {
  const rawText = response.kind === "answer" ? response.text : response.kind === "code" ? response.code ?? "" : "";
  // A legacy “关联作品” line is learner text, not authority to recover
  // any document by name. Remove our suffix only with the actual receipt.
  const work = response.kind==="answer" ? response.linkedWork : undefined;
  const fields = work && workFields({origin:work.origin,workflowId:work.workflowId,revision:work.revision,name:work.name});
  const marker = fields && practiceSubmissionText({note:"",link:"",...fields});
  const source = marker && (rawText===marker || rawText.endsWith("\n"+marker)) ? rawText.slice(0,-marker.length).trimEnd() : rawText;
  const tail=source.match(/(?:^|\r?\n)链接：(https?:\/\/[^\s]+)$/i);
  const note=tail?source.slice(0,tail.index):source;
  const link=tail?.[1]??"";
  const ids = [...new Set(response.attachmentSourceIds ?? [])].slice(0, ATTACHMENT_LIMIT);
  const attachmentNames = ids.map((id, index) => attachments.find((attachment) => attachment.id === id)?.title ?? `附件 ${index + 1}`);
  return {
    note,
    link,
    attachmentIds: ids,
    attachmentNames,
    ...fields
  };
}

export type PracticeChecklistItem = {
  id: "content" | "work" | "attachment" | "note" | "link";
  label: string;
  detail: string;
  done: boolean;
  required: boolean;
};

/**
 * The server accepts any one of note, link or linked Work. Show one
 * required "submission content" condition plus optional supporting inputs; do
 * not mark each supporting input as mandatory.
 */
export function practiceChecklist(draft: PracticeDraft): PracticeChecklistItem[] {
  const hasContent = Boolean(draft.note.trim() || draft.link.trim() || draft.linkedWorkName);
  return [
    { id: "content", label: "提交内容", detail: "备注、链接或关联作品至少一项", done: hasContent, required: true },
    { id: "note", label: "提交备注", detail: draft.note.trim() ? "已写明完成过程与验证结果" : "可选：完成过程、结果与边界", done: Boolean(draft.note.trim()), required: false },
    { id: "link", label: "外部链接", detail: draft.link.trim() ? "已附仓库或演示链接" : "可选：仓库或演示链接", done: Boolean(draft.link.trim()), required: false },
    { id: "work", label: "关联作品", detail: draft.linkedWorkName ? `${draft.linkedWorkName}${draft.linkedWorkVersion ? ` · ${draft.linkedWorkVersion}` : ""}` : "可选：从我的作品选择", done: Boolean(draft.linkedWorkName), required: false }
  ];
}

export function practiceChecklistCounts(items: readonly PracticeChecklistItem[]) {
  const required = items.filter((item) => item.required);
  return { attached: required.filter((item) => item.done).length, total: required.length };
}

export const evaluatorOptions: ReadonlyArray<{ id: PracticeEvaluator; label: string; detail: string }> = [
  { id: "teacher", label: "教师", detail: "提交给老师验收，结果由老师给出。" },
  { id: "ai", label: "AI 评估者", detail: "提交后由 AI 评估者逐条核对验收标准，通常几十秒内返回；结果会保存。" }
];

export type PracticeOutcomeTone = "accepted" | "revision" | "pending" | "evaluating" | "unavailable" | "handed_off";

export type PracticeOutcomeView = {
  tone: PracticeOutcomeTone;
  label: string;
  detail: string;
};

/** Internal delivery codes (e.g. CH01.R10.REACT_TRACE) are not learner copy. */
export function referencesKnowledgeMasteryCriterion(criterion: string) {
  return /mastery[_\s-]*criteria/i.test(criterion);
}

/** Learner-facing criteria never expose field names; references expand to real Chinese standards. */
export function learnerAcceptanceCriteria(
  acceptanceCriteria: readonly string[],
  knowledge: ReadonlyArray<{ id: string; masteryCriteria: readonly string[] }>
) {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const criterion of acceptanceCriteria) {
    if (!referencesKnowledgeMasteryCriterion(criterion)) {
      if (!seen.has(criterion)) { seen.add(criterion); result.push(criterion); }
      continue;
    }
    const expanded = knowledge.flatMap((item) => item.masteryCriteria.map((text) => text.trim()).filter(Boolean));
    if (!expanded.length) {
      const fallback = "掌握标准暂不可用，请改交老师验收。";
      if (!seen.has(fallback)) { seen.add(fallback); result.push(fallback); }
      continue;
    }
    for (const text of expanded) {
      if (seen.has(text)) continue;
      seen.add(text);
      result.push(text);
    }
  }
  return result;
}

export function isLearnerFacingExpectedOutput(value?: string | null) {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  return /[\s\u4e00-\u9fff]/.test(trimmed);
}

export function practiceEvaluatorLabel(feedback?: AssignmentFeedback, evaluatorKind?: string) {
  return (evaluatorKind ?? feedback?.evaluatorKind ?? feedback?.evaluator) === "ai" ? "AI 评估者" : "教师";
}

export function practiceOutcomeView(input: {
  outcome?: string;
  accepted?: boolean;
  feedbackCode?: string;
  feedbackMessage?: string;
  evaluator?: string;
  evaluationStatus?: string;
}): PracticeOutcomeView {
  const ai = input.evaluator === "ai";
  const comment = savedPracticeFeedback(input.feedbackMessage, input.feedbackCode, input.outcome, input.evaluator === "manual");
  // A recorded outcome belongs to this exact Result. AI status belongs to
  // the attempt and may describe an earlier evaluation before teacher review.
  if (input.outcome === "passed" || (!input.outcome && input.accepted)) {
    return {
      tone: "accepted",
      label: ai ? "已通过 AI 评价" : "已通过教师验收",
      detail: comment ?? practiceFeedbackText(input.feedbackCode, input.outcome)
    };
  }
  if (input.outcome === "failed" || input.outcome === "needs_revision") {
    return {
      tone: "revision",
      label: "需要修改",
      detail: comment ?? practiceFeedbackText(input.feedbackCode, input.outcome)
    };
  }
  if (input.outcome === "pending" && (ai || input.feedbackCode === "ai_evaluation_pending"))
    return pendingAiEvaluation(input.evaluationStatus);
  return { tone: "pending", label: "待教师评价", detail: practiceFeedbackText(input.feedbackCode, input.outcome) };
}

/** Task surfaces use the same public description. Never present evaluator
 * configuration or internal delivery codes as instructions. */
export function learnerPracticeBrief(
  task:Pick<CourseAssignment,"description"|"requirements"|"expectedOutput"|"acceptanceCriteria">,
  knowledge:Parameters<typeof learnerAcceptanceCriteria>[1]=[],
) {
  return {description:task.description,requirements:task.requirements,
    expectedOutput:isLearnerFacingExpectedOutput(task.expectedOutput)?task.expectedOutput.trim():undefined,
    criteria:learnerAcceptanceCriteria(task.acceptanceCriteria,knowledge)};
}
