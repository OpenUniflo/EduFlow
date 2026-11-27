import { describe, expect, it } from "vitest";
import { firstPracticeByNode, projectRouteAssignments, recommendRouteAssignment } from "@/shared/learning/routeAssignments";

const nodes = ["intro", "generate", "tokens", "vectors", "parameters", "architecture"];
const coverage = [
  { assignmentId: "explore", nodeId: "intro" },
  { assignmentId: "explore", nodeId: "generate" },
  { assignmentId: "explore", nodeId: "parameters" },
  { assignmentId: "compare", nodeId: "tokens" },
  { assignmentId: "compare", nodeId: "vectors" }
];
const assignments = [
  { assignmentId: "explore", title: "Explore", order: 0 },
  { assignmentId: "compare", title: "Compare", order: 1 }
];

function project(learned: number, status?: string, hardDependency = false) {
  return projectRouteAssignments({
    orderedNodeIds: nodes,
    assignments,
    coverages: coverage,
    dependencies: hardDependency ? [{ sourceAssignmentId: "compare", targetAssignmentId: "explore", strength: "hard" }] : [],
    knowledgeStatuses: new Map(nodes.slice(0, learned).map((id) => [id, "learned"])),
    assignmentStatuses: new Map(status ? [["compare", status]] : []),
    published: true
  });
}

const next = (nodeId: string) => ({ kind: "next", resourceKind: "micro", nodeId, reason: "", reasonCode: "" } as const);

describe("course route tasks", () => {
  it("anchors each assignment once after all of its knowledge", () => {
    expect(project(0).map(({ assignmentId, nodeId }) => [assignmentId, nodeId])).toEqual([
      ["explore", "parameters"], ["compare", "vectors"]
    ]);
    expect([...firstPracticeByNode(project(0)).keys()]).not.toContain("intro");
  });

  it("continues to the second knowledge point after only the first is learned", () => {
    expect(recommendRouteAssignment(project(1), nodes, next("generate"))).toBeUndefined();
  });

  it("suggests the newly available task without pulling the student back to a deferred task", () => {
    expect(recommendRouteAssignment(project(4), nodes, next("parameters"))?.resourceId).toBe("compare");
    expect(recommendRouteAssignment(project(4), nodes, { ...next("parameters"), kind: "review" })).toBeUndefined();
    expect(recommendRouteAssignment(project(5), nodes, next("architecture"))?.resourceId).toBe("explore");
  });

  it("keeps submitted work viewable and respects hard assignment prerequisites", () => {
    const blocked = project(5, "submitted", true);
    expect(blocked[1].eligibility).toMatchObject({ viewOnly: true, canStart: false });
    expect(recommendRouteAssignment(blocked, nodes, next("architecture"))).toBeUndefined();
    expect(recommendRouteAssignment(project(5, "accepted", true), nodes, next("architecture"))?.resourceId).toBe("explore");
  });
});
