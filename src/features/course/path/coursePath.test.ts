import { computeNavigationPlan } from "../../../../api/_lib/navigationEngine";
import { evaluatePrerequisiteReachability } from "../runtime/courseUnlockPolicy";
import { describe, expect, it } from "vitest";
import type { NavigationEngineInput } from "@/shared/learning/navigation";
import type { CourseGraphData } from "../runtime/courseRuntime";

const graph = { knowledgeNodes: [
  { id:"a", title:"A", primaryCoverage:{lessonOrder:1,order:0} },
  { id:"b", title:"B", primaryCoverage:{lessonOrder:2,order:0} },
  { id:"c", title:"C", primaryCoverage:{lessonOrder:3,order:0} }
], knowledgeEdges:[{id:"a-b",source:"a",target:"b",relation:"prerequisite",strength:"hard"},{id:"b-c",source:"b",target:"c",relation:"prerequisite",strength:"hard"}] } as unknown as CourseGraphData;

function plan(graph: CourseGraphData, knowledgeStatuses: NavigationEngineInput["knowledgeStatuses"], microPaths: NavigationEngineInput["microPaths"] = []) {
  return computeNavigationPlan({
    courseId: "course", targetNodeIds: graph.knowledgeNodes.map(node => node.id),
    nodes: graph.knowledgeNodes.map(({ id, title, primaryCoverage }) => ({
      id, title, lessonOrder: primaryCoverage.lessonOrder, coverageOrder: primaryCoverage.order
    })),
    prerequisiteEdges: graph.knowledgeEdges.filter(edge => edge.relation === "prerequisite"),
    knowledgeStatuses, microPaths, completedMicroPathIds: [], assignments: [], assignmentOutcomes: {}, materials: []
  });
}

describe("Course Path", () => {
  it("uses curriculum order while factual prerequisites explain blocking", () => {
    const reversed = { ...graph, knowledgeNodes: [...graph.knowledgeNodes].reverse() };
    expect(plan(reversed, {}).path.map(item => [item.nodeId, item.state, item.blockedBy])).toEqual([
      ["a", "eligible", []], ["b", "blocked", ["A"]], ["c", "blocked", ["B"]]
    ]);
  });
  it("shares durable knowledge state and advances availability after mastery", () => {
    const decision = plan(graph, { a: "mastered", b: "learning" });
    expect(evaluatePrerequisiteReachability("mastered", [])).toBe("completed");
    expect(decision.skippedNodeIds).toEqual(["a"]);
    expect(decision.path.map(item => item.state)).toEqual(["skipped", "underway", "blocked"]);
  });
  it.each(["learning", "practicing"] as const)("maps %s to underway", (status) => {
    expect(evaluatePrerequisiteReachability(status, [])).toBe("learning");
    // An unfinished required step is still underway, even when the point already satisfies a prerequisite.
    expect(plan(graph, { a: status }, [{ id: "path", order: 0, nodeId: "a", required: true }]).path[0].state).toBe("underway");
  });
  it("keeps learned distinct from mastery after a completed learning activity", () => {
    const decision = plan(graph, { a: "learned" });
    expect(decision.path[0].state).toBe("learned");
    expect(decision.skippedNodeIds).not.toContain("a");
  });
  it("uses the same prerequisite reachability as the runtime graph", () => {
    expect(plan(graph, { a: "learning" }).path[1].state).toBe("blocked");
    expect(plan(graph, { a: "mastered" }).path[1].state).toBe("eligible");
  });
});

it.each(["explore", "learning", "learned", "practicing", "mastered"] as const)("Graph/Path/Navigation prerequisite parity for %s", (status) => {
  const satisfied = ["learned", "practicing", "mastered"].includes(status);
  const decision = plan(graph, { a: status });
  expect(evaluatePrerequisiteReachability(undefined, [status])).toBe(satisfied ? "available" : "locked");
  expect(decision.path[1].blockedBy).toEqual(satisfied ? [] : ["A"]);
  expect(decision.path[1].state).toBe(satisfied ? "eligible" : "blocked");
});

it("does not gate a Course Path on an external prerequisite", () => {
  const external = { ...graph, knowledgeEdges: [{ ...graph.knowledgeEdges[0], id: "external-a", source: "external", target: "a" }] };
  expect(plan(external, {}).path[0]).toMatchObject({ state: "eligible", blockedBy: [] });
});

it("soft prerequisites do not block Path or Navigation", () => {
  const soft = { ...graph, knowledgeEdges: graph.knowledgeEdges.filter(edge => edge.relation === "prerequisite").map(edge => ({ ...edge, strength: "soft" as const })) };
  const path = plan(soft, {}).path;
  expect(path.map(item => item.state)).toEqual(["eligible", "eligible", "eligible"]);
  expect(path.every(item => item.blockedBy.length === 0)).toBe(true);
});
