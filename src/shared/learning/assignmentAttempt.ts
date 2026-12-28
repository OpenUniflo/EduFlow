import {selectedSubmission} from "./submissionHistory.js";
import type { ResultPresentation } from "../workflow/resultPresentation";

/** One exact fixed-reference target frozen into this Run's private registry snapshot. */
export type AssignmentWorkflowReference = {
  workflowId: string;
  revision: number;
  name: string;
  environmentRef: string;
  definitionHash: string;
  definition: Record<string, unknown>;
};

/** Learner-provided outputs for teacher inspection. They do not prove execution. */
export type AssignmentCaseResult = {
  runId: string;
  caseId: string;
  name: string;
  revision: number;
  output: unknown;
};

/** A browser declaration identifies the saved dependency closure. It cannot
 * substitute for a server evaluation or expose the learner's entire output. */
export type WorkflowVersionProof={
  workflowId:string;revision:number;definitionHash:string;dependencies:number[];
};
export type SelectedResultReceipt=WorkflowVersionProof & {
  version:3;referenceVersions:WorkflowVersionProof[];caseResults:AssignmentCaseResult[];
  pack?:unknown;
  releaseId?:string;
  inputVersions?:{runId:string;fields:Record<string,string>}[];
};
export type SelectedResultSubmission=SelectedResultReceipt & {
  confirmation:string;templateId:string;releaseId:string;
};

export type BrowserSubmissionArtifact = {
  /** Explicit definition delivery has no execution or output. */
  delivery?: "definition";
  confirmation?: string;
  references?: Omit<AssignmentWorkflowReference,"definitionHash">[];
  caseResults?: AssignmentCaseResult[];
  courseRevision?: string;
  actionRunId?: string;
  workflowId: string;
  name: string;
  revision: number;
  templateId: string;
  definition: Record<string, unknown>;
  output?: unknown;
};

export type AssignmentWorkflowSnapshot = {
  delivery?: "definition"|"proofs"|"results";
  selectedResults?: SelectedResultReceipt;
  caseResults?: AssignmentCaseResult[];
  origin?: "browser";
  templateId?: string;
  workflowId: string;
  revision: number;
  definitionHash: string;
  name: string;
  definition?: Record<string, unknown>;
  /** Complete fixed-reference closure in deterministic launch order. */
  references?: AssignmentWorkflowReference[];
  output?: unknown;
  resultPresentation?: ResultPresentation;
};

/** Read-only definition disclosed with an ordinary answer. Never a run or a grading claim. */
export type LinkedAnswerWork = {
  origin: "browser" | "server";
  workflowId: string;
  name: string;
  revision: number;
  definition: Record<string, unknown>;
  references: Record<string, unknown>[];
  confirmation: string;
};

export type AssignmentResponse = (
  | { kind: "answer"; text: string; linkedWork?: LinkedAnswerWork }
  | { kind: "code"; code?: string; fileName?: string; attachmentSourceIds?: string[] }
  | { kind: "trace"; selectedStepId: string }
  | { kind: "workflow"; runId?: string; resultArtifact?: SelectedResultSubmission; workflowSnapshot?: AssignmentWorkflowSnapshot; browserArtifact?: BrowserSubmissionArtifact }) & { attachmentSourceIds?: string[] };

export type PerformanceOutcome = "passed" | "failed" | "pending";

export type HistoricalPracticeReceipt = {
  historyOnly: true;
  status: "history_only";
  duplicate: true;
  attemptId: string;
  resultId: string;
};

export type AssignmentAttemptResult = {
  attemptId: string;
  resultId: string;
  outcome: PerformanceOutcome;
  duplicate: boolean;
};

export type AssignmentCriterionFeedback = {
  index: number;
  criterion: string;
  passed: boolean;
  validated: boolean;
  reason: string;
  quote: string;
};

/** Server-authored feedback. Learner copy is owned by `code`, never raw evaluator prose. */
export type AssignmentFeedback = {
  code?: string;
  message?: string;
  evaluator?: "ai" | "teacher" | string;
  evaluatorKind?: string;
  model?: string;
  promptVersion?: string;
  requestedEvaluator?: "ai" | "teacher" | string;
  criteria?: AssignmentCriterionFeedback[];
  invalidQuoteCount?: number;
  [key: string]: unknown;
};

/** Both evaluator paths keep their original evidence on the immutable result. */
export function assignmentReviewCriteria(feedback?: AssignmentFeedback): AssignmentCriterionFeedback[] {
  if (Array.isArray(feedback?.criterionReview)) {
    return feedback.criterionReview.flatMap((entry, index) =>
      entry && typeof entry.rubric === "string" && typeof entry.passed === "boolean" && typeof entry.evidence === "string"
        ? [{ index, criterion: entry.rubric, passed: entry.passed, reason: entry.evidence, validated: true, quote: "" }]
        : []);
  }
  return feedback?.criteria ?? [];
}

export type AssignmentAttemptHistoryItem = {
  attemptId: string;
  attemptNumber: number;
  submittedAt: string;
  withdrawn: boolean;
  withdrawnAt?: string;
  withdrawalSource?: "panel" | "assistant" | string;
  resultId?: string;
  outcome?: PerformanceOutcome;
  evaluatorKind?: string;
};

export type AssignmentSubmissionSummary = {
  totalSubmissions: number;
  withdrawnSubmissions: number;
  countingSubmissions: number;
  latestCountingSubmission: (AssignmentAttemptHistoryItem & { status: "passed" | "needs_revision" | "pending" | "submitted" }) | null;
};

/** Update the one immutable submission row in place after its evaluator returns. */
export function applyAttemptEvaluation(
  history: readonly AssignmentAttemptHistoryItem[],
  attemptId: string,
  update: { outcome?: PerformanceOutcome; resultId?: string },
): AssignmentAttemptHistoryItem[] {
  return history.map((item) => item.attemptId === attemptId ? {
    ...item,
    ...(update.resultId ? { resultId: update.resultId } : {}),
    ...(update.outcome ? { outcome: update.outcome } : {}),
  } : item);
}

export function summarizeAssignmentAttempts(history: readonly AssignmentAttemptHistoryItem[]): AssignmentSubmissionSummary {
  const latest = selectedSubmission(history,row=>row.attemptId,row=>!!row.withdrawnAt)??null;
  return {
    totalSubmissions: history.length,
    withdrawnSubmissions: history.filter((item) => Boolean(item.withdrawnAt)).length,
    countingSubmissions: history.filter((item) => !item.withdrawnAt).length,
    latestCountingSubmission: latest ? {
      ...latest,
      status: latest.outcome === "passed" ? "passed" : latest.outcome === "failed" ? "needs_revision" : latest.outcome === "pending" ? "pending" : "submitted"
    } : null
  };
}

export type AssignmentEvaluationInfo = {
  status: "running" | "succeeded" | "failed" | "handed_off" | string;
  errorCode?: string;
  model?: string;
  promptVersion?: string;
  startedAt?: string;
  completedAt?: string;
};

export type AssignmentResult = AssignmentAttemptResult & {
  /** A requested older result, not the current state of this attempt. */
  historicalResult?: true;
  attemptNumber?: number;
  accepted: boolean;
  feedback: AssignmentFeedback;
  evaluatorKind?: string;
  evaluatedAt: string;
  response: AssignmentResponse;
  attachments?: Array<{ id: string; title: string }>;
  evaluation?: AssignmentEvaluationInfo;
};

export type AssignmentEvaluationResponse = {
  status: "accepted" | "needs_revision" | "evaluating" | "handed_off";
  accepted?: boolean;
  attemptId: string;
  resultId?: string;
  outcome?: PerformanceOutcome;
  feedback?: AssignmentFeedback;
  evaluationStatus?: string;
};
