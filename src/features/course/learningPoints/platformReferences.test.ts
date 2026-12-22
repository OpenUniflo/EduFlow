import { expect, it } from "vitest";
import {
  routeOnlyKnowledgeGraph as graph,
  routeOnlyRuntime as runtime,
} from "../runtime/courseFoundation.fixture";
import {
  applyCourseAuthoringDraft,
  emptyCourseAuthoringDraft,
} from "../authoring/courseAuthoringDraft";
import {
  acceptPlatformReferences,
  platformReferences,
  prunePlatformReferences,
} from "./platformReferences";

const state = emptyCourseAuthoringDraft(runtime.course.id);
const { id, currentRevisionId, description } = graph.nodes[0];
it("proposes an explicit binding once per original without creating a placement", () => {
  const { pending, next } = platformReferences(
    { ...state, learningNotes: { [id]: description } },
    [id, id],
    graph,
  );
  expect(pending).toEqual([id]);
  expect(next.learningNotes).toEqual({});
  expect(next.pointReferences[id].revisionId).toBe(currentRevisionId);
  expect(next.addedKnowledgeNodeIds).toEqual([]);
  expect(applyCourseAuthoringDraft(runtime, next).curriculumCoverages).toEqual(
    runtime.curriculumCoverages,
  );
  const changed = {
    ...graph,
    nodes: [{ ...graph.nodes[0], currentRevisionId: "new" }],
  };
  expect(platformReferences(next, [id], changed)).toMatchObject({
    pending: [],
    next: { pointReferences: next.pointReferences },
  });
  expect(prunePlatformReferences(next, []).pointReferences).toEqual({});
});
it("rejects modified, missing and inaccessible sources", () => {
  expect(() =>
    platformReferences(
      { ...state, learningNotes: { [id]: "Shorter" } },
      [id],
      graph,
    ),
  ).toThrow(/副本/);
  expect(() => platformReferences(state, ["draft-missing"], graph)).toThrow(
    /不可用/,
  );
  expect(() =>
    platformReferences(state, [id], {
      ...graph,
      nodes: [{ ...graph.nodes[0], scope: "user" }],
    }),
  ).toThrow(/不可用/);
});
it("keeps lesson placements and material segments after a confirmed fork and save/reload", () => {
  const base = {
    ...runtime,
    lessons: [
      ...runtime.lessons,
      { ...runtime.lessons[0], id: "extra", order: 1 },
    ],
    curriculumCoverages: [
      ...runtime.curriculumCoverages,
      { ...runtime.curriculumCoverages[0], id: "other", lessonId: "extra" },
    ],
    materialKnowledgeCoverages: [
      {
        id: "link",
        materialId: "material",
        segmentId: "segment",
        role: "explain" as const,
        nodeId: id,
      },
    ],
  };
  const legacy = { ...state, learningNotes: { [id]: "My text" } };
  const review = platformReferences(legacy, [id, id], graph, base);
  expect(review.copies).toEqual({ [id]: "My text" });
  const next = acceptPlatformReferences(review, base, () => "draft-fork");
  expect(next.pointReferences).toEqual({});
  expect(next.learningNotes).toEqual({ "draft-fork": "My text" });
  const projected = applyCourseAuthoringDraft(base, next);
  for (const data of [projected, applyCourseAuthoringDraft(projected, next)]) {
    expect(data.curriculumCoverages).toEqual(
      base.curriculumCoverages.map((p) => ({ ...p, nodeId: "draft-fork" })),
    );
    expect(data.materialKnowledgeCoverages).toEqual([
      { ...base.materialKnowledgeCoverages[0], nodeId: "draft-fork" },
    ]);
  }
  expect(base.curriculumCoverages[0].nodeId).toBe(id);
});
