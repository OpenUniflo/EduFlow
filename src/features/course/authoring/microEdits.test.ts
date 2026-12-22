import { expect, it } from "vitest";
import {
  editCourseMicro,
  replaceCourseMicro,
  resumeCourseMicro,
} from "./microEdits";
import { emptyCourseAuthoringDraft } from "./courseAuthoringDraft";
import type { MicroLearningPath } from "@/features/learning/micro/microLearning";

const path: MicroLearningPath = {
  id: "p",
  courseId: "course",
  knowledgeId: "a",
  revision: 4,
  status: "published",
  scope: "course",
  title: "A",
  estimatedMinutes: 1,
  required: true,
  mode: "learn",
  units: [
    {
      id: "u",
      pathId: "p",
      title: "Unit",
      position: 0,
      required: true,
      estimatedMinutes: 1,
      steps: [
        {
          id: "s",
          kind: "explanation",
          title: "Step",
          body: "Body",
          transition: { retryStepId: "s", nextStepId: "t" },
        },
        { id: "t", kind: "summary", title: "End", body: "End" },
      ],
    },
  ],
};
const other = { ...path, id: "q", knowledgeId: "b" };
const state = {
  ...emptyCourseAuthoringDraft("course"),
  microPaths: [path, other],
};
it("does not retire an omitted path from another point or a legacy draft", () => {
  expect(
    editCourseMicro(state, "a", [{ ...path, title: "Changed" }]).microEdits,
  ).toEqual([{ id: "p", revision: 4 }]);
  const restored = resumeCourseMicro(
    { ...state, microPaths: [path], microPathsEdited: true },
    [other, path],
  );
  expect(restored.microPaths).toEqual([other, path]);
  expect(restored.microEdits).toEqual([]);
});
it("keeps the old identity, rewires the new steps and only archives the selected revision", () => {
  let count = 0;
  const copy = replaceCourseMicro(path, (prefix) => prefix + ++count);
  const [a, b] = copy.units[0].steps;
  expect(a.transition).toEqual({ retryStepId: a.id, nextStepId: b.id });
  expect(copy.units[0].pathId).toBe(copy.id);
  expect(copy.revision).toBeUndefined();
  expect(path.units[0].steps[0].transition?.nextStepId).toBe("t");
  const updated = editCourseMicro(state, "a", [copy, other]);
  expect(updated.microEdits).toEqual([
    { id: "p", revision: 4, archive: true },
    { id: copy.id },
  ]);
  expect(resumeCourseMicro(updated, [path, other]).microPaths).toEqual([
    other,
    copy,
  ]);
  expect(editCourseMicro(updated, "a", [other]).microEdits).toEqual([
    { id: "p", revision: 4, archive: true },
  ]);
});
