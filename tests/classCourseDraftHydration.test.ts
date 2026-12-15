import { expect, it } from "vitest";
import { ApiCourseRepository } from "@/features/course/repository/ApiCourseRepository";
import { InMemoryKnowledgeRepository } from "@/features/knowledge/repository/InMemoryKnowledgeRepository";
import type { CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import { syntheticAlphaRuntime } from "./fixtures/courses";

it("allows a teacher to sign back in with an empty class course while validating published courses", async () => {
  const repo = new ApiCourseRepository(new InMemoryKnowledgeRepository({ nodes: [], edges: [], revisions: [] }));
  const runtime: CourseRuntimeData = {
    course: {...syntheticAlphaRuntime.course, lifecycle:"draft", classScoped:true},
    curriculum:syntheticAlphaRuntime.curriculum, revision:"1", chapters:[], lessons:[], curriculumCoverages:[],
    curriculumSequences:[],assignments:[],assignmentCoverages:[],assignmentDependencies:[],chapterOutcomes:[],
    assignmentOutcomeCompositions:[],finalProjects:[],finalProjectOutcomeCompositions:[],materials:[],materialKnowledgeCoverages:[],
  };
  await repo.hydrate("teacher", {courses:[runtime]});
  expect(repo.getCourse(runtime.course.id)?.chapters).toEqual([]);
  await expect(repo.hydrate("teacher",{courses:[{...runtime,course:{...runtime.course,lifecycle:"archived"}}]})).resolves.toBeUndefined();
  await expect(repo.hydrate("teacher",{courses:[{...runtime,course:{...runtime.course,lifecycle:"published"}}]})).rejects.toThrow(/Chapter/);
});
