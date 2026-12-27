import { describe, expect, it } from "vitest";
import type { CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import type { CourseAssignment, CurriculumChapter, CurriculumCoverage, CurriculumLesson } from "@/features/course/types";
import type { UserKnowledgeRecord } from "@/features/profile/types";
import { buildCoursePreview } from "./coursePreviewProjection";
import { buildHomeCourseProjection } from "@/features/course/path/courseLearnerProjection";
import { curriculumLocations } from "@/shared/learning/courseLocations";
import { localActivity } from "@/features/learning/progress/courseActivity";

function chapter(id: string, order: number): CurriculumChapter {
  return { id, courseId: "course", title: `章节 ${order + 1}`, description: "", order, color: "", outcome: "" };
}

function lesson(id: string, chapterId: string, order: number): CurriculumLesson {
  return { id, courseId: "course", chapterId, title: `课时 ${id}`, order };
}

function coverage(id: string, lessonId: string, nodeId: string, order: number): CurriculumCoverage {
  return { id, courseId: "course", lessonId, nodeId, role: "introduce", order };
}

function runtime(chapters: CurriculumChapter[], lessons: CurriculumLesson[], coverages: CurriculumCoverage[], assignments: CourseAssignment[] = []): CourseRuntimeData {
  return {
    course: { id: "course", title: "课程", description: "" },
    curriculum: { id: "curriculum", courseId: "course", generationMode: "manual" },
    chapters,
    lessons,
    curriculumCoverages: coverages,
    targetKnowledge: coverages.map(({courseId, nodeId}) => ({courseId, nodeId, required:true})),
    curriculumSequences: [],
    assignments,
    assignmentCoverages: [],
    assignmentDependencies: [],
    chapterOutcomes: [],
    assignmentOutcomeCompositions: [],
    finalProjects: [],
    finalProjectOutcomeCompositions: [],
    materials: [],
    materialKnowledgeCoverages: [],
    revision: "r1"
  };
}

function record(nodeId: string, status: UserKnowledgeRecord["status"]): UserKnowledgeRecord {
  return { nodeId, status };
}

const courseState = {
  userId:"learner", courseId:"course", isActive:true, assignmentStates:{}, materialStates:{}, updatedAt:"2026-01-01"
};

describe("buildCoursePreview", () => {
  it("reports the real chapter and node totals even when the preview is truncated", () => {
    const chapters = Array.from({ length: 6 }, (_, index) => chapter(`chapter-${index + 1}`, index));
    const lessons = chapters.map((item, index) => lesson(`lesson-${index + 1}`, item.id, index));
    const firstChapterNodes = Array.from({ length: 5 }, (_, index) => `node-1-${index + 1}`);
    const coverages = firstChapterNodes.map((nodeId, index) => coverage(`coverage-1-${index + 1}`, lessons[0].id, nodeId, index));
    coverages.push(coverage("coverage-2-1", lessons[1].id, "node-2-1", 10));
    const course = runtime(chapters, lessons, coverages);
    const records = [record("node-1-1", "learned"), record("node-1-2", "learned"), record("node-2-1", "learning")];
    const projection = buildHomeCourseProjection({microFor:()=>undefined, runtime:course, records, courseState});
    const preview = buildCoursePreview(projection);
    expect(projection.pointStates?.get("node-2-1")).toMatchObject({inProgress:true,complete:false});
    expect(buildHomeCourseProjection({microFor:()=>undefined, runtime:{...course,targetKnowledge:[]}, records, courseState}).courseStatus)
      .toMatchObject({state:"elective",completedCount:0});

    expect(preview.totalChapters).toBe(6);
    expect(preview.chapters).toHaveLength(3);
    expect(preview.hiddenChapterCount).toBe(3);
    expect(preview.chapters[0]).toMatchObject({ doneCount: 2, totalCount: 5, hiddenNodeCount: 1 });
    expect(preview.chapters[0].nodes).toHaveLength(4);
    expect(preview.chapters[1]).toMatchObject({ doneCount: 0, totalCount: 1, hiddenNodeCount: 0 });
    expect(preview.totals).toEqual({ done: 2, learning: 1, quiet: 3 });
    expect(preview.nodeCount).toBe(6);
  });
});

describe("buildChapterProgress", () => {
  const chapters = [chapter("chapter-1", 0), chapter("chapter-2", 1)];
  const lessons = [lesson("lesson-1", "chapter-1", 0), lesson("lesson-2", "chapter-2", 1)];
  const course = runtime(chapters, lessons, [
    coverage("c1", "lesson-1", "node-1", 0),
    coverage("c2", "lesson-1", "node-2", 1),
    coverage("c3", "lesson-2", "node-3", 2)
  ]);

  it("marks a chapter done only when every node is learned and another chapter current when learning", () => {
    const records = [record("node-1","learned"), record("node-2","mastered"), record("node-3","learning")];
    // A learner record alone doesn't authorize another step. The third point has an issued, unfinished path.
    const progress = buildHomeCourseProjection({ runtime:course, records, courseState,
      microFor: nodeId => nodeId === "node-3" ? { pathId:"path-3", required:true, pendingRequired:true, started:true } : undefined
    });
    expect(progress.chapters.map(item => item.learnedCount)).toEqual([2, 0]);
    expect(progress.chapters[0].nodeIds).toEqual(["node-1", "node-2"]);
    expect(progress.currentChapterId).toBe("chapter-2");
    expect(progress.pointStates?.get("node-3")).toMatchObject({inProgress:true,complete:false});
  });

  it("uses the real recent lesson as the current chapter when no knowledge is active", () => {
    const reading = localActivity(courseState, "learner", "course", "initial", true, {
      lessonId:"lesson-2", patch:{materialId:"text", recentSegmentId:"s1", updatedAt:"2026-01-02"}
    });
    expect(curriculumLocations(course).filter(place => place.lessonId === reading.recentLessonId))
      .toEqual([expect.objectContaining({chapterId:"chapter-2",pointId:"node-3",positionId:"c3"})]);
    const progress = buildHomeCourseProjection({microFor:()=>undefined, runtime:course, records:[], courseState:reading});
    expect(progress.chapters.map(item=>item.learnedCount)).toEqual([0,0]);
  });
});
