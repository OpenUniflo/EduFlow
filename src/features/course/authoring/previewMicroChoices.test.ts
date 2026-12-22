import { it, expect } from "vitest";
import { previewMicroChoices } from "./previewMicroChoices";
import type { MicroLearningPath } from "@/features/learning/micro/microLearning";

const base: MicroLearningPath = {
  id: "base",
  title: "Example",
  knowledgeId: "point",
  scope: "global",
  status: "published",
  revision: 1,
  mode: "learn",
  required: true,
  estimatedMinutes: 1,
  units: [],
};
const extra = {
  ...base,
  scope: "course" as const,
  courseId: "course",
  id: "extra",
  required: false,
};
const published = {
  id: "base",
  title: "Example",
  pointId: "point",
  revision: 1,
  required: true,
  available: true,
};
it("shows all allowed paths for a draft, and exactly the pinned set for an edition", () => {
  expect(
    previewMicroChoices([base, extra], "point").map((x) => x.path),
  ).toEqual([base, extra]);
  expect(previewMicroChoices([base, extra], "point", [])).toEqual([]);
  expect(
    previewMicroChoices([extra, base], "point", [published]).map((x) => x.path),
  ).toEqual([base]);
  expect(
    previewMicroChoices([base, extra], "point", [
      { ...published, id: "extra", sourceCourseId: "course" },
    ])[0].path,
  ).toBe(extra);
});
it("does not substitute a newer version, changed body or another course", () => {
  for (const change of [
    { revision: 2 },
    { available: false },
    { sourceCourseId: "other" },
  ]) {
    expect(
      previewMicroChoices([base], "point", [{ ...published, ...change }])[0]
        .path,
    ).toBeUndefined();
  }
});
