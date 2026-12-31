import {requiredCases,type ResultField} from "../practice/resultContract.js";
import {sameCaseInput} from "../../workflow/domain/v2/files.js";
import { runUsage } from "../../workflow/domain/v2/runUsage.js";
import type {Report,Rubric} from "./assessment.js"
import type {
  JsonValue, JsonSchema,
  WorkflowDocumentV2,
  WorkflowStepV2,
} from "@/features/workflow/domain/v2/types";

export type PracticeCase = { id: string; name: string; description?:string; expected?:JsonValue; input: JsonValue };
export type TaskExclusion = {id:string; title:string; node:string; field:"knowledge"|"type"|"title"|"description"|"output"|"criteria"|"completion"|"template"|"cases"; reason:string};
export type TaskGuidance = {
  source: "preset" | "choose";
  criteria: { id:string; name:string; description:string }[];
};
/** An absent mode belongs to a historical release. Its platform and class
 * adapters retain their original terms. New work always chooses explicitly. */
export type PracticeSettings = { submissionMode?:"definition"|"runs"|"proofs"|"results"; resultFields?:ResultField[]; includeDefinition?:boolean; cases: PracticeCase[]; minimumRuns: number; guidance?:TaskGuidance; rubric?:Rubric; resource?:string; inputSchema?:JsonSchema; outputSchema?:JsonSchema };
export type PracticeTask = PracticeSettings & {
  completionCriterion?:import("../../../shared/learning/assignmentCompletion").CompletionCriterion;
  mode?: "instruction" | "workflow";
  outputContract?: import("../learningPoints/outputContract").OutputContract;
  id: string;
  courseId: string;
  courseTitle: string;
  title: string;
  description: string;
  expectedOutput: string;
  acceptanceCriteria: string[];
  requirements: string[];
  workflowTemplateId: string;
  knowledge: { id: string; title: string }[];
  /** Frozen by the publishing service for a class-authored, practice-only position. */
  practicePointId?: string;
  inputSchema?: JsonSchema;
  starter?: { root: WorkflowDocumentV2; children: WorkflowDocumentV2[] };
  materials: { title: string; content: string; version?:number }[];
  prerequisites: string[];
};
export type PracticeRun = {
  /** Local launch context only, never a learning or grading record. */
  outputInputs?: Record<string,string>;
  selfReview?:Report;
  caseId: string;
  runId: string;
  startedAt: string;
  finishedAt: string;
  input: JsonValue;
  output: JsonValue;
  document: WorkflowDocumentV2;
  steps: WorkflowStepV2[];
  references: WorkflowDocumentV2["definition"][];
};
export type PracticeMetrics = {
  runs: number;
  cases: number;
  tokens: number | null;
  missingReceipts: number;
  calls: number;
  medianMs: number;
};
export type PracticeClass = {
  id: string;
  name: string;
  students: PracticeStudent[];
};
export type PracticeStudent = { id: string; name: string; number: string };
export type PracticeSubmissionStatus = "submitted" | "accepted" | "needs_revision";
export type PracticeWithdrawalSource = "panel" | "assistant";
export type PracticeReceipt = {
  review?:import("@/shared/learning/practiceLifecycle").ReceiptReview;
  criterionReview?:import("@/shared/learning/reviewDecision").ReviewJudgment[];
  reviewed_at?: string | null;
  work?: { workflowId: string; runId?: string; revision?:number };
  id: string;
  created_at: string;
  status: PracticeSubmissionStatus;
  feedback: string | null;
  metrics: PracticeMetrics;
  withdrawn_at?: string | null;
  withdrawal_source?: PracticeWithdrawalSource | null;
};
/** One immutable submission row. Withdrawal marks it; it never removes history. */
export type PracticeSubmission = Pick<PracticeReceipt, "id" | "created_at" | "status" | "metrics" | "withdrawn_at" | "withdrawal_source"> & {
  source?: string | null;
  workflowId?: string | null;
};
/** The learner's selected work and runs for one delivery, stored per user/task. */
export type PracticeDraft = {
  releaseId: string;
  workflowId?: string;
  runs: PracticeRun[];
};
export type RoundInfo = { roundId?:string; roundNumber?:number; roundOpenedAt?:string };
export type PracticeDelivery = RoundInfo & {
  missingPoints?:import("../../../shared/learning/assignmentEligibility").PracticeGap[];
  outputSources?: {id:string;title:string;deliveryId:string}[];
  id: string;
  releaseId: string;
  className: string;
  started: boolean;
  revision: number;
  task: PracticeTask;
  latest: PracticeReceipt | null;
  history: PracticeSubmission[];
  blocked: string | null;
};
export type PracticeGroup = RoundInfo & {
  submitted?:number; accepted?:number;
  id: string;
  classId: string;
  className: string;
  courseId: string;
  courseTitle: string;
  taskId: string;
  taskTitle: string;
  publishedAt: string;
  revision: number;
  deliveredVersions: number[];
  pending: number;
};
export type PracticeRow = {
  id: string;
  student: string;
  version: number;
  latest: PracticeReceipt | null;
  versions?:Pick<PracticeReceipt,"id"|"created_at"|"status"|"review"|"work">[];
  started: boolean;
};
export function sameInput(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    a === null ||
    b === null ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const x = a as Record<string, unknown>,
    y = b as Record<string, unknown>;
  return (
    Object.keys(x).length === Object.keys(y).length &&
    Object.keys(x).every(
      (k) =>
        Object.prototype.hasOwnProperty.call(y, k) && sameInput(x[k], y[k]),
    )
  );
}
export function practiceMetrics(runs: PracticeRun[]): PracticeMetrics {
  let calls = 0,
    tokens = 0,
    missingReceipts = 0;
  const times = runs
    .map((run) => {
      const usage = runUsage(run.steps, run.document.definition, run.references);
      calls += usage.calls;
      tokens += usage.tokens;
      missingReceipts += usage.missingReceipts;
      return Date.parse(run.finishedAt) - Date.parse(run.startedAt);
    })
    .sort((a, b) => a - b);
  const middle = Math.floor(times.length / 2);
  return {
    runs: runs.length,
    cases: new Set(runs.map((r) => r.caseId)).size,
    calls,
    tokens: calls > 0 && calls === missingReceipts ? null : tokens,
    missingReceipts,
    medianMs: times.length
      ? times.length % 2
        ? times[middle]
        : (times[middle - 1] + times[middle]) / 2
      : 0,
  };
}
// Candidates are newest first and already limited to one work, binding
// and revision. Extra proofs fill the minimum without displacing a case.
export function minimumCaseProofs<T extends {caseId:string}>(candidates:ReadonlyMap<string,T>,minimumRuns:number){
  const latest=new Map<string,T>();
  for(const row of candidates.values())if(!latest.has(row.caseId))latest.set(row.caseId,row);
  const selected=new Set(latest.values());
  for(const candidate of candidates.values()){
    if(selected.size>=minimumRuns)break;
    selected.add(candidate);
  }
  return {proofs:[...selected],latest};
}

/** Coverage and the minimum number of distinct runs are independent.
 * Adapters also verify the launch context or compare the historical case input. */
export function caseSelectionComplete<T extends {caseId:string;runId:string}>(
  task:PracticeSettings, runs:readonly T[], matches:(run:T,sample:PracticeCase)=>boolean,
) {
  if(runs.length<task.minimumRuns || runs.length>12)return false;
  const cases=requiredCases(task);
  const byId=new Map(cases.map(sample=>[sample.id,sample]));
  if(byId.size!==cases.length)return false;
  const seen=new Set<string>();
  const covered=new Set<string>();
  for(const run of runs){
    const sample=byId.get(run.caseId);
    if(!run.runId || seen.has(run.runId) || !sample || !matches(run,sample))return false;
    seen.add(run.runId);
    covered.add(run.caseId);
  }
  return covered.size===byId.size;
}

export function selectedPracticeRuns(task:PracticeSettings,runs:readonly PracticeRun[],revision?:number) {
  return caseSelectionComplete(task,runs,(run,sample)=>
    (revision===undefined || run.document.definition.revision===revision) &&
    sameCaseInput(sample.input,run.input,sameInput));
}

export type StudentDelivery = RoundInfo & {
  completion?:import("../../../shared/learning/assignmentCompletion").CompletionRule;
  mode?:"instruction"|"workflow";
  assessed?:boolean;
  id: string;
  courseId: string;
  taskId: string;
  classId: string;
  taskSummary?: string;
  choiceLabel?: string;
  title: string;
  courseTitle: string;
  publishedAt: string;
  className: string;
  revision: number;
  started: boolean;
  latest: PracticeReceipt | null;
};
