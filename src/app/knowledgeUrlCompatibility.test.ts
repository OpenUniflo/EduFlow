import { describe, expect, it } from "vitest";
import type { KnowledgeNode } from "@/features/knowledge/types";
import { resolveKnowledgeUrlCompatibility } from "./knowledgeUrlCompatibility";

type Alias = { knowledgeId: string; courseId?: string; pathId?: string };

function node(id: string, aliases: Alias[] = [], overrides: Partial<KnowledgeNode> = {}): KnowledgeNode {
  return {
    id,
    title: id,
    description: id,
    type: "conceptual",
    masteryCriteria: [],
    scope: "global",
    provenance: [{ sourceType: "manual", sourceId: id }],
    currentRevisionId: `${id}-r1`,
    status: "active",
    metadata: { equivalentAliases: aliases },
    ...overrides
  };
}

function resolve(pathname: string, search: string, nodes: KnowledgeNode[], hash = "") {
  return resolveKnowledgeUrlCompatibility({ pathname, search, hash, nodes });
}

describe("Knowledge URL compatibility", () => {
  const catalog = [
    node("knowledge-new", [{ knowledgeId: "knowledge-old", courseId: "course-a", pathId: "path-a" }]),
    node("knowledge-other", [{ knowledgeId: "knowledge-other-old", courseId: "course-b" }]),
    node("knowledge-path-only", [{ knowledgeId: "knowledge-path-old", pathId: "path-only" }])
  ];

  it("rewrites legacy micro URLs with canonical identity and only the safe Course/path defaults", () => {
    expect(resolve("/learn/micro/knowledge-old", "?ref=share", catalog, "#step-2")).toEqual({
      pathname: "/learn/micro/knowledge-new",
      search: "?ref=share&courseId=course-a&pathId=path-a",
      hash: "#step-2"
    });
    expect(resolve("/learn/micro/knowledge-old", "?courseId=course-a&pathId=keep&ref=share", catalog)).toEqual({
      pathname: "/learn/micro/knowledge-new",
      search: "?courseId=course-a&pathId=keep&ref=share",
      hash: ""
    });
    expect(resolve("/learn/micro/knowledge-old", "?courseId=course-b&pathId=keep", catalog)).toEqual({
      pathname: "/learn/micro/knowledge-new",
      search: "?courseId=course-b&pathId=keep",
      hash: ""
    });
    expect(resolve("/learn/micro/knowledge-path-old", "?ref=1", catalog)).toEqual({
      pathname: "/learn/micro/knowledge-path-only",
      search: "?ref=1&pathId=path-only",
      hash: ""
    });
    expect(resolve("/learn/micro/knowledge-path-old", "?courseId=course-x", catalog)).toEqual({
      pathname: "/learn/micro/knowledge-path-only",
      search: "?courseId=course-x",
      hash: ""
    });
  });

  it("preserves every other search parameter and the hash while remapping focus", () => {
    expect(resolve("/archive", "?panel=search&focus=knowledge%3Aknowledge-old&search=rag&compare=a%2Cb", catalog, "#map")).toEqual({
      pathname: "/archive",
      search: "?panel=search&focus=knowledge%3Aknowledge-new&search=rag&compare=a%2Cb",
      hash: "#map"
    });
    expect(resolve("/courses/course-a", "?view=course&focus=knowledge:knowledge-old&x=1", catalog, "#tree")).toEqual({
      pathname: "/courses/course-a",
      search: "?view=course&focus=knowledge%3Aknowledge-new&x=1",
      hash: "#tree"
    });
  });

  it("does not default Course or path outside the legacy alias context", () => {
    expect(resolve("/courses/course-b", "?focus=knowledge:knowledge-old", catalog)?.search).toBe("?focus=knowledge%3Aknowledge-new");
  });

  it("leaves unrelated routes, focus forms and explicit Course routes untouched", () => {
    expect(resolve("/courses/course-a/materials/material-a", "?focus=knowledge:knowledge-old", catalog)).toBeNull();
    expect(resolve("/courses/course-a/assignments/assignment-a", "?focus=knowledge:knowledge-old", catalog)).toBeNull();
    expect(resolve("/courses/course-a/chapters/chapter-a", "?focus=knowledge:knowledge-old", catalog)).toBeNull();
    expect(resolve("/courses/create", "?focus=knowledge:knowledge-old", catalog)).toBeNull();
    expect(resolve("/archive/extra", "?focus=knowledge:knowledge-old", catalog)).toBeNull();
    expect(resolve("/learn/micro/knowledge-old/extra", "", catalog)).toBeNull();
    expect(resolve("/works/workflow-a", "?focus=knowledge:knowledge-old", catalog)).toBeNull();
    expect(resolve("/archive", "?focus=course:course-a", catalog)).toBeNull();
    expect(resolve("/archive", "?focus=me", catalog)).toBeNull();
    expect(resolve("/courses/course-a", "?focus=chapter:chapter-a", catalog)).toBeNull();
  });

  it("leaves ambiguous aliases unresolved", () => {
    const ambiguous = [...catalog, node("knowledge-third", [{ knowledgeId: "knowledge-old", courseId: "course-a", pathId: "path-a" }])];
    expect(resolve("/learn/micro/knowledge-old", "", ambiguous)).toBeNull();
    expect(resolve("/archive", "?focus=knowledge:knowledge-old", ambiguous)).toBeNull();
  });

  it("keeps exact active Knowledge identities, unknown identities and inactive/non-Global aliases unchanged", () => {
    const exact = [node("knowledge-old", [{ knowledgeId: "legacy-elsewhere" }]), ...catalog];
    expect(resolve("/learn/micro/knowledge-old", "?courseId=course-a", exact)).toBeNull();
    expect(resolve("/archive", "?focus=knowledge:knowledge-old", exact)).toBeNull();
    expect(resolve("/learn/micro/unknown", "?courseId=course-a", catalog)).toBeNull();
    expect(resolve("/learn/micro/knowledge-old", "", [
      node("deprecated", [{ knowledgeId: "knowledge-old" }], { status: "deprecated" }),
      node("tenant", [{ knowledgeId: "knowledge-old" }], { scope: "tenant" })
    ])).toBeNull();
  });
});
