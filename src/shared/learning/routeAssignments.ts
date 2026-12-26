import { assignmentEligibility } from "./assignmentEligibility.js";
import type { FirstSegmentPracticeAsset } from "./firstSegment.js";

export function projectRouteAssignments<T extends FirstSegmentPracticeAsset & { order: number; pointPlacement?:{nodeId:string;required:boolean} }>(input: {
  orderedNodeIds: readonly string[];
  assignments: readonly T[];
  coverages: readonly { assignmentId: string; nodeId: string; required?: boolean }[];
  dependencies: readonly { sourceAssignmentId: string; targetAssignmentId: string; strength: string }[];
  knowledgeStatuses: ReadonlyMap<string, string>;
  assignmentStatuses: ReadonlyMap<string, string>;
  published: boolean;
  pendingMicroNodes?:ReadonlySet<string>;
  accessiblePoints?:ReadonlySet<string>;
}) {
  const order = new Map(input.orderedNodeIds.map((id, index) => [id, index]));
  return [...input.assignments].sort((left, right) => left.order - right.order || left.assignmentId.localeCompare(right.assignmentId)).map((assignment) => {
    const coverage = input.coverages.filter((item) => item.assignmentId === assignment.assignmentId);
    const placement=assignment.pointPlacement;
    const nodeIds = placement ? [placement.nodeId] : [...new Set(coverage.map((item) => item.nodeId))];
    const anchor = nodeIds.reduce((latest, id) => Math.max(latest, order.get(id) ?? -1), -1);
    const hardDependencies = input.dependencies.filter((item) => item.targetAssignmentId === assignment.assignmentId && item.strength === "hard");
    const status = input.assignmentStatuses.get(assignment.assignmentId);
    const eligibility = assignmentEligibility({
      published: input.published,
      blocked:!!input.accessiblePoints && nodeIds.some(id=>!input.accessiblePoints?.has(id)),
      pendingMicro:nodeIds.some(id=>input.pendingMicroNodes?.has(id)),
      verifiedPracticePoint:!!placement && input.accessiblePoints?.has(placement.nodeId),
      coverageValid: (!placement || !coverage.length) && nodeIds.every((id) => order.has(id)),
      knowledgeStatuses: placement ? [] : nodeIds.map((id) => input.knowledgeStatuses.get(id)),
      hardDependencyStatuses: hardDependencies.map((item) => input.assignmentStatuses.get(item.sourceAssignmentId)),
      status
    });
    return {
      ...assignment,
      nodeId: placement ? input.orderedNodeIds[anchor] : input.orderedNodeIds[anchor < 0 ? input.orderedNodeIds.length - 1 : anchor],
      nodeIds,
      status,
      required: placement?.required ?? coverage.some((item) => item.required),
      eligibility
    };
  });
}

export function firstPracticeByNode<T extends FirstSegmentPracticeAsset & {
  nodeId?: string;
  eligibility: { canStart: boolean };
}>(assignments: readonly T[]) {
  const result = new Map<string, FirstSegmentPracticeAsset>();
  for (const assignment of assignments) {
    if (assignment.nodeId && !result.has(assignment.nodeId)) {
      result.set(assignment.nodeId, {
        ...assignment,
        available: assignment.eligibility.canStart
      });
    }
  }
  return result;
}

/** Recommend ready tasks at the end of the learner's current stretch of knowledge. */
export function recommendRouteAssignment(
  assignments: readonly {
    assignmentId: string;
    nodeId?: string;
    required: boolean;
    eligibility: { canStart: boolean;cta?:string };
  }[],
  orderedNodeIds: readonly string[],
  next: import("./navigation.js").NavigationNextAction
): import("./navigation.js").NavigationNextAction | undefined {
  const frontier = next.nodeId ? orderedNodeIds.indexOf(next.nodeId) : orderedNodeIds.length;
  const ready = assignments.filter((item) => item.eligibility.canStart && item.nodeId && (orderedNodeIds.indexOf(item.nodeId) < frontier ||
    (next.reasonCode==="learning_content_unavailable" && item.required && item.nodeId===next.nodeId)));
  // Started knowledge takes precedence over a suggested, skippable task.
  const assignment = ready.find((item) => item.required)
    ?? (next.kind === "review" ? undefined : ready.find((item) => item.nodeId === orderedNodeIds[frontier - 1]))
    ?? (next.reasonCode === "course_route_complete" ? ready[0] : undefined);
  if (!assignment) return undefined;
  return {
    kind: "practice",
    nodeId: assignment.nodeId,
    resourceKind: "assignment",
    resourceId: assignment.assignmentId,
    reasonCode: assignment.required ? "complete_required_assignment" : "practice_after_learning",
    cta:assignment.eligibility.cta,
    reason: "已满足任务的学习条件，可以"+(assignment.eligibility.cta??"开始动手")+"。"
  };
}
