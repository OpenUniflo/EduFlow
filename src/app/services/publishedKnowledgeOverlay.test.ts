import { describe, expect, it } from "vitest";
import type { KnowledgeEdge, KnowledgeGraph, KnowledgeNode } from "@/features/knowledge/types";
import { overlayPrivateKnowledge } from "./publishedKnowledgeOverlay";

function node(id: string, ownerId?: string): KnowledgeNode {
  return {
    id, title: id, description: id, type: "conceptual", masteryCriteria: [],
    scope: ownerId ? "user" : "global", ownerId, provenance: [],
    currentRevisionId: id + "-revision", status: "active",
  };
}

function edge(id: string, source: string, target: string): KnowledgeEdge {
  return { id, source, target, relation: "prerequisite", reason: id, strength: "hard" };
}

describe("overlayPrivateKnowledge", () => {
  it("keeps published facts and adds owned Knowledge without restoring stale or foreign facts", () => {
    const publicEdge = edge("published-edge", "current-only", "shared");
    const published: KnowledgeGraph = {
      nodes: [node("current-only"), node("shared")], revisions: [], edges: [publicEdge],
    };
    const owned = node("owned", "learner");
    const authorized: KnowledgeGraph = {
      nodes: [{ ...node("shared"), title: "stale title" }, node("removed"), owned, node("other", "second-learner")],
      revisions: [],
      edges: [
        edge("stale-edge", "removed", "shared"), edge("private-edge", "shared", "owned"),
        edge("removed-edge", "removed", "owned"), edge("foreign-edge", "owned", "other"),
      ],
    };
    expect(overlayPrivateKnowledge(published, authorized, "learner")).toEqual({
      nodes: [...published.nodes, owned],
      revisions: [],
      edges: [publicEdge, authorized.edges[1]],
    });
    expect(overlayPrivateKnowledge(published, { ...authorized, nodes: authorized.nodes.slice(0, 2) }, "learner")).toBe(published);
  });
});
