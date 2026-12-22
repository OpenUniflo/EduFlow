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
