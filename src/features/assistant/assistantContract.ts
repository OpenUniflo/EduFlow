import { MAX_WORKFLOW_REFERENCE_DEPTH } from "../workflow/domain/v2/workflowReferences.js";

export const workflowUnavailableMessage = "无法核对所选工作流版本或运行记录，请重新打开。";

export const assistantWorkspaces = ["learning", "explore", "courses", "canvas", "teaching", "system", "material", "messages"] as const;
export type AssistantWorkspace = (typeof assistantWorkspaces)[number];

/** Assistant entry points a page can claim from the floating surface. */
export type AssistantSurfaceCapability = "goal-planning";

export type AssistantContextSnapshot = {
  workspace: AssistantWorkspace;
  experienceMode: "learn" | "design";
  presentation?: string;
  edgeId?: string;
  routeVersionId?: string;
  actionRunId?: string;
  repeatAttemptId?: string;
  revision?: string;
  attemptId?: string;
  resultId?: string;
  evidenceSourceId?: string;
  diagnosisRunId?: string;
  courseId?: string;
  chapterId?: string;
  lessonId?: string;
  positionId?:string;
  knowledgeId?: string;
  materialId?: string;
  segmentId?: string;
  assignmentId?: string;
  workflowId?: string;
  workflowNodeId?: string;
  /** Exact root revision. Only in this view does runId identify a selected historical run. */
  workflowRevision?: number;
  workflowGraphPath?: string[];
  runId?: string;
  actionId?: string;
  classEntryId?:string;
  classDeliveryId?:string;
  classPointId?:string;
  classChapterId?:string;
  classLessonId?:string;
  classPositionId?:string;
  classReceiptId?:string;
  taskId?: string;
  microPathId?: string;
  microUnitId?: string;
  microStepId?: string;
  selectedObject?: string;
};

/** AI SDK UI message part stored on the server; card parts keep references only. */
export type AssistantTimelinePart = { type: string; [key: string]: unknown };

export type AssistantMessage = {
  id: string;
  sessionId: string;
  role: "user" | "assistant";
  content: string;
  messageKind?: "utterance" | "action" | "goal_clarification";
  /** Server-owned action identity; lets the timeline follow its own actions. */
  dedupeKey?: string;
  /** Ordered text + display-card parts. Absent on pre-stage-3 rows. */
  parts?: AssistantTimelinePart[];
  /** The learner stopped this turn; the marker lives in `parts` and is kept across reloads. */
  stopped?: boolean;
  /** The server persisted a failed generation; partial text/cards are kept. */
  failedReason?: string;
  /** Present when the server hid a malformed assistant row (for example protocol_leak). */
  invalidReason?: string;
  structuredContent?: AssistantStructuredContent;
  context: AssistantContextSnapshot;
  createdAt: string;
};

export type CourseSearchTimelineContent = {
  type: "course_search";
  schemaVersion: 1;
  planningId: string;
  goalText: string;
  intentSummary: string;
  practiceEmphasis?: boolean;
  refinement?: string;
  refinedFromPlanningId?: string;
  plan: import("@/features/course/goal/goalPlanning").GoalPlan;
};

export type CourseCreationBrief = {
  type: "course_creation_brief";
  schemaVersion: 1;
  briefId: string;
  planningId: string;
  planningMessageId: string;
  goal: string;
  sourceCourseId?: string;
  targetKnowledge: Array<{ id: string; title: string; description: string }>;
  requestedAdjustments?: string;
  referenceMaterialIntent: "none" | "upload_in_creator";
  practiceEmphasis?: boolean;
};

export type WorkspaceTimelineContent = {
  type: "workspace_event"; schemaVersion: 1;
  event: "attachment" | "submission" | "diagnosis" | "confirmation";
  referenceId: string;
};
export type AssistantStructuredContent = CourseSearchTimelineContent | CourseCreationBrief | WorkspaceTimelineContent;

// Isolate a corrupt or newer card without losing the rest of the conversation.
export function safeAssistantStructuredContent(value: unknown) {
  try { return parseAssistantStructuredContent(value); } catch { return undefined; }
}

export type AssistantSession = {
  id: string;
  title?: string;
  createdAt: string;
  updatedAt: string;
  /** Conversation partition: Home, a page entry, the Archive panel or a workspace. */
  source?: string;
  /** The conversation created a personal Course, so it cannot be deleted. */
  hasCourse?: boolean;
};

export type AssistantSessionDetail = AssistantSession & { messages: AssistantMessage[] };

function requiredString(source: Record<string, unknown>, key: string) {
  const value = source[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Assistant structured content ${key} is invalid`);
  return value.trim();
}

export function parseAssistantStructuredContent(value: unknown): AssistantStructuredContent | undefined {
  if (value == null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Assistant structured content is invalid");
  const source = value as Record<string, unknown>;
  if (source.schemaVersion !== 1) throw new Error("Assistant structured content schema is unsupported");
  if (source.type === "workspace_event") {
    if (!["attachment", "submission", "diagnosis", "confirmation"].includes(String(source.event))) throw new Error("Workspace event is invalid");
    const referenceId=requiredString(source,'referenceId');
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(referenceId))throw new Error('Workspace reference is invalid');
    return { type: "workspace_event", schemaVersion: 1, event: source.event as WorkspaceTimelineContent["event"], referenceId };
  }
  if (source.type === "course_search") {
    if (!source.plan || typeof source.plan !== "object" || Array.isArray(source.plan)) throw new Error("Assistant Course Search plan is invalid");
    return {
      type: "course_search", schemaVersion: 1,
      planningId: requiredString(source, "planningId"), goalText: requiredString(source, "goalText"),
      intentSummary: requiredString(source, "intentSummary"),
      ...(typeof source.practiceEmphasis === "boolean" ? { practiceEmphasis: source.practiceEmphasis } : {}),
      ...(typeof source.refinement === "string" && source.refinement.trim() ? { refinement: source.refinement.trim() } : {}),
      ...(typeof source.refinedFromPlanningId === "string" && source.refinedFromPlanningId.trim() ? { refinedFromPlanningId: source.refinedFromPlanningId.trim() } : {}),
      plan: source.plan as CourseSearchTimelineContent["plan"]
    };
  }
  if (source.type === "course_creation_brief") {
    if (!Array.isArray(source.targetKnowledge)) throw new Error("Assistant Course Creation Brief targetKnowledge is invalid");
    const targetKnowledge = source.targetKnowledge.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Assistant Brief Knowledge is invalid");
      const knowledge = item as Record<string, unknown>;
      return { id: requiredString(knowledge, "id"), title: requiredString(knowledge, "title"), description: requiredString(knowledge, "description") };
    });
    if (source.referenceMaterialIntent !== "none" && source.referenceMaterialIntent !== "upload_in_creator") throw new Error("Assistant Brief reference intent is invalid");
    return {
      type: "course_creation_brief", schemaVersion: 1,
      briefId: requiredString(source, "briefId"), planningId: requiredString(source, "planningId"), planningMessageId: requiredString(source, "planningMessageId"), goal: requiredString(source, "goal"),
      ...(typeof source.sourceCourseId === "string" && source.sourceCourseId.trim() ? { sourceCourseId: source.sourceCourseId.trim() } : {}),
      targetKnowledge,
      ...(typeof source.requestedAdjustments === "string" && source.requestedAdjustments.trim() ? { requestedAdjustments: source.requestedAdjustments.trim() } : {}),
      referenceMaterialIntent: source.referenceMaterialIntent
      ,...(typeof source.practiceEmphasis === "boolean" ? { practiceEmphasis: source.practiceEmphasis } : {})
    };
  }
  throw new Error("Assistant structured content type is unsupported");
}

const optionalIdentityKeys = ["classEntryId","classDeliveryId","classPointId","classChapterId","classLessonId","classPositionId","classReceiptId","repeatAttemptId","revision","attemptId","resultId", "presentation", "edgeId", "routeVersionId", "actionRunId", "evidenceSourceId", "diagnosisRunId", "courseId", "chapterId", "lessonId", "positionId", "knowledgeId", "materialId", "segmentId", "assignmentId", "workflowId", "workflowNodeId", "runId", "actionId", "taskId", "microPathId", "microUnitId", "microStepId", "selectedObject"] as const;

export function parseAssistantContext(value: unknown): AssistantContextSnapshot {
  if (!value || typeof value !== "object") throw new Error("Assistant context is required");
  const source = value as Record<string, unknown>;
  if (!assistantWorkspaces.includes(source.workspace as AssistantWorkspace)) throw new Error("Assistant workspace is invalid");
  if (source.experienceMode !== "learn" && source.experienceMode !== "design") throw new Error("Assistant experience mode is invalid");
  const context: AssistantContextSnapshot = { workspace: source.workspace as AssistantWorkspace, experienceMode: source.experienceMode };
  for (const key of optionalIdentityKeys) {
    if (source[key] == null) continue;
    if (typeof source[key] !== "string" || !source[key].trim() || source[key].length > 240) throw new Error(`Assistant context ${key} is invalid`);
    if (key !== "selectedObject" && !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(source[key])) throw new Error(`Assistant context ${key} is invalid`);
    context[key] = source[key].trim();
  }
  if (source.workflowRevision !== undefined || source.workflowGraphPath !== undefined) {
    const revision = source.workflowRevision;
    if (context.workspace !== "canvas" || !context.workflowId || typeof revision !== "number" ||
      !Number.isSafeInteger(revision) || revision < 1) throw new Error("Assistant Workflow revision is invalid");
    context.workflowRevision = revision;
    if (source.workflowGraphPath !== undefined) {
      const path = source.workflowGraphPath;
      if (!Array.isArray(path) || path.length > MAX_WORKFLOW_REFERENCE_DEPTH ||
        !path.every(id => typeof id === "string" && id.length <= 240 && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)))
        throw new Error("Assistant Workflow path is invalid");
      context.workflowGraphPath = path;
    }
  }
  if (context.resultId && !context.attemptId) throw new Error("Assistant submission result is invalid");
  if (context.attemptId && (!context.courseId || !context.assignmentId || context.classEntryId ||
    context.repeatAttemptId || context.classReceiptId || context.classDeliveryId))
    throw new Error("Assistant submission context is invalid");
  return context;
}
