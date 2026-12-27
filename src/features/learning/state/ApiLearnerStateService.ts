import type { ReceiptReview } from "@/shared/learning/practiceLifecycle";
import { apiRequest, rethrowCommandFailure } from "@/shared/api/apiClient";
import type { HistoricalPracticeReceipt, AssignmentAttemptHistoryItem, AssignmentAttemptResult, AssignmentEvaluationResponse, AssignmentFeedback, AssignmentResponse, AssignmentResult, AssignmentSubmissionSummary } from "@/shared/learning/assignmentAttempt";
import type { ChapterSummary,NavigationDecision,NavigationPlan } from "@/shared/learning/navigation";
import type { MyPracticeSubmission } from "@/shared/learning/practiceSubmission";

export type AssignmentSubmissionReview = {
  review?:ReceiptReview;
  versions?:Array<{attemptId:string;attemptNumber:number;submittedAt:string;assignmentTitle?:string;
    status:"submitted"|"accepted"|"needs_revision";courseRevision?:string;review:ReceiptReview}>;
  termsChanged?: boolean;
  courseRevision?:string;
  brief?:{description:string;requirements?:string[];expectedOutput:string};
  readOnlyReason?:string;
  feedback?:{criterionReview?:{rubric:string;passed:boolean;evidence:string}[]};
  evaluatedAt?:string;
  hasInputs?: boolean;
  assignmentTitle?: string; courseTitle?: string;
  learnerUserId: string;
  learnerName: string;
  standards?: Array<{id:string;version:number;title:string}>;
  criteria?: Array<{ criterionId?: string; version?: number; rubric: string }>;
  courseId: string;
  assignmentId: string;
  status: "submitted" | "accepted" | "needs_revision";
  resultId?: string;
  submittedAt?: string;
  acceptedAt?: string;
  attemptId?: string;
  actionRunId?: string;
  attemptNumber?: number;
  response?: AssignmentResponse;
};

export type ReviewDetail=AssignmentSubmissionDetail | {attemptId:string;submittedAt:string;withdrawnAt:string};
/** Frozen content requires a fresh authorization for this exact attempt. */
export type AssignmentSubmissionDetail = Pick<AssignmentSubmissionReview,"review"|"status"|"resultId"|"actionRunId"|"standards"|"termsChanged"|"brief"|"feedback"|"readOnlyReason"|"criteria"|"assignmentTitle"|"courseRevision"> & {
  recordedProofs?:Array<{id:string;version:number;title:string;location:string}>;
  inputsUnavailableReason?:string;
  inputs?:Array<{input:string;output_id?:string;task_id?:string;version:number;body:{value:unknown}}>;
  attemptId: string;
  attemptNumber: number;
  submittedAt: string;
  learnerUserId: string;
  courseId: string;
  assignmentId: string;
  response: AssignmentResponse;
  attachments?: {id:string; title:string; sha256:string; lines:{line:number;text:string}[]}[];
};

export type LearnerStateRefresher = (userId: string) => Promise<void>;

type DisplayedPractice = { courseRevision?: string; expectedUserId: string; activeRouteVersionId?:string };

type OpenMaterialResult = { status: string; activityVersion?: string; activityMatched?: boolean; changed: boolean };
export class ApiLearnerStateService {
  constructor(private readonly refreshLearnerState: LearnerStateRefresher = async () => undefined, private readonly browser?: {
    startMaterial(courseId: string, expectedUserId?: string): Promise<OpenMaterialResult>;
    getNavigation(courseId: string): Promise<NavigationDecision>;
    inspectNavigation?(courseId:string):Promise<NavigationPlan>;
  }) {}
  startMaterial(courseId: string, materialId: string, nodeId: string, revision: string, expectedUserId: string, segmentId?: string, activityVersion?: string) {
    return this.browser?.startMaterial(courseId, expectedUserId) ?? apiRequest<OpenMaterialResult>("/api/learning", {
      method: "POST", body: JSON.stringify({ action: "start-material", courseId, materialId, nodeId, revision, expectedUserId, segmentId, activityVersion }),
    });
  }
  startAssignment(courseId: string, assignmentId: string, actionRunId?: string, conversation = false, repeatAttemptId?: string, displayed?: DisplayedPractice) { return apiRequest<{ status: string }>("/api/learning", { method: "POST", body: JSON.stringify({ action: "start-assignment", ...displayed, courseId, assignmentId, actionRunId, conversation, ...(repeatAttemptId ? { repeatAttemptId } : {}) }) }); }
  submitAssignment(courseId: string, assignmentId: string, response: AssignmentResponse, idempotencyKey: string = crypto.randomUUID(), actionRunId?: string, conversation = false, evaluator: "teacher" | "ai" = "teacher", assistantSessionId?: string, practiceInputs?:Record<string,string>,practiceRun?:unknown,displayed?:DisplayedPractice) { return apiRequest<HistoricalPracticeReceipt | AssignmentAttemptResult & { historyOnly?:false; attemptNumber:number; submittedAt:string; evaluatedAt:string; status: string; accepted: boolean; evaluatorKind?: string; feedback: AssignmentFeedback; response?: AssignmentResponse }>("/api/learning", { method: "POST", body: JSON.stringify({ action: "submit-assignment", ...displayed, practiceInputs, practiceRun, courseId, assignmentId, response, idempotencyKey, actionRunId, conversation, evaluator, ...(assistantSessionId ? { assistantSessionId } : {}) }) }).catch(rethrowCommandFailure); }
  getAssignmentResult(courseId: string, assignmentId: string, actionRunId?: string, attemptId?: string,resultId?:string,origin?:import("@/shared/learning/courseLocations").PracticeOrigin,signal?:AbortSignal) {
    const params = new URLSearchParams({ ...origin,courseId, assignmentId });
    if (actionRunId!==undefined) params.set("actionRunId", actionRunId);
    if (attemptId!==undefined) params.set("attemptId", attemptId);
    if (resultId!==undefined)params.set("resultId",resultId);
    return apiRequest<{ action?:{
      status:"not_started"|"started"|"completed";
      activeRouteVersionId?:string;
      repeatedFromRunId?:string;
      eligibility:ReturnType<typeof import("@/shared/learning/assignmentEligibility").assignmentEligibility>;
    };snapshot?:{attemptId:string;attemptNumber:number;response:AssignmentResult["response"];submittedAt:string;
      withdrawnAt?:string|null;actionRunId?:string;location?:import("@/shared/learning/records").AttemptLocation;
      original?:{title?:string;description?:string;requirements?:string[];expectedOutput?:string;criteria?:string[];limitation?:string}};
      result: AssignmentResult | null; history: AssignmentAttemptHistoryItem[]; summary: AssignmentSubmissionSummary }>(`/api/learning?${params.toString()}`, ...(signal ? [{signal}] : []));
  }
  withdrawAssignmentAttempt(courseId: string, assignmentId: string, attemptId: string, source: "panel" | "assistant" = "panel") {
    return apiRequest<{ withdrawn: boolean; attemptId: string; alreadyWithdrawn: boolean; restoredStatus: string | null }>("/api/learning", { method: "POST", body: JSON.stringify({ action: "withdraw-attempt", courseId, assignmentId, attemptId, source }) });
  }
  async evaluateAssignment(courseId: string, assignmentId: string, attemptId: string, userId?: string) {
    const response = await apiRequest<AssignmentEvaluationResponse>("/api/learning", { method: "POST", body: JSON.stringify({ action: "evaluate-assignment", courseId, assignmentId, attemptId }), keepalive: true });
    // Refresh durable learner projections in the service boundary, not in a
    // component lifecycle. The request continues even if PracticeObject unmounts.
    if (userId && response.status !== "evaluating") await this.refreshLearnerState(userId).catch(() => undefined);
    return response;
  }
  handoffAssignmentEvaluation(courseId: string, assignmentId: string, attemptId: string) { return apiRequest<{ status: string; attemptId: string; evaluationStatus: string }>("/api/learning", { method: "POST", body: JSON.stringify({ action: "handoff-assignment-evaluation", courseId, assignmentId, attemptId }) }); }
  listAssignmentSubmissions(courseId?: string, owned = false) { return apiRequest<{ submissions: AssignmentSubmissionReview[] }>(`/api/learning?includeInvitations=1${owned ? "&scope=owned" : ""}${courseId ? `&courseId=${encodeURIComponent(courseId)}` : ""}`); }
  getAssignmentSubmissionReview(attemptId: string) { return apiRequest<{ submission: ReviewDetail }>(`/api/learning?reviewAttemptId=${encodeURIComponent(attemptId)}`); }
  listMyPracticeSubmissions() { return apiRequest<{ items: MyPracticeSubmission[] }>("/api/learner?resource=practice-submissions"); }
  inspectChapter(courseId:string,chapterId:string) {
    return apiRequest<ChapterSummary>("/api/navigation?"+new URLSearchParams({view:"summary",courseId,chapterId}));
  }
  inspectNavigation(courseId:string) {
    return this.browser?.inspectNavigation?.(courseId) ?? apiRequest<NavigationPlan>("/api/navigation?view=summary&courseId="+encodeURIComponent(courseId));
  }
  getNavigation(courseId: string) { return this.browser?.getNavigation(courseId) ?? apiRequest<NavigationDecision>(`/api/navigation?courseId=${encodeURIComponent(courseId)}`); }
}
