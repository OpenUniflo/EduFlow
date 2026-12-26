import type { PersonalLearningPlan } from "./personalLearning";

export const NAVIGATION_POLICY_VERSION = "course-rule-v6" as const;
export type NavigationKnowledgeStatus = "explore" | "mastered" | "learning" | "learned" | "practicing";
export type NavigationActionKind = "skip" | "remediation" | "review" | "practice" | "next";
export type NavigationResourceKind = "micro" | "material" | "assignment" | "course";
export type NavigationAsset = { id: string; nodeId: string; order: number; required?: boolean };
export type NavigationNode = { id: string; title: string; lessonOrder: number; coverageOrder: number };
export type NavigationPathItem = { nodeId: string; title: string; state: "skipped" | "learned" | "underway" | "eligible" | "blocked"; blockedBy: string[] };
export type NavigationNextAction = { kind: NavigationActionKind; nodeId?: string; resourceKind: NavigationResourceKind; resourceId?: string; reasonCode: string; reason: string; cta?:string };
export type ChapterSummary = {
  title:string;order:number;outcome?:string;
  courseStatus:import("./courseFrontier").CourseStatus;
  electiveCount:number;
};
export type NavigationPlan = { courseRevision?:string; courseStatus?:import("./courseFrontier").CourseStatus; policyVersion: typeof NAVIGATION_POLICY_VERSION; courseId: string; path: NavigationPathItem[]; skippedNodeIds: string[]; nextAction: NavigationNextAction };
export type NavigationDecision = NavigationPlan & { decisionId: string; adoptedStudyPlan?: {version:number; proved:number; remaining:number}; focusAssignmentId?: string; decidedAt: string; personalLearning?: PersonalLearningPlan[]; recommendationPolicy?: "fixed" | "rule_v1"; recommendationVersion?: string; /** `first_segment` means the opening task closed the first segment before the next Micro. */ nextActionSource?: "navigation" | "first_segment" };
export type NavigationEngineInput = {
  courseId: string;
  targetNodeIds: string[];
  /** Server-computed complete route; absent for legacy/default callers. */
  personalRoute?: { orderedNodeIds: string[]; bridgeKnowledgeIds: string[] };
  nodes: NavigationNode[];
  prerequisiteEdges: Array<{ source: string; target: string; strength?: "hard" | "soft" }>;
  knowledgeStatuses: Record<string, NavigationKnowledgeStatus | undefined>;
  enforceRequiredMicro?: boolean;
  coursePoints?: Record<string, {inProgress?:boolean;nextTaskId?:string;nextTaskCta?:string;readingDue?:boolean;wait?:import("./courseFrontier").CourseWait;completed:boolean; optional:boolean; blockedBy:string[]}>;
  microPaths: NavigationAsset[];
  completedMicroPathIds: string[];
  assignments: NavigationAsset[];
  assignmentOutcomes: Record<string, "passed" | "failed" | "pending" | undefined>;
  materials: NavigationAsset[];
};
